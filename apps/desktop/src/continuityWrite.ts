import type { continuityMutate } from './continuity.ts'
import type { ContinuityMutationResult } from './continuityModel.ts'

export type ContinuityWriteOutcome =
  | { ok: true; stale: false }
  | { ok: false; stale: true }
  | { ok: false; stale: false; error: string }

export type ContinuityWriteRequest = Parameters<typeof continuityMutate>[0]

export type ContextBoundContinuityWriteRuntime = {
  contextKey: () => string
  projectId: () => number | null
  write: (request: ContinuityWriteRequest, refresh: () => Promise<void>) => Promise<ContinuityMutationResult>
  refreshContinuity: (projectId: number | undefined) => Promise<void>
  setContinuityBusyFor: (
    value: string | null | ((previous: string | null) => string | null),
  ) => void
  setAmbiguousReceipt: (value: string) => void
}

// F03-R1: a write's success is only a success for the Project + selection context
// that launched it. There are two boundaries: the mutation result and the
// subsequent continuity refresh. A stale context at either boundary yields a
// non-success so the form caller cannot close or clear a newer form.
export async function runContextBoundContinuityWrite(
  runtime: ContextBoundContinuityWriteRuntime,
  request: ContinuityWriteRequest,
  onSuccess?: (id: number | null) => void,
): Promise<ContinuityWriteOutcome> {
  const guard = runtime.contextKey()
  const projectId = runtime.projectId()
  runtime.setContinuityBusyFor(guard)
  try {
    const res = await runtime.write(request, () =>
      runtime.contextKey() === guard && projectId !== null
        ? runtime.refreshContinuity(projectId)
        : Promise.resolve(),
    )
    if (runtime.contextKey() !== guard) return { ok: false, stale: true }
    if (!res.ok) {
      runtime.setAmbiguousReceipt(res.error)
      return { ok: false, stale: false, error: res.error }
    }
    runtime.setAmbiguousReceipt('')
    onSuccess?.(res.id)
    if (projectId !== null) await runtime.refreshContinuity(projectId)
    // Sequence B: context can change while the post-mutation refresh is pending.
    if (runtime.contextKey() !== guard) return { ok: false, stale: true }
    return { ok: true, stale: false }
  } finally {
    runtime.setContinuityBusyFor(prev => (prev === guard ? null : prev))
  }
}
