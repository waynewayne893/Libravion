import type { PreviewSnapshot } from './nativePreviewModel.ts'

// An idle poll invalidates an outstanding page even if every field comes
// back unchanged. Only a confirmed no-op for the same editor and offset
// can justify one fresh read. The host remains the sole validator of pages.
type Read = {
  editor: string
  before: number
  base?: PreviewSnapshot
  unchanged?: boolean
  wake?: () => void
}
const reads = new Set<Read>()

export function observeHistoryPoll(snapshot: PreviewSnapshot) {
  if (!reads.size || snapshot.closed) return
  for (const read of reads) {
    if (read.base) {
      // More than one intervening poll is ambiguous.
      read.unchanged = false
      read.wake?.()
    } else if (snapshot.sessions.some(s => s.historyOffset === read.before &&
        !s.locked && s.historyTag && JSON.stringify([s.agent, s.id, s.nativeSessionId]) === read.editor)) {
      read.base = snapshot
    }
  }
}

export function finishHistoryPoll(base: PreviewSnapshot, unchanged: boolean) {
  if (!reads.size) return
  for (const read of reads) {
    if (read.base !== base || read.unchanged !== undefined) continue
    read.unchanged = unchanged
    read.wake?.()
  }
}

export function watchHistoryRead(editor: string, before: number) {
  const read: Read = { editor, before }
  reads.add(read)
  function close() {
    if (!reads.delete(read)) return
    read.wake?.()
    delete read.base
    delete read.wake
  }
  return {
    close,
    async load(earlier: () => Promise<boolean>) {
      try {
        if (await earlier()) return true
        if (!read.base) return false
        // The page can finish first. A lost or superseded status must
        // still expose manual retry instead of holding the UI indefinitely.
        if (read.unchanged === undefined) {
          await new Promise<void>(resolve => {
            const timer = setTimeout(resolve, 250)
            read.wake = () => { clearTimeout(timer); resolve() }
          })
        }
        if (!reads.has(read) || !read.unchanged) return false
        return earlier()
      } finally {
        close()
      }
    },
  }
}
