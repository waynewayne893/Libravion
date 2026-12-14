// Small JSON Schema 2020-12 vocabulary. All objects are closed and all keys required.
// The type parameter is erased. Do not add a keyword without updating the interpreter.
type JsonRule = {
  type?: 'object' | 'string' | 'integer' | 'boolean' | 'array' | 'null'
  properties?: Record<string, JsonRule>
  required?: string[]
  additionalProperties?: false
  minimum?: number
  maximum?: number
  pattern?: string
  enum?: readonly (string | boolean)[]
  items?: JsonRule
  oneOf?: JsonRule[]
  $ref?: string
}
export type Rule<T> = JsonRule & { readonly __type?: T }
export type Infer<S> = S extends Rule<infer T> ? T : never
export const str = (pattern = '\\S'): Rule<string> => ({type: 'string', pattern})
export const int = (minimum = 0): Rule<number> =>
  ({type: 'integer', minimum, maximum: Number.MAX_SAFE_INTEGER})
export const flag: Rule<boolean> = {type: 'boolean'}
export const lit = <const T extends (string | boolean)[]>(...values: T): Rule<T[number]> =>
  ({enum: values})
export const list = <T>(items: Rule<T>): Rule<T[]> => ({type: 'array', items})
export const nullable = <T>(value: Rule<T>): Rule<T | null> => ({oneOf: [value, {type: 'null'}]})
export const union = <T extends Rule<unknown>[]>(...oneOf: T): Rule<Infer<T[number]>> => ({oneOf})
export const obj = <T extends Record<string, Rule<unknown>>>(properties: T):
  Rule<{[K in keyof T]: Infer<T[K]>}> =>
  ({type: 'object', properties, required: Object.keys(properties), additionalProperties: false})
export const ref = <T>(name: string, _rule: Rule<T>): Rule<T> => ({$ref: '#/$defs/' + name})

// Input to this interpreter is parsed JSON. References resolve only in our closed registry.
export function matches(rule: JsonRule, value: unknown, defs: Record<string, JsonRule>): boolean {
  if (rule.$ref) {
    const key = rule.$ref.slice('#/$defs/'.length)
    return Object.hasOwn(defs, key) && matches(defs[key]!, value, defs)
  }
  if (rule.oneOf) return rule.oneOf.filter(r => matches(r, value, defs)).length === 1
  if (rule.enum) return rule.enum.some(x => x === value)
  switch (rule.type) {
    case 'string': return typeof value === 'string' && new RegExp(rule.pattern!, 'u').test(value)
    case 'integer': return typeof value === 'number' && Number.isSafeInteger(value) &&
      value >= rule.minimum! && value <= rule.maximum!
    case 'boolean': return typeof value === 'boolean'
    case 'null': return value === null
    case 'array': return Array.isArray(value) && value.every(x => matches(rule.items!, x, defs))
    case 'object': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false
      const fields = value as Record<string, unknown>
      return Object.keys(fields).length === rule.required!.length && rule.required!.every(k =>
        Object.hasOwn(fields, k) && matches(rule.properties![k]!, fields[k], defs))
    }
    default: return false
  }
}
