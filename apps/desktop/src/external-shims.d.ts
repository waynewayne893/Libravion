// Minimal ambient type shim for diff2html's unused transitive template engine declaration.
// Libravion only calls diff2html.parse() and renders escaped React elements.
declare namespace Hogan {
  type Template = unknown
  type Context = Record<string, unknown>
  type Partials = Record<string, unknown>
}
declare module '@profoundlogic/hogan' {
  const HoganModule: unknown
  export default HoganModule
}
