//! Fail closed where the Windows process isolation has no equivalent.
#[cfg(not(test))]
use std::process::Child;
use std::{io, process::Command};
#[cfg(test)]
#[path = "process_fixture.rs"]
mod fixture;
#[cfg(test)]
pub(crate) use fixture::FixtureChild as Child;
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IntegrityLevel {
    Unknown,
}
pub struct Identity {
    pub rid: u32,
    pub integrity: IntegrityLevel,
}
pub struct ProcessTree {
    #[cfg(test)]
    peer: fixture::Peer,
}
impl ProcessTree {
    pub fn spawn(
        _: &mut Command,
        _: impl FnOnce(&Identity, &Identity) -> bool,
    ) -> io::Result<(Child, Self)> {
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "process isolation unavailable on this platform",
        ))
    }
    #[cfg(test)]
    pub(crate) fn spawn_fixture(cmd: &mut Command) -> io::Result<(Child, Self)> {
        fixture::Peer::spawn(cmd).map(|(child, peer)| (child, Self { peer }))
    }
    #[cfg(test)]
    pub fn active(&self) -> io::Result<u32> {
        self.peer.active()
    }
    #[cfg(test)]
    pub fn terminate(&self) -> io::Result<()> {
        self.peer.terminate()
    }
    #[cfg(not(test))]
    pub fn active(&self) -> io::Result<u32> {
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "process isolation unavailable",
        ))
    }
    #[cfg(not(test))]
    pub fn terminate(&self) -> io::Result<()> {
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "process isolation unavailable",
        ))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fixture_requires_fixed_peer_and_observed_exit() {
        let mut cmd = Command::new("node");
        cmd.args(["-e", "process.exit(1)"]);
        assert_eq!(
            ProcessTree::spawn_fixture(&mut cmd).err().unwrap().kind(),
            io::ErrorKind::PermissionDenied
        );
        let mut cmd = Command::new("node");
        cmd.args(["-e", "setInterval(() => {}, 1000)"]);
        let (mut child, job) = ProcessTree::spawn_fixture(&mut cmd).unwrap();
        assert_eq!(job.active().unwrap(), 1);
        assert!(child.try_wait().unwrap().is_none());
        job.terminate().unwrap();
        assert!(!child.wait().unwrap().success());
        assert_eq!(job.active().unwrap(), 0);
    }
    #[test]
    fn spawn_rejects_before_starting_process() {
        let mut cmd = Command::new("/usr/bin/false");
        assert_eq!(
            ProcessTree::spawn(&mut cmd, |_, _| true)
                .err()
                .unwrap()
                .kind(),
            io::ErrorKind::Unsupported
        );
    }
}
