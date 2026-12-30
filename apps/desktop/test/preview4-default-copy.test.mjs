import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const source = name => readFileSync(fileURLToPath(new URL(`../src/${name}`, import.meta.url)), 'utf8')

test('default workspace copy describes user capabilities without admission jargon', () => {
  assert.match(source('HomeComposer.tsx'), /仅显示当前可用的模型和功能/)
  for (const file of ['HomeComposer.tsx', 'UnifiedSessionView.tsx', 'Alpha2App.tsx']) {
    assert.doesNotMatch(source(file), /工程写入与自动派工尚未正式准入|工程写入未准入|云端接力尚未正式准入/)
  }
})

test('the default privacy tab is plain language and the engineering matrix lives in diagnostics', () => {
  const settings = source('SettingsView.tsx')
  const securityStart = settings.indexOf("tab === 'security' &&")
  const diagnosticsStart = settings.indexOf("tab === 'diagnostics' &&")
  assert.ok(securityStart >= 0 && diagnosticsStart > securityStart)
  const security = settings.slice(securityStart, diagnosticsStart)
  const diagnostics = settings.slice(diagnosticsStart)
  assert.doesNotMatch(security, /准入|Auto-Dispatch|Cloud Relay|Provider|隔离矩阵|strictMediumVerified/)
  assert.match(security, /隐私与使用范围/)
  assert.match(security, /当前版本只在本机进行文本对话/)
  assert.match(diagnostics, /Auto-Dispatch/)
  assert.match(diagnostics, /Cloud Relay/)
  assert.match(diagnostics, /能力准入与隔离矩阵/)
})

test('the default update panel is the simple mode; advanced data stays in diagnostics', () => {
  const connected = source('SoftwareUpdateConnected.tsx')
  assert.match(connected, /SoftwareUpdatePanel api=\{updateApi\} mode="simple"/)
  assert.match(connected, /export function SoftwareUpdateDiagnosticsConnected/)
  assert.match(connected, /mode="diagnostics"/)
  const desktop = source('Desktop.tsx')
  assert.match(desktop, /SoftwareUpdateDiagnosticsConnected/)
  assert.match(desktop, /AgentAccountDiagnostics/)
})

test('the default account center keeps vendor documents out of the card markup', () => {
  const center = source('AgentAccountCenter.tsx')
  const diagnosticsStart = center.indexOf('export function AgentAccountDiagnostics')
  assert.ok(diagnosticsStart > 0)
  const defaultSurface = center.slice(0, diagnosticsStart)
  assert.doesNotMatch(defaultSurface, /row\.vendor/)
  assert.doesNotMatch(defaultSurface, /row\.loginNote/)
  assert.doesNotMatch(defaultSurface, /row\.billing\.detail/)
  assert.match(center.slice(diagnosticsStart), /row\.vendor/)
  assert.match(center.slice(diagnosticsStart), /row\.loginNote/)
})

test('dialog and agent menu carry viewport-safe sizing and scrolling contracts', () => {
  const styles = source('styles.css')
  assert.match(styles, /dialog \{ width:min\(620px,calc\(100vw - 32px\)\); max-width:calc\(100vw - 32px\); max-height:calc\(100dvh - 32px\)/)
  assert.match(styles, /dialog\[open\] \{ display:flex; flex-direction:column; \}/)
  assert.match(styles, /\.modal-body \{[^}]*min-width:0[^}]*overflow:auto/)
  assert.match(source('parts.tsx'), /previous\?\.focus\(\)/)
  const alpha = source('alpha2.css')
  assert.match(alpha, /\.agent-picker-pop \{[\s\S]*?max-width: calc\(100vw - 24px\);[\s\S]*?overflow-y: auto;/)
  assert.match(source('floatingLayer.tsx'), /createPortal\(content, document\.body\)/)
  assert.match(source('floatingLayer.tsx'), /maxHeight/)
})
