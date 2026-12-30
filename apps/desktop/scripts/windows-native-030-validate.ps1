#Requires -Version 5.1
<#
.SYNOPSIS
  Isolated Windows validation for the 0.3.0 native runtime track.

.DESCRIPTION
  Creates a data root whose path contains spaces and Chinese characters,
  then runs the Windows runtime / Job Object tests. Uses synthetic peers
  only. Does not install, sign, publish, or call provider accounts.
#>
[CmdletBinding()]
param(
  [string]$DataRoot = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if ($env:OS -ne 'Windows_NT') {
  throw 'windows-native-030-validate.ps1 must run on Windows.'
}

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
if ([string]::IsNullOrWhiteSpace($DataRoot)) {
  $DataRoot = Join-Path $env:TEMP ('Libravion 隔离 数据 030 ' + [guid]::NewGuid().ToString('N'))
}
if (-not [IO.Path]::IsPathRooted($DataRoot)) {
  throw "Data root must be absolute: $DataRoot"
}
if ($DataRoot -notmatch ' ' -or $DataRoot -notmatch '隔离') {
  throw "Data root must contain a space and Chinese characters: $DataRoot"
}

$protected = @()
if ($env:LOCALAPPDATA) {
  $protected += (Join-Path $env:LOCALAPPDATA 'com.libravion.desktop')
  $protected += $env:LOCALAPPDATA
}
foreach ($root in $protected) {
  $full = [IO.Path]::GetFullPath($DataRoot)
  $guard = [IO.Path]::GetFullPath($root)
  if ($full.Equals($guard, [StringComparison]::OrdinalIgnoreCase) -or
      $full.StartsWith($guard.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to use a personal data root: $DataRoot"
  }
}

New-Item -ItemType Directory -Force -Path $DataRoot | Out-Null
$env:LIBRAVION_DATA_ROOT = $DataRoot
# Do not force LIBRAVION_GUI_NO_PROVIDER globally here: the suite mixes
# synthetic Node peer tests with offline_mode_refuses_connect_without_creating_provider_state,
# which explicitly spawns an isolated child process with LIBRAVION_GUI_NO_PROVIDER=1.

Push-Location (Join-Path $repo 'apps\desktop\src-tauri')
try {
  cargo test --locked --bin Libravion -- --test-threads=1 windows_runtime:: windows_process:: process_host::
  if ($LASTEXITCODE) { throw 'Windows native validation tests failed' }
} finally {
  Pop-Location
}

Write-Output "WINDOWS_NATIVE_030_VALIDATE_OK=$DataRoot"
Write-Output 'SCENARIOS=paths,discovery,connect-failure-refresh,session-recovery,stop-tree,legacy-records,offline'
