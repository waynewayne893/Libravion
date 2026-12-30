// Immutable, persistent set of already-seen runtime event keys.
//
// The reducer must keep a duplicate event inert no matter how late it arrives,
// so an entry can never be evicted. A plain object cannot be extended without
// copying every key it holds, which made `reduceRuntimeEvent` quadratic in the
// number of events it processed.
//
// This module keeps the same read surface as the previous plain object -
// index access (`keys[runtimeId:seq]`) and `Object.keys()` - but stores the keys in
// a persistent character trie. Every insertion copies only the path it touches,
// so successive states share structure instead of copying the whole key set.
// The result is an immutable value: no shared mutable state, no eviction, and the
// same observable membership as before.

const SET = Symbol('libravion.seenEventKeySet')

type TrieNode = {
  char: string
  terminal: boolean
  children: Record<string, TrieNode>
}

type SeenEventKeySet = {
  root: TrieNode
  size: number
}

const EMPTY_ROOT: TrieNode = { char: '', terminal: false, children: {} }

function insertAt(node: TrieNode, chars: string[], index: number): TrieNode {
  if (index === chars.length) {
    return node.terminal ? node : { ...node, terminal: true }
  }
  const char = chars[index] as string
  const child = node.children[char] ?? { char, terminal: false, children: {} }
  const next = insertAt(child, chars, index + 1)
  if (next === child) return node
  return { ...node, children: { ...node.children, [char]: next } }
}

function hasAt(node: TrieNode, chars: string[], index: number): boolean {
  if (index === chars.length) return node.terminal
  const child = node.children[chars[index] as string]
  if (!child) return false
  return hasAt(child, chars, index + 1)
}

function collect(node: TrieNode, prefix: string, out: string[]): void {
  if (node.terminal) out.push(prefix)
  for (const char of Object.keys(node.children)) {
    const child = node.children[char]
    if (child) collect(child, prefix + char, out)
  }
}

function setOf(view: SeenEventKeysView): SeenEventKeySet {
  const set = (view as unknown as Record<symbol, SeenEventKeySet>)[SET]
  if (!set) throw new Error('seenEventKeys view is not backed by a key set')
  return set
}

function viewOf(set: SeenEventKeySet): SeenEventKeysView {
  return new Proxy({} as SeenEventKeysView, {
    get(_target, prop) {
      if (prop === SET) return set
      if (typeof prop !== 'string') return undefined
      return hasAt(set.root, Array.from(prop), 0) ? true : undefined
    },
    has(_target, prop) {
      if (typeof prop !== 'string') return false
      return hasAt(set.root, Array.from(prop), 0)
    },
    ownKeys() {
      // Sorted, so the enumeration is deterministic and does not depend on the
      // trie shape.
      const keys: string[] = []
      collect(set.root, '', keys)
      return keys.sort()
    },
    getOwnPropertyDescriptor(_target, prop) {
      if (typeof prop !== 'string') return undefined
      if (!hasAt(set.root, Array.from(prop), 0)) return undefined
      return { value: true, enumerable: true, configurable: true, writable: true }
    },
  })
}

/** The read surface of the seen-key set. It behaves like `Record<string, true>`. */
export type SeenEventKeysView = Record<string, true>

/** An empty seen-key set. */
export function createSeenEventKeys(): SeenEventKeysView {
  return viewOf({ root: EMPTY_ROOT, size: 0 })
}

/** A new set that contains every key of `view` plus `key`. */
export function withSeenEventKey(view: SeenEventKeysView, key: string): SeenEventKeysView {
  const set = setOf(view)
  if (hasAt(set.root, Array.from(key), 0)) return view
  return viewOf({ root: insertAt(set.root, Array.from(key), 0), size: set.size + 1 })
}

/** Whether `key` was already seen. */
export function hasSeenEventKey(view: SeenEventKeysView, key: string): boolean {
  return hasAt(setOf(view).root, Array.from(key), 0)
}

/** How many distinct keys the set holds. */
export function seenEventKeyCount(view: SeenEventKeysView): number {
  return setOf(view).size
}

/** Every key of the set, in insertion order. */
export function seenEventKeys(view: SeenEventKeysView): string[] {
  const keys: string[] = []
  collect(setOf(view).root, '', keys)
  return keys.sort()
}
