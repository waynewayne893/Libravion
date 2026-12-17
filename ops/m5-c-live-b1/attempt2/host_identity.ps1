param([string]$Out = 'host-identity.json')

# Records the integrity level of this host and of the given child processes.
# The zero-inference program must show a Medium integrity host and a Medium
# integrity child; a toolchain that merely exists proves nothing.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TokenInfo {
  [DllImport("advapi32.dll", SetLastError = true)]
  public static extern bool OpenProcessToken(IntPtr h, uint acc, out IntPtr t);
  [DllImport("advapi32.dll", SetLastError = true)]
  public static extern bool GetTokenInformation(IntPtr t, int c, IntPtr b, int l, out int r);
  [DllImport("kernel32.dll")]
  public static extern IntPtr OpenProcess(uint acc, bool inherit, int pid);
  [DllImport("kernel32.dll")]
  public static extern bool CloseHandle(IntPtr h);
}
'@

function Read-Sid([IntPtr]$buf, [int]$size) {
  # Scan the buffer for a revision 1 SID and decode the first one that
  # carries a sub authority count, so the structure layout does not matter.
  for ($offset = 0; $offset -le ($size - 12); $offset++) {
    $ptr = [IntPtr]::Add($buf, $offset)
    if ([Runtime.InteropServices.Marshal]::ReadByte($ptr, 0) -ne 1) { continue }
    $count = [Runtime.InteropServices.Marshal]::ReadByte($ptr, 1)
    if ($count -lt 1 -or $count -gt 8) { continue }
    $need = 8 + $count * 4
    if ($offset + $need -gt $size) { continue }
    $authority = @()
    for ($i = 0; $i -lt 6; $i++) { $authority += [Runtime.InteropServices.Marshal]::ReadByte($ptr, 2 + $i).ToString('X2') }
    $sid = 'S-1-1-' + ($authority -join '')
    for ($i = 0; $i -lt $count; $i++) {
      $off = 8 + $i * 4
      $sub = [uint32]0
      for ($k = 0; $k -lt 4; $k++) { $sub = ($sub -shl 8) -bor [uint32][Runtime.InteropServices.Marshal]::ReadByte($ptr, $off + $k) }
      $sid += '-' + $sub
    }
    return $sid
  }
  return 'unknown'
}

function Get-Integrity([int]$ProcessId) {
  $h = [TokenInfo]::OpenProcess(0x1000, $false, $ProcessId)
  if ($h -eq [IntPtr]::Zero) { return 'unknown' }
  $t = [IntPtr]::Zero
  if (-not [TokenInfo]::OpenProcessToken($h, 0x0008, [ref]$t)) { [TokenInfo]::CloseHandle($h) | Out-Null; return 'unknown' }
  $size = 0
  [TokenInfo]::GetTokenInformation($t, 25, [IntPtr]::Zero, 0, [ref]$size) | Out-Null
  if ($size -le 0) { [TokenInfo]::CloseHandle($t) | Out-Null; [TokenInfo]::CloseHandle($h) | Out-Null; return 'unknown' }
  $buf = [Runtime.InteropServices.Marshal]::AllocHGlobal($size)
  [TokenInfo]::GetTokenInformation($t, 25, $buf, $size, [ref]$size) | Out-Null
  $sid = Read-Sid $buf $size
  [Runtime.InteropServices.Marshal]::FreeHGlobal($buf)
  [TokenInfo]::CloseHandle($t) | Out-Null
  [TokenInfo]::CloseHandle($h) | Out-Null
  if ($sid -like 'S-1-16-*') {
    switch ($sid.Split('-')[-1]) {
      '4096' { return 'low' }
      '8192' { return 'medium' }
      '12288' { return 'high' }
      '16384' { return 'system' }
    }
  }
  return $sid
}

$label = ((whoami /groups) | Select-String -Pattern 'Mandatory Label\\(High|Medium|Low|System)' | Select-Object -First 1)

$childIds = @()
if ($args.Count -gt 1) { $childIds = $args[1..($args.Count - 1)] | ForEach-Object { [int]$_ } }
$record = @{
  host_pid = $PID
  host_integrity = if ($label) { ($label.ToString().Trim() -split '\s+')[1] } else { 'unknown' }
  host_integrity_sid = Get-Integrity $PID
  host_mandatory_label = if ($label) { $label.ToString().Trim() } else { 'unknown' }
  children = @()
  recorded_at = (Get-Date).ToString('o')
}
foreach ($id in $childIds) {
  $record.children += @{ pid = $id; integrity = Get-Integrity $id }
}
$record | ConvertTo-Json -Depth 5 | Set-Content -Path $Out -Encoding UTF8
$record | ConvertTo-Json -Depth 5
