#Requires -Version 5.1
<#
.SYNOPSIS
  Locked-dependency Windows compile and native tests for feat/030-windows-native.

.DESCRIPTION
  Uses the repository lockfiles only. Does not install the product, sign,
  publish, or call provider accounts. Isolated data roots are the caller's
  responsibility; this script never writes the personal LOCALAPPDATA tree.
#>
[CmdletBinding()]
param(
  [switch]$SkipFrontend,
  [switch]$SkipTests
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
Push-Location $repo
try {
  if (-not $SkipFrontend) {
    npm ci --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE) { throw 'npm ci --ignore-scripts failed' }
    npm run build
    if ($LASTEXITCODE) { throw 'frontend build failed' }
  }

  Push-Location (Join-Path $repo 'apps\desktop\src-tauri')
  try {
    cargo fetch --locked
    if ($LASTEXITCODE) { throw 'cargo fetch --locked failed' }
    if (-not $SkipTests) {
      cargo test --locked --bin Libravion -- --test-threads=1
      if ($LASTEXITCODE) { throw 'cargo test --locked failed' }
    }
    cargo build --locked --release --bin Libravion
    if ($LASTEXITCODE) { throw 'cargo build --locked --release failed' }
  } finally {
    Pop-Location
  }

  $exe = Join-Path $repo 'apps\desktop\src-tauri\target\release\Libravion.exe'
  if (-not (Test-Path -LiteralPath $exe)) {
    throw "Release binary missing: $exe"
  }
  Write-Output "WINDOWS_LOCKED_BUILD_OK=$exe"
} finally {
  Pop-Location
}
