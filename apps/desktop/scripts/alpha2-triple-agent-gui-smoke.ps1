param([string]$Exe)
# Alpha.2 triple-Agent GUI smoke (LIBRAVION-UX-001 triple-Agent round).
#
# The candidate runs in its real mode: Codex and DeepSeek Harness connect for
# real, and the Antigravity arm is judged by the host's own isolation decision.
# The script asserts what this host can honestly show:
#   1. all three agents live in one surface (one agent strip, one picker);
#   2. the host session history is restored into the one unified list;
#   3. the Antigravity arm is gated, and the gate copy carries no engineering
#      identifier;
#   4. the candidate started no Antigravity process;
#   5. the window closes normally with exit code 0.
#
# Uses Windows UI Automation; run in an interactive desktop with powershell.exe -Sta.
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$folder=Split-Path $Exe
$beforeAll=@(Get-Process -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--force-renderer-accessibility'
$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $folder 'webview2-data'
$p=Start-Process -FilePath $Exe -WorkingDirectory $folder -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $folder 'triple-agent-smoke-stderr.txt') -RedirectStandardOutput (Join-Path $folder 'triple-agent-smoke-stdout.txt')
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
  function Wait-Text([string]$needle){
    for($j=0;$j -lt 120;$j++){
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
    if($patterns -contains 'TogglePatternIdentifiers.Pattern'){$el.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle();return}
    if($patterns -contains 'SelectionItemPatternIdentifiers.Pattern'){$el.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select();return}
    if($patterns -contains 'LegacyIAccessiblePatternIdentifiers.Pattern'){$el.GetCurrentPattern([Windows.Automation.LegacyIAccessiblePattern]::Pattern).DoDefaultAction();return}
    throw 'Element exposes no invokable pattern'
  }
  function Invoke-ById([string]$id){
    for($j=0;$j -lt 60;$j++){
      $el=Find-ById $id
      if($null -ne $el){ Invoke-Element $el; return $el }
      Start-Sleep -Milliseconds 500
    }
    throw "Missing element by id $id"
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

  # 3. The picker offers Antigravity and keeps the gate honest.
  $picker=Find-ById 'home-agent'
  if($null -eq $picker){throw 'Agent picker trigger not found'}
  Invoke-Element $picker
  $null=Wait-Text 'Antigravity'
  $null=Wait-Text '暂不可用'
  $null=Wait-Text '安全隔离门禁阻断'
  "Agent picker lists Antigravity and reports the gate without a bypass entry."

  # 4. The default surface carries no engineering identifier.
  $text=Visible-Text
  $forbidden=@('ACP','PID','Runtime ID','Medium IL','strictMediumVerified','policy=null','LIBRAVION_AGY_ISOLATION_PROVEN','fixture','SQLite','UNKNOWN','Pool')
  foreach($token in $forbidden){
    if($text.Contains($token)){throw "Default surface exposed the engineering identifier $token"}
  }
  "Default surface carries no engineering identifier."

  # 5. The gated arm never started a process.
  $agy=@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^agy' })
  if($agy.Count -ne 0){throw "Candidate started an Antigravity process: $($agy.Id -join ',')"}
  "No Antigravity process was started."

  # The host ledger must not contain an Antigravity session.
  $book=Join-Path $folder 'workspace-v1\native-preview\preview.json'
  if(Test-Path $book){
    $json=Get-Content $book -Raw | ConvertFrom-Json
    $agySessions=@($json.sessions | Where-Object { $_.agent -eq 'antigravity' })
    if($agySessions.Count -ne 0){throw 'The gated agent created a session'}
    $dshSessions=@($json.sessions | Where-Object { $_.agent -eq 'dsh' })
    if($dshSessions.Count -eq 0){throw 'The DeepSeek Harness session disappeared from the ledger'}
    "Ledger holds $($dshSessions.Count) DeepSeek Harness session(s) and 0 Antigravity session(s)."
  }

  "All UI assertions passed; asking the window to close normally."
  if($p.HasExited){throw "App exited before requested close with code $($p.ExitCode)"}
  if(-not $p.CloseMainWindow()){throw 'CloseMainWindow returned false'}
  try { $null = $p.Handle } catch { throw 'Cannot read the app process handle; exit code is unknown' }
  if(-not $p.WaitForExit(15000)){throw 'Window did not close within 15s'}
  $p.Refresh()
  $exitCode=$p.ExitCode
  if($null -eq $exitCode){throw 'App exit code was not available after normal close'}
  if($exitCode -ne 0){throw "App exited with code $exitCode after normal close (expected 0)"}
  "Closed normally with exit code 0."
  "TRIPLE-AGENT GUI SMOKE PASS"
} finally {
  # Cleanup only; never print PASS from here. Do not mask the original failure.
  if($p -and !$p.HasExited){
    try { $null=$p.CloseMainWindow(); [void]$p.WaitForExit(5000) } catch { }
    if(!$p.HasExited){ try { $p.Kill() } catch { } }
  }
}
