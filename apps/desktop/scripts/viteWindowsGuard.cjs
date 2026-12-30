// Narrow Windows preload for this build (no node_modules file is modified).
// Vite's first Windows realpath lookup calls exec("net use"), but this host
// denies Node child-process pipes. Skipping only that optional probe keeps
// Vite on its ordinary fs.realpathSync fallback. All TS/TSX and define work is
// handled in-process by scripts/viteTsTransform.mjs.
const childProcess = require('node:child_process')

if (process.platform === 'win32' && typeof childProcess.exec === 'function' && !childProcess.exec.__libravionGuard) {
  const originalExec = childProcess.exec
  function guardedExec(command, options, callback) {
    if (typeof options === 'function') {
      callback = options
      options = undefined
    }
    if (typeof command === 'string' && /^\s*net\s+use\s*$/i.test(command)) {
      queueMicrotask(() => {
        if (typeof callback === 'function') callback(new Error('net use probe skipped by libravion build guard'), '')
      })
      return { pid: 0, kill() {}, on() { return this }, once() { return this }, unref() {} }
    }
    return originalExec.call(this, command, options, callback)
  }
  guardedExec.__libravionGuard = true
  childProcess.exec = guardedExec
}
