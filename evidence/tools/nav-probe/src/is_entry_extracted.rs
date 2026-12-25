#[cfg(windows)]
const TRUSTED_ENTRY_ORIGINS: &[(&str, &str)] = &[("https", "tauri.localhost")];
#[cfg(not(windows))]
const TRUSTED_ENTRY_ORIGINS: &[(&str, &str)] = &[("tauri", "localhost")];

// The exact entry documents of the embedded single page application. Every
// other path of the bundle stays unreachable by navigation.
const TRUSTED_ENTRY_PATHS: &[&str] = &["/", "/index.html"];

// This single-page application has no remote views or deep links.
//
// Only the two exact trusted origins above and the two exact entry paths
// below may load. Credentials, queries and fragments are rejected, and every
// other scheme, host or path stays denied. A non-default explicit port is
// rejected as well; a default port is normalized away by the URL parser and
// denotes the same origin, so it stays allowed.
fn is_entry(url: &Url) -> bool {
    if !url.username().is_empty() || url.password().is_some() || url.port().is_some() {
        return false;
    }
    if url.query().is_some() || url.fragment().is_some() {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let scheme = url.scheme();
    TRUSTED_ENTRY_ORIGINS
        .iter()
        .any(|(trusted_scheme, trusted_host)| {
            scheme == *trusted_scheme && host == *trusted_host
        })
        && TRUSTED_ENTRY_PATHS.contains(&url.path())
}
