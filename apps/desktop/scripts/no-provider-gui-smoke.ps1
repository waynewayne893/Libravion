param([string]$Exe)
# MVP-1B unified no-provider GUI smoke (README: apps/desktop/src-tauri/NATIVE_PREVIEW.md).
# Sets only LIBRAVION_GUI_NO_PROVIDER=1 in this PowerShell process; expects a freshly built candidate.
# Uses Windows UIAutomation; run in an interactive desktop with powershell.exe -Sta.
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$folder=Split-Path $Exe
$env:LIBRAVION_GUI_NO_PROVIDER='1'
$beforeProviders=@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match 'codex|agy|deepseek' } | ForEach-Object { $_.Id } | Sort-Object -Unique)
$beforeAll=@(Get-Process -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--force-renderer-accessibility --disable-background-networking'
$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $folder 'webview2-data'
$p=Start-Process -FilePath $Exe -WorkingDirectory $folder -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $folder 'gui-smoke-app-stderr.txt') -RedirectStandardOutput (Join-Path $folder 'gui-smoke-app-stdout.txt')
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

  $null=Invoke-NamedButton 'Native Preview'
  $null=Find-Exact 'Native Preview · 三 Agent 通用工作台'
  $null=Find-Exact 'PERSISTENT PREVIEW'
  $null=Wait-Text '持久连接：自动初始化'
  $null=Wait-Text 'auto send: OFF'
  $null=Wait-Text '无 Provider GUI 测试模式：已禁用 Codex / DSH / AGY 自动初始化'
  $null=Assert-StableCount 'provider-starts-codex' 'Codex 启动次数 0'
  $null=Assert-StableCount 'provider-starts-dsh' 'DSH 启动次数 0'
  $null=Assert-StableCount 'provider-starts-antigravity' 'AGY 启动次数 0'
  $null=Assert-StableCount 'provider-starts-agy-usage' 'AGY Usage 启动次数 0'
  "Provider start counts read independently: Codex 0, DSH 0, AGY 0, AGY Usage 0."
  $null=Find-Exact 'Codex · 现有 Native'
  $null=Find-Exact 'DeepSeek Harness · ACP Preview'
  $null=Find-Exact 'Antigravity · ACP Preview'

  $null=Invoke-NamedButton 'DeepSeek Harness · ACP Preview'
  $null=Wait-Text '无 Provider GUI 测试模式：已禁用自动初始化'
  $null=Wait-Text '未连接'
  $null=Wait-Text '尚无会话'
  $null=Wait-Text '本宿启动次数 0'
  $dshConnect=Find-StableButton 'preview-connect-dsh' '连接 DeepSeek Harness'
  if($dshConnect.Current.IsEnabled){throw 'DSH connect must be disabled in unified no-provider mode'}
  "DSH tab: no-provider diagnosis shown, startAttempts 0, stable connect control disabled, no session."

  $null=Invoke-NamedButton 'Antigravity · ACP Preview'
  $null=Wait-Text 'AGY 已独立阻断'
  $null=Wait-Text 'AGY 官方隔离尚未实机证明'
  $null=Wait-Text '未连接'
  $null=Wait-Text '本宿启动次数 0'
  $agyConnect=Find-StableButton 'preview-connect-antigravity' '连接 Antigravity'
  if($agyConnect.Current.IsEnabled){throw 'AGY connect must be disabled (isolation unproven / no-provider mode)'}
  $null=Wait-Text '已禁用只读额度查询'
  $null=Wait-Text '启动 AGY usage CLI 前拒绝'
  $agyQuota=Find-StableButton 'preview-quota-antigravity' '读取 Antigravity 只读额度'
  if($agyQuota.Current.IsEnabled){throw 'AGY read-only quota must be disabled in no-provider mode'}
  "Antigravity tab: independently blocked, startAttempts 0, connect and quota disabled."

  $null=Invoke-NamedButton 'Codex · 现有 Native'
  $null=Find-Exact 'Codex Native · 现有连接（未改造）'
  $null=Wait-Text 'ordinaryUsageAllowed'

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

  if(Test-Path (Join-Path $folder 'workspace-v1\native-preview')){throw 'Preview created connection state despite disabled provider starts'}
  if(Test-Path (Join-Path $folder 'workspace-v1\dsh-live')){throw 'Production dsh-live directory unexpectedly created'}
  if(!(Test-Path (Join-Path $folder 'workspace-v1\workspace.sqlite3'))){throw 'Isolated workspace database missing'}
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