// Test-only stand-in for Desktop's continuity module. The exported test file
// controls these promises to reproduce the F03-R1 ordering in the actual
// Desktop component.
function state() {
  const s = globalThis.__M5I_FIX_002_DESKTOP_STUB
  if (!s) throw new Error('M5-I-FIX-002 Desktop stub not installed')
  return s
}
export async function continuityList(project) { return state().list(project) }
export async function continuityInspect(task, baseline) { return state().inspect(task, baseline) }
export async function continuityLookup(dispatch) { return state().lookup(dispatch) }
export async function continuityMutate(request, refresh) { return state().mutate(request, refresh) }
