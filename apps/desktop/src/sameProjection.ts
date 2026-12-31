// Immutable JSON projections may arrive in different property orders. Compare
// every field, including future ones, without serializing a copy. A deep or
// unfamiliar shape is a cache miss. Never use this as an admission check.
export function sameProjection(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true
  if (depth > 16 || !a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (!sameProjection(a[i], b[i], depth + 1)) return false
    }
    return true
  }
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  for (const k of keys) {
    if (!Object.hasOwn(b, k) || !sameProjection(
      (a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], depth + 1,
    )) return false
  }
  return true
}
