// Validates the attempt 2 verification programs against the synthetic peer.
// It performs the zero-prompt sequence only: initialize, session/new,
// session/list and session/close. No session/prompt is ever sent.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, createWriteStream } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = here.split(/ops[\\/]m5-c-live-b1[\\/]attempt2/)[0]
const peer = join(repo, 'apps', 'desktop', 'src-tauri', 'tests', 'dsh-live-peer.mjs')
const run = process.argv[2]
const workspace = join(run, 'workspace')
const home = join(run, 'dsh-home')
const out = join(run, 'evidence')
mkdirSync(workspace, { recursive: true })
mkdirSync(home, { recursive: true })
mkdirSync(out, { recursive: true })

const child = spawn(process.execPath, [peer], { cwd: workspace, env: { ...process.env, DSH_HOME: home } })
const log = createWriteStream(join(out, 'acp-frames-1.jsonl'), { flags: 'w' })
let buffer = ''
let next = 1
const send = (method, params) => {
  const id = next++
  log.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
}
const answers = []
child.stdout.on('data', chunk => {
  buffer += chunk
  let index
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index)
    buffer = buffer.slice(index + 1)
    if (!line.trim()) continue
    log.write(line + '\n')
    answers.push(JSON.parse(line))
  }
})
child.stderr.on('data', chunk => log.write(JSON.stringify({ stderr: String(chunk) }) + '\n'))

send('initialize', { protocolVersion: 1 })
setTimeout(() => send('session/new', { cwd: workspace }), 120)
setTimeout(() => send('session/list', { cwd: workspace }), 240)
setTimeout(() => send('session/close', { sessionId: 'one' }), 360)
setTimeout(() => {
  log.end()
  child.kill()
  writeFileSync(join(out, 'synthetic-summary.json'), JSON.stringify({ frames: answers.length, prompts: 0 }, null, 2))
  process.exit(0)
}, 600)
