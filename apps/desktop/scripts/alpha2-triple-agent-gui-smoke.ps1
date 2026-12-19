param([string]$Exe)
# Alpha.2 triple-Agent GUI smoke (LIBRAVION-UX-001 triple-Agent round).
#
# The candidate runs in its real mode. The script asserts the invariants that
# must hold on any machine:
#   1. all three agents live in one surface (one agent strip, one picker);
#   2. the persisted host session is restored into the one unified list;
#   3. the default surface carries no engineering identifier;
#   4. the Antigravity arm creates its own session through the same path as
#      the other agents;
#   5. the developer diagnostics report the Antigravity gate and the raw host
#      reason;
#   6. no Antigravity process survives the run;
#   7. the window closes normally with exit code 0.
#
# Uses Windows UI Automation; run in an interactive desktop with powershell.exe -Sta.
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$folder=Split-Path $Exe
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--force-renderer-accessibility'
$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $folder 'webview2-data'
# The logs stay outside the delivery directory: the smoke must not add files
# to the directory whose checksums were already published.
$logDir=Join-Path $env:TEMP 'libravion-triple-agent-smoke'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$p=Start-Process -FilePath $Exe -WorkingDirectory $folder -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $logDir 'app-stderr.txt') -RedirectStandardOutput (Join-Path $logDir 'app-stdout.txt')
try {
  for($i=0;$i -lt 80;$i++){
    Start-Sleep -Milliseconds 300
    $p.Refresh()
    if($p.HasExited){throw "Early exit $($p.ExitCode)"}
    if($p.MainWindowHandle -ne 0){break}
  }
  if(!$p.Responding -or $p.MainWindowHandle -eq 0){throw 'No responding main window'}
  $window=[Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
  function All-Elements(){
    return $window.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
  }
  function Wait-Text([string]$needle,[int]$tries=120){
    for($j=0;$j -lt $tries;$j++){
      $p.Refresh()
      if($p.HasExited){throw "App exited while waiting for $needle code=$($p.ExitCode)"}
      foreach($el in (All-Elements)){ if([string]$el.Current.Name -like ('*' + $needle + '*')){return $el} }
      Start-Sleep -Milliseconds 500
    }
    throw "Missing UIA text $needle"
  }
  function Find-ById([string]$id){
    $cond=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,$id)
    return $window.FindFirst([Windows.Automation.TreeScope]::Descendants,$cond)
  }
  function Invoke-Element($el){
    $patterns=$el.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }
    if($patterns -contains 'InvokePatternIdentifiers.Pattern'){$el.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke();return}
    # A control that opens a popup (the Agent picker) is exposed as expandable.
    if($patterns -contains 'ExpandCollapsePatternIdentifiers.Pattern'){
      $expand=$el.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern)
      if($expand.Current.ExpandCollapseState -ne [Windows.Automation.ExpandCollapseState]::Expanded){$expand.Expand()}
      return
    }
    if($patterns -contains 'TogglePatternIdentifiers.Pattern'){$el.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle();return}
    if($patterns -contains 'SelectionItemPatternIdentifiers.Pattern'){$el.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select();return}
    if($patterns -contains 'LegacyIAccessiblePatternIdentifiers.Pattern'){$el.GetCurrentPattern([Windows.Automation.LegacyIAccessiblePattern]::Pattern).DoDefaultAction();return}
    throw 'Element exposes no invokable pattern'
  }
  function Invoke-ByName([string]$name,[string]$exact=''){
    $cond=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$name)
    for($j=0;$j -lt 60;$j++){
      foreach($el in $window.FindAll([Windows.Automation.TreeScope]::Descendants,$cond)){
        if($exact -and [string]$el.Current.Name -ne $exact){continue}
        $patterns=$el.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }
        if($patterns -contains 'InvokePatternIdentifiers.Pattern' -or $patterns -contains 'ExpandCollapsePatternIdentifiers.Pattern'){
          Invoke-Element $el
          return $el
        }
      }
      Start-Sleep -Milliseconds 500
    }
    throw "Missing invokable element $name"
  }
  function Find-Option([string]$prefix){
    # The option is looked up inside the picker list box. A name match over the
    # whole tree would also hit a session row of the same agent.
    $cond=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'选择 Agent')
    $list=$window.FindFirst([Windows.Automation.TreeScope]::Descendants,$cond)
    if($null -eq $list){ return $null }
    foreach($el in $list.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)){
      $n=[string]$el.Current.Name
      if($n -like ($prefix + '*')){ return $el }
    }
    return $null
  }
  function Visible-Text(){
    $parts=@()
    foreach($el in (All-Elements)){
      $name=[string]$el.Current.Name
      if($name){ $parts += $name }
    }
    return ($parts -join ' ')
  }

  "Window: $($p.MainWindowTitle) responding=$($p.Responding) PID=$($p.Id)"

  # 1. One surface carries all three agents.
  $null=Wait-Text 'Codex 状态'
  $null=Wait-Text 'DeepSeek Harness 状态'
  $null=Wait-Text 'Antigravity 状态'
  "Agent strip exposes Codex, DeepSeek Harness and Antigravity in one surface."

  # 2. The host session history is restored into the one unified list.
  $null=Wait-Text 'DeepSeek Harness 会话 1'
  "Unified list restored the persisted host session."

  # 3. The unified Agent selection offers Antigravity.
  $picker=Find-ById 'home-agent'
  if($null -eq $picker){throw 'Agent picker trigger not found'}
  Invoke-Element $picker
  $null=Wait-Text 'Antigravity'
  "Agent picker lists Antigravity in the unified selection."

  # 4. The default surface carries no engineering identifier.
  $text=Visible-Text
  $forbidden=@('ACP','PID','Runtime ID','Medium IL','strictMediumVerified','policy=null','LIBRAVION_AGY_ISOLATION_PROVEN','fixture','SQLite','UNKNOWN','Pool')
  foreach($token in $forbidden){
    if($text.Contains($token)){throw "Default surface exposed the engineering identifier $token"}
  }
  "Default surface carries no engineering identifier."

  # 5. The Antigravity arm creates its own session through the unified path.
  $option=Find-Option 'Antigravity'
  if($null -eq $option){throw 'Antigravity is not offered by the unified Agent picker'}
  Invoke-Element $option
  Start-Sleep -Seconds 2
  $field=$null
  $cond=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'消息')
  foreach($el in $window.FindAll([Windows.Automation.TreeScope]::Descendants,$cond)){
    $patterns=$el.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }
    if($patterns -contains 'ValuePatternIdentifiers.Pattern'){ $field=$el; break }
  }
  if($null -eq $field){throw 'The composer input was not found'}
  $field.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('只回复 OK')
  Start-Sleep -Seconds 1
  $sent=$false
  $cond2=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'发送')
  foreach($el in $window.FindAll([Windows.Automation.TreeScope]::Descendants,$cond2)){
    $patterns=$el.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }
    if($patterns -contains 'InvokePatternIdentifiers.Pattern'){ Invoke-Element $el; $sent=$true; break }
  }
  if(-not $sent){throw 'The send control was not found'}
  $null=Wait-Text 'Antigravity 会话 1' 160
  "The Antigravity arm created its own session through the unified path."

  # 6. The developer diagnostics report the Antigravity gate and the host reason.
  $null=Invoke-ByName '设置、安全与开发者诊断'
  $null=Invoke-ByName '诊断（开发者）'
  $null=Wait-Text 'AGY 隔离标志'
  $null=Wait-Text 'AGY 宿主最近一次错误'
  "Developer diagnostics report the Antigravity gate and the raw host reason."
  $diag=Visible-Text
  $i=$diag.IndexOf('AGY 隔离标志')
  if($i -ge 0){ Write-Output ("  DIAG " + $diag.Substring($i, [Math]::Min(260, $diag.Length-$i))) }

  # 7. The host ledger holds the Antigravity session.
  $book=Join-Path $folder 'workspace-v1\native-preview\preview.json'
  if(Test-Path $book){
    $json=Get-Content $book -Raw -Encoding UTF8 | ConvertFrom-Json
    $agySessions=@($json.sessions | Where-Object { $_.agent -eq 'antigravity' })
    if($agySessions.Count -eq 0){throw 'The Antigravity session was not written to the ledger'}
    $dshSessions=@($json.sessions | Where-Object { $_.agent -eq 'dsh' })
    "Ledger holds $($dshSessions.Count) DeepSeek Harness session(s) and $($agySessions.Count) Antigravity session(s)."
  }

  "All UI assertions passed; asking the window to close normally."
  if($p.HasExited){throw "App exited before requested close with code $($p.ExitCode)"}
  try { $null = $p.Handle } catch { throw 'Cannot read the app process handle; exit code is unknown' }
  # The host refuses to close while a connection is still being established, so
  # the close request is repeated until the connections have settled.
  $closed=$false
  for($i=0;$i -lt 60;$i++){
    $null = $p.CloseMainWindow()
    if($p.WaitForExit(2000)){ $closed=$true; break }
  }
  if(-not $closed){throw 'Window did not close within the close budget'}
  $p.Refresh()
  $exitCode=$p.ExitCode
  if($null -eq $exitCode){throw 'App exit code was not available after normal close'}
  if($exitCode -ne 0){throw "App exited with code $exitCode after normal close (expected 0)"}
  "Closed normally with exit code 0."

  # 8. No Antigravity process survives the candidate.
  $agy=@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^agy' })
  if($agy.Count -ne 0){throw "An Antigravity process survived the candidate: $($agy.Id -join ',')"}
  "No Antigravity process survived the run."

  "TRIPLE-AGENT GUI SMOKE PASS"
} finally {
  # Cleanup only; never print PASS from here. Do not mask the original failure.
  if($p -and !$p.HasExited){
    try { $null=$p.CloseMainWindow(); [void]$p.WaitForExit(5000) } catch { }
    if(!$p.HasExited){ try { $p.Kill() } catch { } }
  }
}
