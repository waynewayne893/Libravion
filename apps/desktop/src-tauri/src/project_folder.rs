use std::path::{Path, PathBuf};

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFolder {
    pub project_id: i64,
    pub canonical_path: String,
    pub bound_at_ms: i64,
    pub git: Option<crate::project_folder_git::GitMetadata>,
}

impl ProjectFolder {
    pub fn inspect_git(mut self) -> Self {
        self.git = Some(crate::project_folder_git::inspect(Path::new(&self.canonical_path)));
        self
    }
}

pub fn validated_folder(path: &Path) -> Result<String, String> {
    let path = path.canonicalize().map_err(|_| "所选目录不存在或无法访问")?;
    if !path.is_dir() {
        return Err("请选择可访问的本地目录".into());
    }
    #[cfg(windows)]
    if !matches!(
        path.components().next(),
        Some(std::path::Component::Prefix(ref p))
        if matches!(p.kind(), std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_))
    ) {
        return Err("当前仅支持本地磁盘目录".into());
    }
    let path = path.to_str().ok_or("所选目录名称无法安全保存")?;
    if path.len() > 32767 || path.chars().any(char::is_control) {
        return Err("所选目录名称无法安全保存".into());
    }
    Ok(path.to_owned())
}

#[cfg(windows)]
pub fn pick_folder(owner: isize) -> Result<Option<PathBuf>, String> {
    use std::{ffi::c_void, os::windows::ffi::OsStringExt};
    use windows::Win32::{Foundation::HWND, System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
        CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    }, UI::Shell::{
        FileOpenDialog, IFileOpenDialog, FOS_DONTADDTORECENT, FOS_FORCEFILESYSTEM, FOS_PATHMUSTEXIST,
        FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
    }};
    use windows::core::{HRESULT, PWSTR};
    struct ComApartment;
    impl Drop for ComApartment {
        fn drop(&mut self) { unsafe { CoUninitialize() }; }
    }
    struct ShellString(PWSTR);
    impl Drop for ShellString {
        fn drop(&mut self) { unsafe { CoTaskMemFree(Some(self.0.0.cast::<c_void>())) }; }
    }
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)
            .ok().map_err(|_| "无法启动 Windows 文件夹选择器")?;
        let _apartment = ComApartment;
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
            .map_err(|_| "无法创建 Windows 文件夹选择器")?;
        let options = dialog.GetOptions().map_err(|_| "无法配置文件夹选择器")?;
        dialog.SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_DONTADDTORECENT)
            .map_err(|_| "无法配置文件夹选择器")?;
        match dialog.Show(Some(HWND(owner as *mut c_void))) {
            Ok(()) => {}
            Err(e) if e.code() == HRESULT(0x800704C7u32 as i32) => return Ok(None),
            Err(_) => return Err("文件夹选择器未能完成".into()),
        }
        let item = dialog.GetResult().map_err(|_| "没有可访问的本地目录")?;
        let path = ShellString(item.GetDisplayName(SIGDN_FILESYSPATH).map_err(|_| "没有可访问的本地目录")?);
        if path.0.is_null() { return Err("没有可访问的本地目录".into()); }
        Ok(Some(PathBuf::from(std::ffi::OsString::from_wide(path.0.as_wide()))))
    }
}
