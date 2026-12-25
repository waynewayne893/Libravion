#!/usr/bin/env node
// Independent navigation allowlist probe. Evaluates the same exact-origin
// rules as the candidate is_entry() without modifying production code.
// This is a specification probe, not a substitute for cargo tests.

const TRUSTED = [
  ['tauri', 'localhost'],
  ['https', 'tauri.localhost'],
]
const PATHS = new Set(['/', '/index.html'])

function isEntry(raw) {
  let url
  try { url = new URL(raw) } catch { return false }
  if (url.username || url.password || url.port) return false
  if (url.search || url.hash) return false
  const host = url.hostname
  const scheme = url.protocol.replace(/:$/, '')
  return TRUSTED.some(([s, h]) => s === scheme && h === host) && PATHS.has(url.pathname)
}

const allow = [
  'tauri://localhost/',
  'tauri://localhost/index.html',
  'https://tauri.localhost/',
  'https://tauri.localhost/index.html',
  'https://tauri.localhost:443/index.html',
  'TAURI://localhost/',
  'https://TAURI.LOCALHOST/',
]
const deny = [
  'http://127.0.0.1:5173/',
  'https://example.org/',
  'https://tauri.localhost.example.org/',
  'https://tauri.localhost:8443/index.html',
  'https://tauri.localhost/other.html',
  'file:///C:/example.txt',
  'data:text/html,hello',
  'tauri://localhost/other.html',
  'tauri://localhost/assets/index.js',
  'tauri://localhost.example.org/',
  'tauri://localhost:1234/',
  'tauri://user@localhost/',
  'tauri://localhost/?query',
  'tauri://localhost/#fragment',
  'http://tauri.localhost/',
  'tauri+http://localhost/',
  'https://tauri.localhost@evil.example/',
  'javascript:alert(1)',
  'about:blank',
  'tauri://LOCALHOST/',
  'https://tauri.localhost./',
]

const rows = []
let violations = 0
for (const url of allow) {
  const got = isEntry(url)
  rows.push({ url, expect: true, got })
  if (!got) violations += 1
}
for (const url of deny) {
  const got = isEntry(url)
  rows.push({ url, expect: false, got })
  if (got) violations += 1
}

// Platform-origin widening relative to baseline 0b3921cd, which allowed only
// https://tauri.localhost entry documents.
const widening = {
  macosWouldNowAllowWindowsOrigin: isEntry('https://tauri.localhost/'),
  windowsWouldNowAllowMacosOrigin: isEntry('tauri://localhost/'),
  baselineAllowedOnlyHttpsTauriLocalhost: true,
}

const report = { violations, rows, widening }
console.log(JSON.stringify(report, null, 2))
process.exit(violations === 0 ? 0 : 1)
