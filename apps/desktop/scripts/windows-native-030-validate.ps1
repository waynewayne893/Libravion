#Requires -Version 5.1
<#
.SYNOPSIS
  Isolated Windows validation for the 0.3.0 native runtime track.

.DESCRIPTION
  Creates a data root whose path contains spaces and Chinese characters,
  then runs the Windows runtime, account and Job Object tests. Uses synthetic peers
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
. (Join-Path $PSScriptRoot 'windows-qa-isolation.ps1')

# The usual per-user TEMP is inside LOCALAPPDATA, which the existing QA
# isolation helper protects. Select a fresh root outside it without excluding
# any of its protected subdirectories or weakening reparse-point checks.
if ([string]::IsNullOrWhiteSpace($DataRoot)) {
  $parent = $env:RUNNER_TEMP
  if ([string]::IsNullOrWhiteSpace($parent) -or
      ($env:LOCALAPPDATA -and (Test-IsolationPathUnder $parent $env:LOCALAPPDATA))) {
    $parent = $env:USERPROFILE
  }
  if ([string]::IsNullOrWhiteSpace($parent)) { throw 'No isolated Windows user folder available.' }
  $DataRoot = Join-Path $parent ('Libravion 隔离 030 ' + [guid]::NewGuid().ToString('N'))
}
if ($DataRoot -notmatch '^[A-Za-z]:[\\/]') { throw 'Use a fully qualified local drive path.' }
$DataRoot = Normalize-IsolationPath $DataRoot
if ($DataRoot -notmatch ' ' -or $DataRoot -notmatch '隔离') {
  throw 'Data root must contain a space and the marker 隔离.'
}
if (Test-Path -LiteralPath $DataRoot) { throw 'Use a fresh data root for each run.' }
$DataRoot = New-IsolatedDataRoot $DataRoot $repo 'Libravion 隔离 030'
$vars = @('LIBRAVION_DATA_ROOT', 'CARGO_TARGET_DIR', 'TEMP', 'TMP')
$prior = @{}
foreach ($name in $vars) { $prior[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
Push-Location (Join-Path $repo 'apps\desktop\src-tauri')
try {
  $env:LIBRAVION_DATA_ROOT = Join-Path $DataRoot 'data'
  $env:CARGO_TARGET_DIR = Join-Path $DataRoot 'target'
  $env:TEMP = Join-Path $DataRoot 'temp'
  $env:TMP = $env:TEMP
  foreach ($dir in @($env:LIBRAVION_DATA_ROOT, $env:TEMP, $env:CARGO_TARGET_DIR)) {
    New-Item -ItemType Directory -Path $dir | Out-Null
    Assert-NoReparsePoint $dir
  }
  # The offline child enables no-provider mode for its own lifetime. The
  # account cases use synthetic records and test-owned processes only.
  # Include the confirmation, login cancellation and stale billing regressions.
  cargo test --locked --bin Libravion -- --test-threads=1 windows_runtime:: windows_process:: process_host:: agent_auth::tests:: provider_driver::tests::session_checks::
  if ($LASTEXITCODE) { throw 'Windows native validation tests failed' }
} finally {
  foreach ($name in $vars) { [Environment]::SetEnvironmentVariable($name, $prior[$name], 'Process') }
  Pop-Location
}

Write-Output "WINDOWS_NATIVE_030_VALIDATE_OK=$DataRoot"
Write-Output 'SCENARIOS=paths,discovery,connect-failure-refresh,session-recovery,stop-tree,legacy-records,offline,public-status,program-choice,login-cancel,billing-refresh'
