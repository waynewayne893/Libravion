#Requires -Version 7.0
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$HostExe,
  [Parameter(Mandatory)][string]$OutputDir,
  [Parameter(Mandatory)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.-]+)?$')][string]$ReleaseVersion,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{40}$')][string]$SourceCommit
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$commit = $SourceCommit.ToLowerInvariant()
$exe = Get-Item -LiteralPath $HostExe
if ($exe.PSIsContainer -or $exe.Name -cne 'Libravion.exe' -or $exe.Length -le 0) {
  throw 'Expected a non-empty release Libravion.exe.'
}
# Verify Windows PE and AMD64 rather than labelling an arbitrary binary x64.
$reader = [IO.BinaryReader]::new([IO.File]::OpenRead($exe.FullName))
try {
  if ($reader.BaseStream.Length -lt 70 -or $reader.ReadUInt16() -ne 0x5A4D) { throw 'Host is not a Windows PE executable.' }
  $reader.BaseStream.Position = 60
  $pe = $reader.ReadInt32()
  if ($pe -lt 64 -or $pe -gt ($reader.BaseStream.Length - 6)) { throw 'Host PE header offset is invalid.' }
  $reader.BaseStream.Position = $pe
  if ($reader.ReadUInt32() -ne 0x4550 -or $reader.ReadUInt16() -ne 0x8664) { throw 'Host is not a Windows x64 executable.' }
} finally { $reader.Dispose() }
$readme = Get-Item -LiteralPath (Join-Path $PSScriptRoot 'PORTABLE-WINDOWS-README.txt')
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../..')).Path
$noticeSources = [ordered]@{
  'Notices/LICENSE' = (Get-Item -LiteralPath (Join-Path $repoRoot 'LICENSE')).FullName
  'Notices/NOTICE' = (Get-Item -LiteralPath (Join-Path $repoRoot 'NOTICE')).FullName
  'Notices/THIRD_PARTY_NOTICES.md' = (Get-Item -LiteralPath (Join-Path $repoRoot 'THIRD_PARTY_NOTICES.md')).FullName
  'Notices/ACKNOWLEDGEMENTS.md' = (Get-Item -LiteralPath (Join-Path $repoRoot 'ACKNOWLEDGEMENTS.md')).FullName
  'Notices/KATEX-MIT-LICENSE.txt' = (Get-Item -LiteralPath (Join-Path $repoRoot 'licenses/KATEX-MIT-LICENSE.txt')).FullName
  'Notices/KATEX-FONTS-SIL-OFL-1.1.txt' = (Get-Item -LiteralPath (Join-Path $repoRoot 'licenses/KATEX-FONTS-SIL-OFL-1.1.txt')).FullName
  'Notices/RUNTIME-FRONTEND-LICENSES.txt' = (Get-Item -LiteralPath (Join-Path $repoRoot 'licenses/RUNTIME-FRONTEND-LICENSES.txt')).FullName
  'Notices/PLATFORM-BINDINGS-LICENSES.txt' = (Get-Item -LiteralPath (Join-Path $repoRoot 'licenses/PLATFORM-BINDINGS-LICENSES.txt')).FullName
}
$config = Get-Content -LiteralPath (Join-Path $PSScriptRoot '../src-tauri/tauri.conf.json') -Raw | ConvertFrom-Json
$appVersion = [string]$config.version
if ([string]::IsNullOrWhiteSpace($appVersion)) { throw 'Tauri application version missing.' }
$dir = (New-Item -ItemType Directory -Force -Path $OutputDir).FullName
$name = "Libravion-$ReleaseVersion-windows-x64-portable.zip"
$destination = Join-Path $dir $name
$sidecar = Join-Path $dir "$name.sha256"
$temp = Join-Path $dir ('.portable-' + [guid]::NewGuid().ToString('N') + '.zip')
$tempHash = "$temp.sha256"
$utf8 = [Text.UTF8Encoding]::new($false)
$ordinal = [StringComparer]::Ordinal
$time = [DateTimeOffset]::new(2000,1,1,0,0,0,[TimeSpan]::Zero)
function FileHash([string]$p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() }
function BytesHash([byte[]]$bytes) { [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant() }

$exeHash = FileHash $exe.FullName
$readmeHash = FileHash $readme.FullName
$manifest = [ordered]@{
  schemaVersion = 1
  releaseVersion = $ReleaseVersion
  appDeclaredVersion = $appVersion
  sourceCommit = $commit
  platform = 'windows-x64'
  distribution = 'portable'
  executableSha256 = $exeHash
}
$manifestBytes = $utf8.GetBytes(($manifest | ConvertTo-Json -Compress) + "`n")
$manifestHash = BytesHash $manifestBytes
$sumLines = [Collections.Generic.List[string]]::new()
$sumLines.Add("$exeHash  Libravion.exe")
$sumLines.Add("$readmeHash  README.txt")
$sumLines.Add("$manifestHash  BUILD-MANIFEST.json")
$expected = [Collections.Generic.Dictionary[string,string]]::new($ordinal)
$expected.Add('Libravion.exe', $exeHash)
$expected.Add('README.txt', $readmeHash)
$expected.Add('BUILD-MANIFEST.json', $manifestHash)
foreach ($noticeName in $noticeSources.Keys) {
  $noticeHash = FileHash $noticeSources[$noticeName]
  $sumLines.Add("$noticeHash  $noticeName")
  $expected.Add($noticeName, $noticeHash)
}
$sumsBytes = $utf8.GetBytes(($sumLines -join "`n") + "`n")
$expected.Add('SHA256SUMS.txt', (BytesHash $sumsBytes))

try {
  $out = [IO.File]::Open($temp, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try {
    $zip = [IO.Compression.ZipArchive]::new($out, [IO.Compression.ZipArchiveMode]::Create, $true)
    try {
      $items = [ordered]@{'Libravion.exe' = $exe.FullName; 'README.txt' = $readme.FullName; 'BUILD-MANIFEST.json' = $manifestBytes; 'SHA256SUMS.txt' = $sumsBytes}
      foreach ($noticeName in $noticeSources.Keys) {
        $items.Add($noticeName, $noticeSources[$noticeName])
      }
      foreach ($key in $items.Keys) {
        $entry = $zip.CreateEntry($key, [IO.Compression.CompressionLevel]::Optimal)
        $entry.LastWriteTime = $time
        $entryOut = $entry.Open()
        try {
          if ($items[$key] -is [string]) {
            $inputFile = [IO.File]::OpenRead($items[$key])
            try { $inputFile.CopyTo($entryOut) } finally { $inputFile.Dispose() }
          } else {
            $entryOut.Write($items[$key], 0, $items[$key].Length)
          }
        } finally { $entryOut.Dispose() }
      }
    } finally { $zip.Dispose() }
  } finally { $out.Dispose() }
  # Verify exact expected entries (including full Notices/* license texts) and
  # hash the decompressed payloads without executing them.
  $seen = [Collections.Generic.HashSet[string]]::new($ordinal)
  $archive = [IO.Compression.ZipFile]::OpenRead($temp)
  try {
    if ($archive.Entries.Count -ne $expected.Count) { throw 'Portable ZIP has an unexpected entry count.' }
    foreach ($entry in $archive.Entries) {
      if (!$expected.ContainsKey($entry.FullName) -or !$seen.Add($entry.FullName)) { throw 'Portable ZIP contains an unexpected or duplicate name.' }
      $entryIn = $entry.Open()
      try { $got = (Get-FileHash -InputStream $entryIn -Algorithm SHA256).Hash.ToLowerInvariant() } finally { $entryIn.Dispose() }
      if ($got -cne $expected[$entry.FullName]) { throw "Decompressed hash mismatch: $($entry.FullName)" }
    }
  } finally { $archive.Dispose() }

  $zipHash = FileHash $temp
  [IO.File]::WriteAllText($tempHash, "$zipHash  $name`n", $utf8)
  [IO.File]::Move($temp, $destination, $true)
  [IO.File]::Move($tempHash, $sidecar, $true)
  Write-Output "PORTABLE_ZIP=$destination"
  Write-Output "PORTABLE_SHA256=$zipHash"
} finally {
  foreach ($file in @($temp, $tempHash)) {
    if ([IO.File]::Exists($file)) { [IO.File]::Delete($file) }
  }
}
