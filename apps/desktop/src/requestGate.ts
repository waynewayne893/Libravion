// Latest-request gate for asynchronous UI reads. A newer request (or an
// explicit selection change) invalidates every older in-flight response.
export type RequestGate = {
  begin(): number
  current(): number
  isCurrent(token: number): boolean
  invalidate(): void
}

export function createRequestGate(): RequestGate {
  let generation = 0
  return {
    begin() {
      generation += 1
      return generation
    },
    current() {
      return generation
    },
    isCurrent(token: number) {
      return token === generation
    },
    invalidate() {
      generation += 1
    },
  }
}
