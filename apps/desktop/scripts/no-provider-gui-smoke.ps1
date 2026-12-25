param(
  [string]$Exe,
  [string]$DataRoot = ''
)
# Unified no-provider GUI smoke for the Alpha.2 workspace.
#
# The script is a QA helper, not a product path. It only runs the candidate in
# the synthetic no-provider mode and it establishes that isolation BEFORE it
# launches anything: when the isolation cannot be established it fails closed
# and the candidate is never started.
#
# Uses Windows UI Automation; run in an interactive desktop with powershell.exe -Sta.
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$folder=Split-Path $Exe

# --- isolation preflight: fail closed before any process is started ---------
function Fail-Closed([string]$reason){
  Write-Host ("ISOLATION CHECK FAILED: " + $reason)
  exit 3
}
if([string]::IsNullOrWhiteSpace($Exe)){ Fail-Closed 'no -Exe was given' }
if(!(Test-Path -LiteralPath $Exe -PathType Leaf)){ Fail-Closed ("candidate executable not found: " + $Exe) }
if([string]::IsNullOrWhiteSpace($DataRoot)){
  $DataRoot=Join-Path $env:TEMP ('libravion-no-provider-smoke-' + [guid]::NewGuid().ToString('N'))
}
if(![System.IO.Path]::IsPathRooted($DataRoot)){ Fail-Closed ('-DataRoot must be an absolute path: ' + $DataRoot) }
$resolved=[System.IO.Path]::GetFullPath($DataRoot)
$defaultRoot=Join-Path $env:LOCALAPPDATA 'com.libravion.desktop'
$resolvedDefault=[System.IO.Path]::GetFullPath($defaultRoot)
$resolvedLocal=[System.IO.Path]::GetFullPath($env:LOCALAPPDATA)
$resolvedFolder=[System.IO.Path]::GetFullPath($folder)
if($resolved.TrimEnd('\') -eq $resolvedDefault.TrimEnd('\')){ Fail-Closed ('-DataRoot must not be the real user data root: ' + $resolved) }
if($resolved.TrimEnd('\').StartsWith($resolvedLocal.TrimEnd('\') + '\')){ Fail-Closed ('-DataRoot must not live under LOCALAPPDATA: ' + $resolved) }
if($resolved.TrimEnd('\') -eq $resolvedFolder.TrimEnd('\')){ Fail-Closed ('-DataRoot must not be the candidate directory: ' + $resolved) }
New-Item -ItemType Directory -Force -Path $resolved | Out-Null
$env:LIBRAVION_GUI_NO_PROVIDER='1'
$env:LIBRAVION_DATA_ROOT=$resolved
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--force-renderer-accessibility --disable-background-networking'
$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $resolved 'webview2-data'
if($env:LIBRAVION_GUI_NO_PROVIDER -ne '1'){ Fail-Closed 'the no-provider switch did not reach the process environment' }
if($env:LIBRAVION_DATA_ROOT -ne $resolved){ Fail-Closed 'the isolated data root did not reach the process environment' }
if(!(Test-Path -LiteralPath $env:WEBVIEW2_USER_DATA_FOLDER -PathType Container)){
  New-Item -ItemType Directory -Force -Path $env:WEBVIEW2_USER_DATA_FOLDER | Out-Null
}
"ISOLATION OK: no-provider=1 dataRoot=$resolved"
$beforeProviders=@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match 'codex|agy|deepseek' } | ForEach-Object { $_.Id } | Sort-Object -Unique)
$beforeAll=@(Get-Process -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$p=Start-Process -FilePath $Exe -WorkingDirectory $folder -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $resolved 'gui-smoke-app-stderr.txt') -RedirectStandardOutput (Join-Path $resolved 'gui-smoke-app-stdout.txt')
try {
  for($i=0;$i -lt 60;$i++){
    Start-Sleep -Milliseconds 300
    $p.Refresh()
    if($p.HasExited){throw "Early exit $($p.ExitCode)"}
    if($p.MainWindowHandle -ne 0){break}
  }
  if(!$p.Responding -or $p.MainWindowHandle -eq 0){throw 'No responding main window'}
  $window=[Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
  function Find-Exact([string]$label){
    $condition=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$label)
    for($j=0;$j -lt 30;$j++){
      $el=$window.FindFirst([Windows.Automation.TreeScope]::Descendants,$condition)
      if($null -ne $el){return $el}
      Start-Sleep -Milliseconds 300
    }
    throw "Missing UIA element $label"
  }
  function Wait-Text([string]$needle){
    for($j=0;$j -lt 30;$j++){
      $p.Refresh()
      if($p.HasExited){throw "App exited while waiting for $needle code=$($p.ExitCode)"}
      $all=$window.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
      foreach($el in $all){ if([string]$el.Current.Name -like ('*' + $needle + '*')){return $el} }
      Start-Sleep -Milliseconds 300
    }
    throw "Missing UIA text $needle"
  }
  function Invoke-NamedButton([string]$label){
    for($j=0;$j -lt 30;$j++){
      $all=$window.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$label))
      foreach($el in $all){
        $patterns=$el.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }
        if($patterns -contains 'InvokePatternIdentifiers.Pattern'){$el.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke();return $el}
        if($patterns -contains 'TogglePatternIdentifiers.Pattern'){$el.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle();return $el}
        if($patterns -contains 'LegacyIAccessiblePatternIdentifiers.Pattern'){$el.GetCurrentPattern([Windows.Automation.LegacyIAccessiblePattern]::Pattern).DoDefaultAction();return $el}
        if($patterns -contains 'SelectionItemPatternIdentifiers.Pattern'){$el.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select();return $el}
      }
      Start-Sleep -Milliseconds 300
    }
    throw "Missing invokable UIA element $label"
  }
  function Find-ButtonExact([string]$label){
    $cond=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$label)
    for($j=0;$j -lt 30;$j++){
      $all=$window.FindAll([Windows.Automation.TreeScope]::Descendants,$cond)
      foreach($el in $all){
        $patterns=$el.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }
        if($patterns -contains 'InvokePatternIdentifiers.Pattern'){return $el}
      }
      Start-Sleep -Milliseconds 300
    }
    throw "Missing button $label"
  }
  function Assert-StableCount([string]$automationId,[string]$expected){
    # Each real start count is its own short accessible name. Do not read a combined sentence.
    for($j=0;$j -lt 30;$j++){
      $p.Refresh()
      if($p.HasExited){throw "App exited while waiting for $automationId code=$($p.ExitCode)"}
      $byId=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,$automationId)
      foreach($el in $window.FindAll([Windows.Automation.TreeScope]::Descendants,$byId)){
        $name=[string]$el.Current.Name
        if($name -eq $expected){return $el}
        throw "Stable count $automationId exposed '$name', expected '$expected'"
      }
      $byName=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$expected)
      $named=$window.FindFirst([Windows.Automation.TreeScope]::Descendants,$byName)
      if($null -ne $named){return $named}
      Start-Sleep -Milliseconds 300
    }
    throw "Missing stable count automationId=$automationId expected=$expected"
  }
  function Find-StableButton([string]$automationId,[string]$ariaLabel){
    # Stable identifiers only: the element id (UIA AutomationId when exposed) and the fixed
    # aria-label. Never match the state-dependent visible text ("连接"/"重新连接").
    for($j=0;$j -lt 30;$j++){
      $byId=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,$automationId)
      foreach($el in $window.FindAll([Windows.Automation.TreeScope]::Descendants,$byId)){
        $patterns=$el.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }
        if($patterns -contains 'InvokePatternIdentifiers.Pattern'){return $el}
      }
      $byName=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$ariaLabel)
      foreach($el in $window.FindAll([Windows.Automation.TreeScope]::Descendants,$byName)){
        $patterns=$el.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }
        if($patterns -contains 'InvokePatternIdentifiers.Pattern'){return $el}
      }
      Start-Sleep -Milliseconds 300
    }
    throw "Missing stable button automationId=$automationId aria-label=$ariaLabel"
  }
  "Window: $($p.MainWindowTitle) responding=$($p.Responding) PID=$($p.Id)"
  # Unified no-provider GUI smoke: LIBRAVION_GUI_NO_PROVIDER=1 alone suppresses
  # Codex, DSH and AGY auto-init; no real provider process should appear.
  $null=Wait-Text '无 Provider GUI 测试模式：已禁止 Codex 自动初始化'
  "Workspace: unified no-provider mode skipped Codex auto-init."

  # The MVP-1B Native Preview surface was removed with the Alpha.2 shell, so
  # its button, its headings and its per-agent connect/quota controls no longer
  # exist. The retired selectors are replaced by the stable hooks of the
  # current workspace; the provider-start counters stay the safety assertion.
  $null=Find-Exact 'Agent 快捷栏'
  $null=Find-Exact '账户与设置'
  $null=Find-Exact '收件箱'
  $null=Wait-Text '无 Provider GUI 测试模式'
  $null=Assert-StableCount 'provider-starts-codex' 'Codex 启动次数 0'
  $null=Assert-StableCount 'provider-starts-dsh' 'DSH 启动次数 0'
  $null=Assert-StableCount 'provider-starts-antigravity' 'AGY 启动次数 0'
  $null=Assert-StableCount 'provider-starts-agy-usage' 'AGY Usage 启动次数 0'
  "Provider start counts read independently: Codex 0, DSH 0, AGY 0, AGY Usage 0."
  $null=Wait-Text '未连接'
  "Workspace surface renders in the unified no-provider mode."

  $afterProviders=@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match 'codex|agy|deepseek' } | ForEach-Object { $_.Id } | Sort-Object -Unique)
  $newProviders=@($afterProviders | Where-Object { $beforeProviders -notcontains $_ })
  # A new matching process fails closed unless its parent chain reaches a process that
  # already existed before this candidate started, without passing through the candidate.
  # That keeps the zero-start assertion for Libravion and does not treat the operator's
  # already-running host helpers as a candidate launch.
  $owned=@()
  $hostSide=@()
  foreach($id in $newProviders){
    $current=[int]$id
    $attributed=$false
    for($hop=0;$hop -lt 12;$hop++){
      $info=Get-CimInstance Win32_Process -Filter "ProcessId=$current" -ErrorAction SilentlyContinue
      if(-not $info){break}
      $parent=[int]$info.ParentProcessId
      if($parent -eq $p.Id){$owned+=$id;$attributed=$true;break}
      if($beforeAll -contains $parent){$hostSide+=$id;$attributed=$true;break}
      if($parent -le 0 -or $parent -eq $current){break}
      $current=$parent
    }
    if(-not $attributed){$owned+=$id}
  }
  if($owned.Count -ne 0){throw ('Candidate started provider-like processes: ' + ($owned -join ','))}
  if($hostSide.Count -ne 0){"Ignored pre-existing host provider-like PIDs: $($hostSide -join ',')"}
  "Provider-like process delta owned by candidate: 0 (before=$($beforeProviders.Count), after=$($afterProviders.Count))."

  if(Test-Path (Join-Path $resolved 'workspace-v1\native-preview')){throw 'Preview created connection state despite disabled provider starts'}
  if(Test-Path (Join-Path $resolved 'workspace-v1\dsh-live')){throw 'Production dsh-live directory unexpectedly created'}
  if(!(Test-Path (Join-Path $resolved 'workspace-v1\workspace.sqlite3'))){throw 'Isolated workspace database missing'}
  "All UI assertions passed; asking the window to close normally."

  # PASS requires BOTH a normal window close and exit code 0, after every assertion above.
  if($p.HasExited){throw "App exited before requested close with code $($p.ExitCode)"}
  if(-not $p.CloseMainWindow()){throw 'CloseMainWindow returned false'}
  # Start-Process does not populate ExitCode unless the process handle is open.
  try { $null = $p.Handle } catch { throw 'Cannot read the app process handle; exit code is unknown' }
  if(-not $p.WaitForExit(10000)){throw 'Window did not close within 10s'}
  $p.Refresh()
  $exitCode=$p.ExitCode
  if($null -eq $exitCode){throw 'App exit code was not available after normal close'}
  if($exitCode -ne 0){throw "App exited with code $exitCode after normal close (expected 0)"}
  "Closed normally with exit code 0."
  "NO-PROVIDER GUI SMOKE PASS"
} finally {
  # Cleanup only; never print PASS from here. Do not mask the original failure.
  if($p -and !$p.HasExited){
    try { $null=$p.CloseMainWindow(); [void]$p.WaitForExit(5000) } catch { }
    if(!$p.HasExited){ try { $p.Kill() } catch { } }
  }
}