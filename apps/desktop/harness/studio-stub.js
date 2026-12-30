// Dev-only IPC stub for the workspace interaction harness.
//
// It answers the same commands the Rust host answers for the workspace
// surface, with synthetic terminals and synthetic files. No native client is
// started, no account is used and no real project is read.

const callbacks = new Map()
let callbackId = 0
const calls = []
const consoles = new Map()
let nextSession = 0

const seed = {
  'notes.txt': '第一行\n第二行\n',
  'readme.md': '# 标题\n',
}
const disk = new Map(Object.entries(seed))
let external = false

const encoder = new TextEncoder()
const bytes = (text) => Array.from(encoder.encode(text))

function digest(text) {
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function send(session, payload) {
  const channel = session.events
  if (channel && typeof channel.onmessage === 'function') channel.onmessage(payload)
}

window.__studio = {
  calls,
  consoles,
  sessions: () => consoles.size,
  launches: () => calls.filter((call) => call.cmd === 'launch_console').length,
  reset: () => {
    calls.length = 0
    external = false
    disk.clear()
    for (const [name, text] of Object.entries(seed)) disk.set(name, text)
  },
  // Simulates another program writing the same file.
  externalChange: () => {
    external = true
    disk.set('notes.txt', '外部程序改过的内容\n')
  },
}

window.__TAURI_INTERNALS__ = {
  transformCallback(callback) {
    callbackId += 1
    callbacks.set(callbackId, callback)
    return callbackId
  },
  unregisterCallback(id) {
    callbacks.delete(id)
  },
  convertFileSrc(path) {
    return path
  },
  async invoke(cmd, args) {
    const options = args || {}
    calls.push({ cmd, args: JSON.parse(JSON.stringify(options)) })
    if (cmd === 'cloud_request') {
      const action = options.action || {}
      const receipt = (id, status, extra) => ({
        receiptId: id,
        idempotencyKey: 'key-' + id,
        provider: 'github-actions',
        projectId: 1,
        repository: 'example/demo',
        environment: 'github-actions',
        nativeTaskId: 'run-' + id,
        workflowOrTarget: '发布',
        branch: 'main',
        commitSha: null,
        prNumber: null,
        status,
        statusDetail: '合成回执 · ' + status,
        evidenceSource: 'local_receipt_store',
        webUrl: null,
        billableAuthorized: false,
        resubmitBlocked: false,
        recoveredAfterExit: false,
        createdAtMs: 1700000000000,
        updatedAtMs: 1700000000000,
        lastQueriedAtMs: null,
        ...(extra || {}),
      })
      const receipts = [
        receipt('r-accepted', 'accepted'),
        receipt('r-running', 'running'),
        receipt('r-succeeded', 'succeeded'),
        receipt('r-unknown', 'submission_outcome_unknown', { resubmitBlocked: true }),
        receipt('r-failed', 'failed'),
        receipt('r-denied', 'permission_denied'),
      ]
      if (action.op === 'recoverSession') {
        return {
          payload: { recoveredCount: 1, blockedReceipts: [receipts[3]], receipts },
          notice: '重启后恢复了一条回执。',
          evidenceSource: 'local_receipt_store',
        }
      }
      return { payload: receipts, notice: '', evidenceSource: 'local_receipt_store' }
    }
    if (cmd === 'launch_console') {
      nextSession += 1
      const id = 'S' + nextSession
      const session = { id, events: options.events, alive: true }
      consoles.set(id, session)
      setTimeout(() => send(session, { bytes: bytes('Libravion 合成终端 · 会话 ' + id + '\r\n$ ') }), 0)
      return id
    }
    if (cmd === 'console_control') {
      const session = consoles.get(options.id)
      if (!session) throw new Error('终端已结束')
      if (options.stop) {
        session.alive = false
        setTimeout(() => send(session, { exit: 0 }), 0)
        return null
      }
      if (options.input)
        setTimeout(() => send(session, { bytes: bytes(options.input) }), 0)
      return null
    }
    if (cmd === 'document_request') {
      const path = options.path || ''
      if (typeof options.content === 'string') {
        const current = disk.get(path) || ''
        if (external || options.original !== digest(current))
          return { conflict: true, digest: digest(current), bound: 1 }
        disk.set(path, options.content)
        return { digest: digest(options.content), backup: '/tmp/backup-' + path, bound: 1 }
      }
      if (!path)
        return {
          entries: [
            { name: 'notes.txt', folder: false },
            { name: 'readme.md', folder: false },
          ],
          full: true,
          bound: 1,
        }
      const text = disk.get(path)
      if (text === undefined) throw new Error('无法打开此文件')
      return { text, digest: digest(text), bound: 1, size: text.length, modified: 0 }
    }
    return null
  },
}
