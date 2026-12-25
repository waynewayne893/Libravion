# Shared isolation preflight for the Windows QA smokes.
#
# Both smokes launch a real desktop application, so the isolation has to be
# proven before anything is started. Every check fails closed: when the
# isolation cannot be proven the caller exits with code 3 and the candidate
# is never launched.
#
# The checks close the gaps an independent audit found:
#   * a junction or a symlink (reparse point) could alias a protected root,
#     so any reparse point in the candidate data root is refused outright;
#   * Windows paths are case-insensitive, so every protected-root comparison
#     is case-insensitive too;
#   * the data root is verified again after it has been created, so a path
#     that was swapped in between the check and the launch is refused;
#   * the WebView2 profile lives inside the isolated root, never next to the
#     candidate.

function Stop-Isolation([string]$reason){
  Write-Host ("ISOLATION CHECK FAILED: " + $reason)
  exit 3
}

function Normalize-IsolationPath([string]$path){
  $full=[System.IO.Path]::GetFullPath($path)
  $trimmed=$full.TrimEnd([System.IO.Path]::DirectorySeparatorChar,[System.IO.Path]::AltDirectorySeparatorChar)
  if($trimmed.Length -eq 0){return $full}
  return $trimmed
}

function Test-IsolationPathUnder([string]$candidate,[string]$root){
  # Windows path comparison is case-insensitive; a case-sensitive prefix
  # check can be bypassed by the casing of the path alone.
  $c=Normalize-IsolationPath $candidate
  $r=Normalize-IsolationPath $root
  if($c.Equals($r,[System.StringComparison]::OrdinalIgnoreCase)){return $true}
  $prefix=$r+[System.IO.Path]::DirectorySeparatorChar
  return $c.StartsWith($prefix,[System.StringComparison]::OrdinalIgnoreCase)
}

function Assert-NoReparsePoint([string]$path){
  # A junction or a symlink can alias a protected root, so a reparse point
  # anywhere in the path is refused instead of being followed.
  $current=Normalize-IsolationPath $path
  while($true){
    $item=Get-Item -LiteralPath $current -Force -ErrorAction SilentlyContinue
    if($null -ne $item){
      if(($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0){
        Stop-Isolation ("the path contains a reparse point: " + $current)
      }
    }
    $parent=[System.IO.Path]::GetDirectoryName($current)
    if([string]::IsNullOrEmpty($parent)){break}
    $next=Normalize-IsolationPath $parent
    if($next.Equals($current,[System.StringComparison]::OrdinalIgnoreCase)){break}
    $current=$next
  }
}

function New-IsolatedDataRoot([string]$requested,[string]$candidateFolder,[string]$label){
  if([string]::IsNullOrWhiteSpace($requested)){
    $requested=Join-Path $env:TEMP ($label + "-" + [guid]::NewGuid().ToString("N"))
  }
  if(![System.IO.Path]::IsPathRooted($requested)){ Stop-Isolation ("the data root must be an absolute path: " + $requested) }
  $root=Normalize-IsolationPath $requested
  Assert-NoReparsePoint $root
  $protected=@()
  if(![string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)){
    $protected+=(Normalize-IsolationPath (Join-Path $env:LOCALAPPDATA "com.libravion.desktop"))
    $protected+=(Normalize-IsolationPath $env:LOCALAPPDATA)
  }
  if(![string]::IsNullOrWhiteSpace($candidateFolder)){
    $protected+=(Normalize-IsolationPath $candidateFolder)
  }
  foreach($p in $protected){
    if(Test-IsolationPathUnder $root $p){
      Stop-Isolation ("the data root must not live under the protected root " + $p + ": " + $root)
    }
  }
  New-Item -ItemType Directory -Force -Path $root | Out-Null
  # Final path verification: the directory that now exists must still be the
  # intended one, must not be a reparse point and must still be outside every
  # protected root.
  $item=Get-Item -LiteralPath $root -Force -ErrorAction SilentlyContinue
  if($null -eq $item){ Stop-Isolation ("the isolated data root does not exist: " + $root) }
  if(($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0){
    Stop-Isolation ("the isolated data root is a reparse point: " + $root)
  }
  $final=Normalize-IsolationPath $item.FullName
  foreach($p in $protected){
    if(Test-IsolationPathUnder $final $p){
      Stop-Isolation ("the final data root is inside the protected root " + $p + ": " + $final)
    }
  }
  return $final
}

function Set-IsolatedEnvironment([string]$root,[string]$browserArguments,[bool]$noProvider){
  $env:LIBRAVION_DATA_ROOT=$root
  if($noProvider){
    $env:LIBRAVION_GUI_NO_PROVIDER="1"
  } else {
    Remove-Item Env:LIBRAVION_GUI_NO_PROVIDER -ErrorAction SilentlyContinue
  }
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$browserArguments
  $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $root "webview2-data"
  New-Item -ItemType Directory -Force -Path $env:WEBVIEW2_USER_DATA_FOLDER | Out-Null
  if(-not (Test-IsolationPathUnder $env:WEBVIEW2_USER_DATA_FOLDER $root)){
    Stop-Isolation "the WebView2 profile must live inside the isolated data root"
  }
  $profile=Get-Item -LiteralPath $env:WEBVIEW2_USER_DATA_FOLDER -Force -ErrorAction SilentlyContinue
  if($null -eq $profile){ Stop-Isolation "the WebView2 profile directory was not created" }
  if(($profile.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0){
    Stop-Isolation "the WebView2 profile directory is a reparse point"
  }
  if($env:LIBRAVION_DATA_ROOT -ne $root){ Stop-Isolation "the isolated data root did not reach the process environment" }
  if($noProvider -and $env:LIBRAVION_GUI_NO_PROVIDER -ne "1"){
    Stop-Isolation "the no-provider switch did not reach the process environment"
  }
  $mode=if($noProvider){"synthetic"}else{"real"}
  Write-Host ("ISOLATION OK: mode=" + $mode + " dataRoot=" + $root)
}
