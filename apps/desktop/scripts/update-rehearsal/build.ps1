# Windows GitHub Actions only. Does not use release credentials or sign production code.
$ErrorActionPreference='Stop'
if ($env:GITHUB_EVENT_NAME -ne 'push' -or $env:GITHUB_REF -ne 'refs/heads/dot/track-a-update-rehearsal-ci' -or !$env:RUNNER_TEMP) {
  throw 'Isolated rehearsal workflow only'
}
$root=Join-Path $env:RUNNER_TEMP 'libravion-rehearsal-delivery'
$private=Join-Path $env:RUNNER_TEMP 'libravion-rehearsal-signing'
New-Item -ItemType Directory -Path $root,$private | Out-Null
$base=(Resolve-Path apps/desktop).Path
$tauri=Join-Path $base 'src-tauri'
$src=Join-Path $tauri 'src'
$utf8=[Text.UTF8Encoding]::new($false)
$openssl=(Get-Command openssl -ErrorAction SilentlyContinue).Source
if (!$openssl) { $openssl=Join-Path $env:ProgramFiles 'Git/usr/bin/openssl.exe' }
function Invoke-Checked($exe, $argv) {
  & $exe @argv
  if ($LASTEXITCODE -ne 0) { throw "$exe failed ($LASTEXITCODE)" }
}
$ca=Join-Path $src 'rehearsal-ca.pem'
$leafKey=Join-Path $root 'mock-https-key.pem'
$leafCert=Join-Path $root 'mock-https-cert.pem'
$caKey=Join-Path $private 'ca.key'
$req=Join-Path $private 'mock.csr'
$ext=Join-Path $private 'mock.ext'
@('subjectAltName=IP:127.0.0.1','extendedKeyUsage=serverAuth','basicConstraints=CA:FALSE') | Set-Content -LiteralPath $ext -Encoding ascii
Invoke-Checked $openssl @('req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','5','-subj','/CN=Libravion isolated rehearsal CA','-addext','basicConstraints=critical,CA:TRUE','-keyout',$caKey,'-out',$ca)
Invoke-Checked $openssl @('req','-new','-newkey','rsa:2048','-nodes','-subj','/CN=127.0.0.1','-keyout',$leafKey,'-out',$req)
Invoke-Checked $openssl @('x509','-req','-in',$req,'-CA',$ca,'-CAkey',$caKey,'-CAserial',(Join-Path $private 'serial'),'-CAcreateserial','-out',$leafCert,'-days','5','-sha256','-extfile',$ext)
Invoke-Checked $openssl @('verify','-CAfile',$ca,'-verify_ip','127.0.0.1',$leafCert)
Copy-Item -LiteralPath $ca -Destination (Join-Path $root 'rehearsal-ca.pem')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'serve-rehearsal.mjs') -Destination $root
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.txt') -Destination $root
function Edit($old,$new) {
  $old=$old.Replace("`r`n","`n")
  if (!$script:t.Contains($old)) { throw "Pinned updater source drift: $old" }
  $script:t=$script:t.Replace($old,$new)
}
$p=Join-Path $src 'updates.rs'; $script:t=[IO.File]::ReadAllText($p).Replace("`r`n","`n")
Edit 'https://github.com/{}/releases/download/{}/latest.json' 'https://127.0.0.1:47847/{}/releases/download/{}/latest.json'
Edit 'url.host_str() != Some("github.com")' 'url.host_str() != Some("127.0.0.1")'
Edit '|| url.port().is_some()' '|| url.port() != Some(47847)'
Edit 'let client = reqwest::blocking::Client::builder()' 'let cert = reqwest::Certificate::from_pem(include_bytes!("rehearsal-ca.pem")).map_err(updater_error)?;
    let client = reqwest::blocking::Client::builder().no_proxy().add_root_certificate(cert).redirect(reqwest::redirect::Policy::none())'
Edit 'https://api.github.com/repos/{repo}/releases?per_page=100' 'https://127.0.0.1:47847/repos/{repo}/releases?per_page=100'
Edit '    let mut builder = app
' '    let cert = reqwest::Certificate::from_pem(include_bytes!("rehearsal-ca.pem")).map_err(updater_error)?;
    let mut builder = app
'
Edit '        .pubkey(pubkey);' '        .pubkey(pubkey)
        .no_proxy()
        .configure_client(move |client| client.add_root_certificate(cert.clone()).redirect(reqwest::redirect::Policy::none()));'

[IO.File]::WriteAllText($p,$script:t,$utf8)
$p=Join-Path $src 'provider_stats.rs'; $script:t=[IO.File]::ReadAllText($p).Replace("`r`n","`n")
Edit 'no_provider_mode_from(std::env::var("LIBRAVION_GUI_NO_PROVIDER").ok().as_deref())' 'true'

[IO.File]::WriteAllText($p,$script:t,$utf8)
$p=Join-Path $src 'app_data.rs'; $script:t=[IO.File]::ReadAllText($p).Replace("`r`n","`n")
Edit '"com.libravion.desktop"' '"com.libravion.rehearsal.bb4735e"'
$pattern='(?s)(pub fn resolve_from_env[^\n]*\n)    if let Some\(root\) = std::env::var_os\("LIBRAVION_DATA_ROOT"\).*?\n    \}\n'
if (![regex]::IsMatch($script:t,$pattern)) { throw 'Production data override could not be removed' }
$script:t=[regex]::Replace($script:t,$pattern,'$1')
[IO.File]::WriteAllText($p,$script:t,$utf8)
$path=Join-Path $tauri 'Cargo.toml'
$script:t=[IO.File]::ReadAllText($path).Replace("`r`n","`n")
Edit 'name = "Libravion"' 'name = "LibravionRehearsal"'
[IO.File]::WriteAllText($path,$script:t,$utf8)
$key=Join-Path $private 'throwaway.key'
Push-Location $base
try {
  # Avoid logging signer output, which may contain key material.
  npm exec --yes --package @tauri-apps/cli@2.13.1 -- tauri signer generate --ci --write-keys $key *> (Join-Path $private 'signer.log')
  if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath "$key.pub")) { throw 'Disposable signing key generation failed' }
  $env:TAURI_SIGNING_PRIVATE_KEY=$key
  $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD=''
  $env:LIBRAVION_UPDATER_PUBKEY=(Get-Content -LiteralPath "$key.pub" -Raw).Trim()
  $env:LIBRAVION_BUILD_SHA=$env:GITHUB_SHA
  $env:CARGO_TARGET_DIR=Join-Path $tauri 'target'
  $cfgPath=Join-Path $tauri 'tauri.conf.json'
  $cfg=Get-Content -LiteralPath $cfgPath -Raw | ConvertFrom-Json -AsHashtable
  $cfg.productName='Libravion Update Rehearsal'
  $cfg.identifier='com.libravion.rehearsal.bb4735e'
  $cfg.mainBinaryName='LibravionRehearsal'
  $cfg.plugins.updater.pubkey=$env:LIBRAVION_UPDATER_PUBKEY
  if ($cfg.plugins.updater.requireSignedVersion -ne $true -or $cfg.bundle.createUpdaterArtifacts -ne $true) { throw 'Missing required updater signature/version checks' }
  foreach ($version in @('0.2.0-preview.1','0.2.0-preview.2')) {
    if ($version -eq '0.2.0-preview.2') {
      foreach ($name in @('Cargo.toml','Cargo.lock')) {
        $p=Join-Path $tauri $name
        $script:t=[IO.File]::ReadAllText($p)
        Edit 'version = "0.2.0-preview.1"' 'version = "0.2.0-preview.2"'
        [IO.File]::WriteAllText($p,$script:t,$utf8)
      }
    }
    $cfg.version=$version
    [IO.File]::WriteAllText($cfgPath,($cfg | ConvertTo-Json -Depth 20),$utf8)
    Invoke-Checked 'npm' @('exec','--yes','--package','@tauri-apps/cli@2.13.1','--','tauri','build','--ci','--bundles','nsis','--','--locked')
    $compiled=Join-Path $env:CARGO_TARGET_DIR 'release/LibravionRehearsal.exe'
    if (!(Test-Path -LiteralPath $compiled)) { throw 'Isolated executable name not emitted' }
    $bundle=Join-Path $env:CARGO_TARGET_DIR "release/bundle/nsis/Libravion Update Rehearsal_${version}_x64-setup.exe"
    $sig=(Get-Content -LiteralPath "$bundle.sig" -Raw).Trim()
    $comment=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($sig))
    if ($comment -notmatch ('(?m)^trusted comment:.*\tversion:' + [regex]::Escape($version) + '\s*$')) { throw 'Installer signature is missing its expected version' }
    $stage=Join-Path $root "feeds/v$version"
    New-Item -ItemType Directory -Path $stage | Out-Null
    $file="Libravion_${version}_x64-setup.exe"
    Copy-Item -LiteralPath $bundle -Destination (Join-Path $stage $file)
    Copy-Item -LiteralPath "$bundle.sig" -Destination (Join-Path $stage "$file.sig")
    $hash=(Get-FileHash -LiteralPath $bundle).Hash.ToLowerInvariant()
    $manifest=@{version=$version;channel='preview';commit=$env:GITHUB_SHA;schemaVersion=9;sha256=$hash;notes='Libravion isolated update rehearsal, not for everyday use';pub_date=[datetime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ');platforms=@{'windows-x86_64'=@{url="https://127.0.0.1:47847/waynewayne893/Libravion/releases/download/v$version/$file";signature=$sig}}}
    [IO.File]::WriteAllText((Join-Path $stage 'latest.json'),($manifest | ConvertTo-Json -Depth 6),$utf8)
    Write-Output "TEST INSTALLER $version SHA256=$hash"
  }
} finally {
  Pop-Location
  Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY,Env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD -ErrorAction SilentlyContinue
}
$server=Start-Process node -ArgumentList @('serve-rehearsal.mjs') -WorkingDirectory $root -WindowStyle Hidden -PassThru
try {
  $catalog='https://127.0.0.1:47847/repos/waynewayne893/Libravion/releases?per_page=100'
  $listing=Join-Path $private 'listing.json'
  Invoke-Checked 'curl.exe' @('--noproxy','*','--cacert',$ca,'--fail','--silent','--show-error','--retry','3','--retry-connrefused','--output',$listing,$catalog)
  if (@(Get-Content -LiteralPath $listing -Raw | ConvertFrom-Json).Count -ne 2) { throw 'Expected exactly two loopback versions' }
  foreach ($version in @('0.2.0-preview.1','0.2.0-preview.2')) {
    $manifest=Get-Content -LiteralPath (Join-Path $root "feeds/v$version/latest.json") -Raw | ConvertFrom-Json
    $download=Join-Path $private 'check-download.exe'
    Invoke-Checked 'curl.exe' @('--noproxy','*','--cacert',$ca,'--fail','--silent','--show-error','--output',$download,$manifest.platforms.'windows-x86_64'.url)
    if ((Get-FileHash -LiteralPath $download).Hash.ToLowerInvariant() -ne $manifest.sha256) { throw 'HTTPS payload hash mismatch' }
  }
} finally {
  if (!$server.HasExited) { Stop-Process -InputObject $server }
}
Write-Output 'Both isolated test packages signed and served over verified loopback HTTPS. Native installation was not executed in CI.'
