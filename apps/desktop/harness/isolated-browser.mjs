// Private process pipes only. No debugging listener or user's browser profile.
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { once } from 'node:events'

export async function browser() {
  const exe = [process.env.LIBRAVION_CHECK_BROWSER, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium', '/usr/bin/chromium', '/usr/bin/google-chrome']
    .find(name => name && existsSync(name))
  if (!exe) throw new Error('Set LIBRAVION_CHECK_BROWSER to Chromium')
  const parent = realpathSync(tmpdir())
  const dir = mkdtempSync(join(parent, 'lv-native-browser-'))
  const child = spawn(exe, ['--headless=new', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-sync', '--remote-debugging-pipe',
    '--user-data-dir=' + dir, '--window-size=1280,800', 'about:blank'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  let serial = 0
  let rest = ''
  const pending = new Map()
  const events = new Map()
  function send(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const id = ++serial
      const timeout = setTimeout(() => { pending.delete(id); reject(new Error('Browser timeout ' + method)) }, 15000)
      pending.set(id, msg => {
        clearTimeout(timeout)
        if (msg.error) reject(new Error(msg.error.message))
        else resolve(msg.result)
      })
      child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0')
    })
  }
  child.stdio[4].setEncoding('utf8').on('data', chunk => {
    const parts = (rest + chunk).split('\0')
    rest = parts.pop()
    for (const raw of parts) {
      const packet = JSON.parse(raw)
      if (packet.id) {
        pending.get(packet.id)?.(packet)
        pending.delete(packet.id)
      } else events.get(packet.method)?.(packet.params)
    }
  })
  child.on('exit', () => {
    for (const notify of pending.values()) notify({ error: { message: 'Browser exited' } })
    pending.clear()
  })
  async function stop() {
    if (child.exitCode == null && child.signalCode == null) {
      const exited = once(child, 'exit')
      child.kill()
      await exited
    }
    if (existsSync(dir) && realpathSync(dir) === dir && dirname(dir) === parent)
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
  try {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const call = (method, params) => send(method, params, sessionId)
    await call('Page.enable')
    await call('Runtime.enable')
    return { call, on: (name, handler) => events.set(name, handler), stop }
  } catch (error) {
    await stop()
    throw error
  }
}
