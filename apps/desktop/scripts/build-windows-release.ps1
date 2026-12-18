param(
  [string]$OpsRoot = '',
  [string]$BuildRoot = '',
  [switch]$SkipFrontend
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
if (-not $OpsRoot) {
  $OpsRoot = (Resolve-Path (Join-Path $repo '..\..\..\ops')).Path
}
if (-not $BuildRoot) { $BuildRoot = Join-Path $OpsRoot 'build-alpha2' }
$toolchain = Join-Path $OpsRoot 'toolchain'
$vc = Join-Path $toolchain 'vc\Tools\MSVC\14.44.35207'
$sdk = 'C:\Program Files (x86)\Windows Kits\10\10.0.26100.0'

if (-not (Test-Path $vc)) { throw "MSVC toolchain not found: $vc" }
if (-not (Test-Path (Join-Path $toolchain 'cargo\bin\cargo.exe'))) {
  throw "Vendored cargo not found under: $toolchain"
}

$env:CARGO_HOME = Join-Path $toolchain 'cargo'
$env:RUSTUP_HOME = Join-Path $toolchain 'rustup'
# The build target lives outside the deep worktree path: the MSVC object
# writer cannot always create files under the long worktree path.
$env:CARGO_TARGET_DIR = Join-Path $BuildRoot 'target'
$env:TEMP = Join-Path $BuildRoot 'temp'
$env:TMP = $env:TEMP
[void][IO.Directory]::CreateDirectory($env:TEMP)
$env:Path = "$($env:CARGO_HOME)\bin;$vc\bin\Hostx64\x64;$sdk\bin\x64;" + $env:Path
$env:INCLUDE = "$vc\include;$sdk\Include\ucrt;$sdk\Include\shared;$sdk\Include\um;$sdk\Include\winrt"
$env:LIB = "$vc\lib\x64;$sdk\Lib\ucrt\x64;$sdk\Lib\um\x64"
$env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER = Join-Path $vc 'bin\Hostx64\x64\link.exe'

Push-Location $repo
try {
  if (-not $SkipFrontend) {
    npm.cmd run build
    if ($LASTEXITCODE) { throw 'Frontend build failed' }
  }
  Push-Location 'apps/desktop/src-tauri'
  try {
    cargo build --release --locked --offline -j 4
    if ($LASTEXITCODE) { throw 'Rust release build failed' }
  } finally { Pop-Location }
} finally { Pop-Location }

[void][IO.Directory]::CreateDirectory($env:CARGO_TARGET_DIR)
$exe = Join-Path $env:CARGO_TARGET_DIR 'release\Libravion.exe'
if (-not (Test-Path $exe)) { throw "Release binary missing: $exe" }
Write-Output "RELEASE_EXE=$exe"