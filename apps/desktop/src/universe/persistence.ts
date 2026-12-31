// The local layout store.
//
// The collaboration layout is kept next to the app under a version number.
// The first phase stores the layout only: no database migration is touched
// and no run state is ever written here, because a run state is always
// projected from the host. A damaged or unknown record is reported and
// repaired by the recovery of the module instead of being guessed.

import { UNIVERSE_VERSION, emptyDocument, type UniverseDocument } from './model.ts'
import { recoverDocument, type ValidationIssue } from './validation.ts'

export const UNIVERSE_STORAGE_KEY = 'libravion.universe.layout'

// The format is the shape of the stored record, not the shape of a space.
// It only changes when the record itself changes, so a later format can be
// migrated without touching the version of the document inside it.
export const UNIVERSE_FORMAT = 1

// The subset of the Web Storage API the module needs. A test can provide
// its own, and a locked profile can refuse to provide one at all.
export type UniverseStorage = {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

export type UniverseLoadStatus = 'empty' | 'loaded' | 'recovered' | 'refused'

export type UniverseLoadResult = {
  document: UniverseDocument
  status: UniverseLoadStatus
  issues: ValidationIssue[]
}

export type UniverseSaveResult = {
  ok: boolean
  error: string | null
}

type StoredRecord = {
  format: number
  version: number
  savedAt: number
  document: unknown
}

function describe(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return String(error)
}

// The local storage of the host, if it can be reached at all. A locked
// profile throws on access, and the surface stays usable without storage.
export function browserStorage(): UniverseStorage | null {
  try {
    const candidate = (globalThis as { localStorage?: UniverseStorage }).localStorage
    if (!candidate) return null
    // Reading is the cheapest proof that the profile allows it.
    candidate.getItem(UNIVERSE_STORAGE_KEY)
    return candidate
  } catch {
    return null
  }
}

export function loadUniverse(storage: UniverseStorage | null | undefined): UniverseLoadResult {
  if (!storage) return { document: emptyDocument(), status: 'empty', issues: [] }

  let raw: string | null = null
  try {
    raw = storage.getItem(UNIVERSE_STORAGE_KEY)
  } catch (error) {
    return {
      document: emptyDocument(),
      status: 'empty',
      issues: [{ path: 'universe', message: '无法读取本地存储：' + describe(error) }],
    }
  }
  if (raw === null || raw === '') return { document: emptyDocument(), status: 'empty', issues: [] }

  let parsed: unknown = null
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {
      document: emptyDocument(),
      status: 'refused',
      issues: [{ path: 'universe', message: '本地存储内容无法解析，已忽略' }],
    }
  }
  if (!parsed || typeof parsed !== 'object') {
    return {
      document: emptyDocument(),
      status: 'refused',
      issues: [{ path: 'universe', message: '本地存储内容不是对象，已忽略' }],
    }
  }

  const record = parsed as Partial<StoredRecord>
  // A record without a format is an older plain document: it is read as one.
  const format = typeof record.format === 'number' ? record.format : 0
  if (format > UNIVERSE_FORMAT) {
    return {
      document: emptyDocument(),
      status: 'refused',
      issues: [
        {
          path: 'universe.format',
          message: '本地存储格式 ' + format + ' 高于当前支持的 ' + UNIVERSE_FORMAT + '，未加载',
        },
      ],
    }
  }
  const source = record.document !== undefined ? record.document : parsed
  const version =
    source && typeof source === 'object' && typeof (source as { version?: unknown }).version === 'number'
      ? ((source as { version: number }).version)
      : 0
  if (version > UNIVERSE_VERSION) {
    return {
      document: emptyDocument(),
      status: 'refused',
      issues: [
        {
          path: 'universe.version',
          message: '存储版本 ' + version + ' 高于当前支持的 ' + UNIVERSE_VERSION + '，未加载',
        },
      ],
    }
  }

  const recovered = recoverDocument(source)
  return {
    document: recovered.document,
    status: recovered.issues.length > 0 ? 'recovered' : 'loaded',
    issues: recovered.issues,
  }
}

export function saveUniverse(
  storage: UniverseStorage | null | undefined,
  document: UniverseDocument,
): UniverseSaveResult {
  if (!storage) return { ok: false, error: '没有可用的本地存储' }
  const record: StoredRecord = {
    format: UNIVERSE_FORMAT,
    version: document.version,
    savedAt: Date.now(),
    document,
  }
  try {
    storage.setItem(UNIVERSE_STORAGE_KEY, JSON.stringify(record))
    return { ok: true, error: null }
  } catch (error) {
    return { ok: false, error: '本地保存失败：' + describe(error) }
  }
}

export function clearUniverse(storage: UniverseStorage | null | undefined): void {
  if (!storage) return
  try {
    storage.removeItem(UNIVERSE_STORAGE_KEY)
  } catch {
    // A storage that refuses to be written stays as it is.
  }
}
