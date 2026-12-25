#!/usr/bin/env node
// Static audit for the Windows QA scripts.
//
// The two GUI smokes drive a real desktop application through Windows UI
// Automation. They cannot be executed without a Windows host and a built
// candidate, so this audit checks the properties that make them safe to run
// instead of claiming a native Windows pass.
//
// It verifies, without a Windows host:
//   1. every retired UI selector is gone from the scripts;
//   2. the isolation preflight runs BEFORE the candidate is launched;
//   3. the no-provider switch and a private data root are always set;
//   4. the WebView2 profile and the app logs stay inside the isolated root;
//   5. the real-provider path is opt-in, needs an explicit data root and
//      gates every real-provider assertion.
//
// Usage: node apps/desktop/scripts/windows-qa-scripts-audit.mjs

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

// UI literals of the retired MVP-1B Native Preview surface and of the
// per-agent preview controls that the Alpha.2 shell removed.
const RETIRED = [
  'Native Preview · 三 Agent 通用工作台',
  'PERSISTENT PREVIEW',
  '持久连接：自动初始化',
  'auto send: OFF',
  '无 Provider GUI 测试模式：已禁用 Codex / DSH / AGY 自动初始化',
  '无 Provider GUI 测试模式：已禁用自动初始化',
  'Codex · 现有 Native',
  'Codex Native · 现有连接（未改造）',
  'DeepSeek Harness · ACP Preview',
  'Antigravity · ACP Preview',
  '尚无会话',
  '本宿启动次数 0',
  'AGY 已独立阻断',
  'AGY 官方隔离尚未实机证明',
  '已禁用只读额度查询',
  '启动 AGY usage CLI 前拒绝',
]

const failures = []
const checks = []

function check(name, ok, detail) {
  checks.push({ name, ok, detail: detail || '' })
  if (!ok) failures.push(name + (detail ? ': ' + detail : ''))
}

function auditNoProvider() {
  const file = path.join(here, 'no-provider-gui-smoke.ps1')
  const text = readFileSync(file, 'utf8')
  const launch = text.indexOf('Start-Process')
  const preflight = text.indexOf('Fail-Closed')
  check('no-provider: the isolation preflight runs before the launch',
    launch > 0 && preflight > 0 && preflight < launch,
    'launch=' + launch + ' preflight=' + preflight)
  check('no-provider: the no-provider switch is set',
    text.includes(`$env:LIBRAVION_GUI_NO_PROVIDER='1'`),
    'the switch must be set by the script')
  check('no-provider: a private data root is set',
    text.includes('$env:LIBRAVION_DATA_ROOT='),
    'LIBRAVION_DATA_ROOT must be set')
  check('no-provider: the data root may not be the real user data root',
    text.includes('com.libravion.desktop') && text.includes('LOCALAPPDATA'),
    'the default per-user root must be rejected')
  check('no-provider: the WebView2 profile stays inside the isolated root',
    text.includes(`Join-Path $resolved 'webview2-data'`),
    'the profile must not live in the candidate directory')
  check('no-provider: the app logs stay inside the isolated root',
    !text.includes(`Join-Path $folder 'gui-smoke-app-stderr.txt'`) &&
      !text.includes(`Join-Path $folder 'gui-smoke-app-stdout.txt'`),
    'the smoke must not add files to the candidate directory')
  check('no-provider: the workspace assertions use the isolated root',
    text.includes(`Join-Path $resolved 'workspace-v1`),
    'the assertions must read the isolated workspace')
  check('no-provider: the provider-start counters are still asserted',
    text.includes('provider-starts-codex') && text.includes('provider-starts-agy-usage'),
    'the zero-start assertion must survive')
  return { file, text }
}

function auditAlpha2() {
  const file = path.join(here, 'alpha2-triple-agent-gui-smoke.ps1')
  const text = readFileSync(file, 'utf8')
  const launch = text.indexOf('Start-Process')
  const preflight = text.indexOf('Fail-Closed')
  check('alpha2: the isolation preflight runs before the launch',
    launch > 0 && preflight > 0 && preflight < launch,
    'launch=' + launch + ' preflight=' + preflight)
  check('alpha2: the safe path is the default',
    text.includes("[switch]$AllowRealProviderMode") &&
      text.includes(`if($AllowRealProviderMode){ 'Real' } else { 'Synthetic' }`),
    'the default mode must be the synthetic no-provider path')
  check('alpha2: the real path needs an explicit data root',
    text.includes('the real-provider path needs an explicit -DataRoot'),
    'the real path must not fall back to the operator data root')
  check('alpha2: the real path removes the no-provider switch',
    text.includes('Remove-Item Env:LIBRAVION_GUI_NO_PROVIDER'),
    'the real path must not keep the no-provider switch')
  check('alpha2: the real-provider assertions are gated',
    text.includes("if($mode -eq 'Real'){"),
    'the real-only assertions must be gated')
  check('alpha2: the synthetic path asserts zero provider processes',
    text.includes('No provider process was started in the no-provider path.'),
    'the safe path must prove that no provider was started')
  check('alpha2: a private data root is set',
    text.includes('$env:LIBRAVION_DATA_ROOT='),
    'LIBRAVION_DATA_ROOT must be set')
  return { file, text }
}

const scripts = [auditNoProvider(), auditAlpha2()]

for (const { file, text } of scripts) {
  for (const literal of RETIRED) {
    check(path.basename(file) + ': the retired selector is gone',
      !text.includes(literal),
      literal)
  }
}

const report = {
  schema_version: 1,
  task: 'WIN-SCR-001',
  audited: scripts.map(script => path.basename(script.file)),
  note: 'Static audit only. No native Windows run was executed, so no Windows PASS is claimed.',
  checks: checks,
  failures: failures,
}
console.log(JSON.stringify(report, null, 2))
process.exit(failures.length === 0 ? 0 : 1)
