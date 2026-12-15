//! Keep the OS handles alive. No stop operation ever reopens a PID.
use serde::Serialize;
use std::{
    io,
    mem::{size_of, zeroed},
    os::windows::{
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
        process::CommandExt,
    },
    process::{Child, Command},
    ptr::{null, null_mut},
};
use windows_sys::Win32::{
    Foundation::*,
    Security::*,
    System::{Diagnostics::ToolHelp::*, JobObjects::*, Threading::*},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum IntegrityLevel {
    Low,
    Medium,
    High,
    System,
    Unknown,
}
fn level(rid: u32) -> IntegrityLevel {
    match rid {
        0..=0xfff => IntegrityLevel::Unknown, // untrusted
        0x1000..=0x1fff => IntegrityLevel::Low,
        0x2000..=0x2fff => IntegrityLevel::Medium,
        0x3000..=0x3fff => IntegrityLevel::High,
        0x4000 => IntegrityLevel::System,
        _ => IntegrityLevel::Unknown,
    }
}
fn check(ok: i32) -> io::Result<()> {
    if ok == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}
fn own(h: HANDLE) -> io::Result<OwnedHandle> {
    if h.is_null() || h == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    // Only newly created, non-pseudo handles enter this helper.
    Ok(unsafe { OwnedHandle::from_raw_handle(h) })
}
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    pub pid: u32,
    pub created: String,
    pub integrity: IntegrityLevel,
    pub rid: u32,
    pub elevated: bool,
}
impl Identity {
    fn query(h: HANDLE) -> io::Result<Self> {
        unsafe {
            let (mut born, mut end, mut kernel, mut user) = (
                FILETIME::default(),
                FILETIME::default(),
                FILETIME::default(),
                FILETIME::default(),
            );
            check(GetProcessTimes(
                h,
                &mut born,
                &mut end,
                &mut kernel,
                &mut user,
            ))?;
            let pid = GetProcessId(h);
            if pid == 0 {
                return Err(io::Error::last_os_error());
            }
            let created = ((u64::from(born.dwHighDateTime) << 32) | u64::from(born.dwLowDateTime))
                .to_string();
            let mut token = null_mut();
            check(OpenProcessToken(h, TOKEN_QUERY, &mut token))?;
            let token = own(token)?;
            let mut n = 0;
            let mut elevation = TOKEN_ELEVATION::default();
            check(GetTokenInformation(
                token.as_raw_handle(),
                TokenElevation,
                (&mut elevation as *mut TOKEN_ELEVATION).cast(),
                size_of::<TOKEN_ELEVATION>() as u32,
                &mut n,
            ))?;
            let mut buf = [0usize; 64];
            check(GetTokenInformation(
                token.as_raw_handle(),
                TokenIntegrityLevel,
                buf.as_mut_ptr().cast(),
                size_of_val(&buf) as u32,
                &mut n,
            ))?;
            let sid = (*(buf.as_ptr().cast::<TOKEN_MANDATORY_LABEL>())).Label.Sid;
            if sid.is_null() || IsValidSid(sid) == 0 {
                return Err(io::Error::other("invalid IL"));
            }
            let count = *GetSidSubAuthorityCount(sid);
            if count == 0 {
                return Err(io::Error::other("missing RID"));
            }
            let rid = *GetSidSubAuthority(sid, u32::from(count - 1));
            Ok(Self {
                pid,
                created,
                integrity: level(rid),
                rid,
                elevated: elevation.TokenIsElevated != 0,
            })
        }
    }
}
pub fn host() -> io::Result<Identity> {
    Identity::query(unsafe { GetCurrentProcess() })
}

pub struct ProcessTree {
    job: OwnedHandle,
    pub root: Identity,
    pub owner: Identity,
    #[cfg(test)]
    pub unavailable: bool,
}
impl ProcessTree {
    pub fn spawn(
        cmd: &mut Command,
        allow: impl FnOnce(&Identity, &Identity) -> bool,
    ) -> io::Result<(Child, Self)> {
        let owner = host()?;
        unsafe {
            let job = own(CreateJobObjectW(null(), null()))?;
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            check(SetInformationJobObject(
                job.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                size_of_val(&limits) as u32,
            ))?;
            // No user code can run or create descendants before assignment.
            let mut child = cmd
                .creation_flags(CREATE_NO_WINDOW | CREATE_SUSPENDED)
                .spawn()?;
            let launch = (|| -> io::Result<Identity> {
                check(AssignProcessToJobObject(
                    job.as_raw_handle(),
                    child.as_raw_handle(),
                ))?;
                let root = Identity::query(child.as_raw_handle())?;
                if !allow(&owner, &root) {
                    return Err(io::Error::other("child token denied before resume"));
                }
                let snapshot = own(CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0))?;
                let mut entry = THREADENTRY32::default();
                entry.dwSize = size_of::<THREADENTRY32>() as u32;
                check(Thread32First(snapshot.as_raw_handle(), &mut entry))?;
                loop {
                    if entry.th32OwnerProcessID == root.pid {
                        let th = own(OpenThread(
                            THREAD_SUSPEND_RESUME | THREAD_QUERY_LIMITED_INFORMATION,
                            0,
                            entry.th32ThreadID,
                        ))?;
                        if GetProcessIdOfThread(th.as_raw_handle()) != root.pid
                            || ResumeThread(th.as_raw_handle()) != 1
                        {
                            return Err(io::Error::other("unconfirmed primary thread"));
                        }
                        return Ok(root);
                    }
                    check(Thread32Next(snapshot.as_raw_handle(), &mut entry))?;
                }
            })();
            match launch {
                Ok(root) => Ok((
                    child,
                    Self {
                        job,
                        root,
                        owner,
                        #[cfg(test)]
                        unavailable: false,
                    },
                )),
                Err(e) => {
                    let _ = child.kill();
                    child.wait()?;
                    Err(e)
                }
            }
        }
    }
    pub fn active(&self) -> io::Result<u32> {
        #[cfg(test)]
        if self.unavailable {
            return Err(io::Error::other("fixture job query failed"));
        }
        unsafe {
            let mut info: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = zeroed();
            check(QueryInformationJobObject(
                self.job.as_raw_handle(),
                JobObjectBasicAccountingInformation,
                (&mut info as *mut JOBOBJECT_BASIC_ACCOUNTING_INFORMATION).cast(),
                size_of_val(&info) as u32,
                null_mut(),
            ))?;
            Ok(info.ActiveProcesses)
        }
    }
    pub fn terminate(&self) -> io::Result<()> {
        unsafe { check(TerminateJobObject(self.job.as_raw_handle(), 1)) }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader},
        process::Stdio,
        time::{Duration, Instant},
    };
    #[test]
    fn identity_is_more_than_pid() {
        use IntegrityLevel::*;
        for (rid, want) in [
            (0, Unknown),
            (4096, Low),
            (8192, Medium),
            (8448, Medium),
            (12288, High),
            (16384, System),
            (20480, Unknown),
        ] {
            assert_eq!(level(rid), want)
        }
        let current = host().unwrap();
        assert_eq!(current.pid, std::process::id());
        let mut recycled = current.clone();
        recycled.created = "0".into();
        assert_ne!(recycled, current);
        println!(
            "observed host IL {:?}, elevated {}",
            current.integrity, current.elevated
        );
    }
    #[test]
    fn orphan_remains_in_job_until_tree_stop() -> io::Result<()> {
        let mut cmd = Command::new("node");
        cmd.args(["-e",r#"let p=require('child_process').spawn(process.execPath,['-e','console.log(process.pid);setInterval(()=>{},1000)'],{detached:true,stdio:['ignore','inherit','ignore']});p.unref()"#]).stdout(Stdio::piped());
        let (mut child, tree) = ProcessTree::spawn(&mut cmd, |_, _| true)?;
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line)?;
        let descendant: u32 = line.trim().parse().unwrap();
        let handle = own(unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, descendant) })?;
        assert!(child.wait()?.success());
        assert_eq!(tree.active()?, 1);
        assert_eq!(
            unsafe { WaitForSingleObject(handle.as_raw_handle(), 0) },
            WAIT_TIMEOUT
        );
        tree.terminate()?;
        assert_eq!(
            unsafe { WaitForSingleObject(handle.as_raw_handle(), 3000) },
            WAIT_OBJECT_0
        );
        let deadline = Instant::now() + Duration::from_secs(3);
        while tree.active()? != 0 && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10))
        }
        assert_eq!(tree.active()?, 0);
        Ok(())
    }
}
