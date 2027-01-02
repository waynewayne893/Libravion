// The alignment between the Universe views and the host projection.
//
// The views read the host through wide casts: when the host renames a
// field, nothing breaks — the interface quietly turns into "the host did
// not report it", and only a screenshot shows the loss. These checks read
// the committed host types and fail loudly when a name the view depends on
// has moved, so the fix lands in the view instead of in a silent diff.
//
// The host owns these files. This test only reads them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src')

// The text of a host file. The probes replace this one function.
function source(relative) {
  return readFileSync(path.join(src, relative), 'utf8')
}

// The source of a host file without its comments. A comment may carry a
// brace or a quoted name, and the guard reads the shape of a declaration,
// not the prose around it: the line structure is kept, so a declaration
// that runs over several lines still reads as one.
function stripComments(text) {
  let out = ''
  let index = 0
  while (index < text.length) {
    const char = text[index]
    const next = text[index + 1]
    if (char === "'" || char === '"' || char === '`') {
      // A string keeps its text: a comment marker inside it is not a
      // comment.
      const quote = char
      out += char
      index += 1
      while (index < text.length) {
        const inner = text[index]
        out += inner
        index += 1
        if (inner === '\\') {
          if (index < text.length) {
            out += text[index]
            index += 1
          }
          continue
        }
        if (inner === quote) break
      }
      continue
    }
    if (char === '/' && next === '/') {
      while (index < text.length && text[index] !== '\n') index += 1
      continue
    }
    if (char === '/' && next === '*') {
      const close = text.indexOf('*/', index + 2)
      const body = text.slice(index, close < 0 ? text.length : close + 2)
      index = close < 0 ? text.length : close + 2
      out += body.replace(/[^\n]/g, ' ')
      continue
    }
    out += char
    index += 1
  }
  return out
}

function read(relative) {
  try {
    return stripComments(source(relative))
  } catch {
    assert.fail('the host file ' + relative + ' is gone: the view contract has to follow it')
  }
}

// The delivery documents live above src, not inside it.
const delivery = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

function readDelivery(relative) {
  return readFileSync(path.join(delivery, relative), 'utf8')
}

// The field names of a type body. Names are compared as fields, never as
// words: "lock" is inside "blocked" and "publication" is inside
// "publicationCount".
function fieldNames(block) {
  return [...block.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)\??\s*:/gm)].map((match) => match[1])
}

// The end of a block, counted by its braces. The closing brace is found
// by depth and not by the next line that starts with one: a host that
// writes a map on a single line would otherwise run the block past its
// own end and swallow the declarations that follow.
function blockEnd(source, open) {
  let depth = 0
  for (let index = open; index < source.length; index += 1) {
    const char = source[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return -1
}

// The declaration of one exported type: a block type up to its closing
// brace, a union type up to the end of its line. A type the module keeps
// to itself is read the same way: its shape still matters.
function declaration(source, name) {
  let marker = 'export type ' + name + ' ='
  let start = source.indexOf(marker)
  if (start < 0) {
    marker = 'type ' + name + ' ='
    start = source.indexOf(marker)
  }
  if (start < 0) return null
  const lineEnd = source.indexOf('\n', start)
  const line = source.slice(start, lineEnd < 0 ? source.length : lineEnd)
  const open = line.indexOf('{')
  if (open >= 0) {
    const close = blockEnd(source, start + open)
    return close < 0 ? null : source.slice(start, close)
  }
  // A union may run over several lines. Its members are the lines that
  // carry a name; an empty line does not end it, and a new declaration
  // does.
  let end = lineEnd < 0 ? source.length : lineEnd
  let text = line
  for (;;) {
    const nextStart = end + 1
    if (nextStart >= source.length) break
    const nextEnd = source.indexOf('\n', nextStart)
    const nextLine = source.slice(nextStart, nextEnd < 0 ? source.length : nextEnd)
    const trimmed = nextLine.trim()
    if (trimmed.startsWith('export ')) break
    if (trimmed === '') {
      text += '\n'
      end = nextEnd < 0 ? source.length : nextEnd
      continue
    }
    const isMember =
      trimmed.startsWith('|') || // the bar leads the member
      trimmed.endsWith('|') || // the bar trails the member
      /'[^']*'/.test(trimmed) // the member names itself
    if (!isMember) break
    text += '\n' + nextLine
    end = nextEnd < 0 ? source.length : nextEnd
  }
  return text
}

// The declaration of one exported map.
function map(source, name) {
  const start = source.indexOf('export const ' + name)
  if (start < 0) return null
  const lineEnd = source.indexOf('\n', start)
  const line = source.slice(start, lineEnd < 0 ? source.length : lineEnd)
  const open = line.indexOf('{')
  if (open < 0) return null
  const close = blockEnd(source, start + open)
  return close < 0 ? null : source.slice(start, close)
}

const EXECUTION_PHASES = [
  'dispatched', 'running', 'submitted', 'accepted', 'failed', 'unknown', 'stopped',
]

// Every check works on the text of a declaration, so a copy of that text
// can be changed and checked again. The text is never taken apart with
// literal source lines: a host that reformats its own types must not make
// this guard cry wolf.
function assertFieldsIn(body, name, fields) {
  for (const field of fields) {
    assert.match(
      body,
      new RegExp('(^|[\\s{;])' + field + '\\??\\s*:'),
      'the host type ' + name + ' no longer carries the field "' + field + '" the view reads',
    )
  }
}

function assertFields(source, name, fields) {
  const body = declaration(source, name)
  assert.ok(body, 'the host type ' + name + ' is gone')
  assertFieldsIn(body, name, fields)
}

function assertValuesIn(body, name, values) {
  for (const value of values) {
    assert.ok(
      body.includes("'" + value + "'"),
      'the host type ' + name + ' no longer names "' + value + '"',
    )
  }
}

function assertValues(source, name, values) {
  const body = declaration(source, name)
  assert.ok(body, 'the host type ' + name + ' is gone')
  assertValuesIn(body, name, values)
}

function assertKeysIn(body, name, keys) {
  for (const key of keys) {
    assert.match(
      body,
      new RegExp('(^|[\\s{;])' + key + '\\s*:'),
      'the host map ' + name + ' no longer carries the key "' + key + '" the view reads',
    )
  }
}

function assertKeys(body, name, keys) {
  assert.ok(body, 'the host map ' + name + ' is gone')
  assertKeysIn(body, name, keys)
}

function assertPhasesIn(body) {
  for (const phase of EXECUTION_PHASES) {
    assert.ok(
      body.includes("'" + phase + "'"),
      'the host no longer names the execution phase "' + phase + '"',
    )
  }
}

test('the node projection still carries the fields the card and the cockpit read', () => {
  const source = read('universe/adapters/workflowProjection.ts')
  assertFields(source, 'WorkflowNodeProjection', [
    'agent', 'id', 'title', 'kind', 'state', 'detail',
    'sessionId', 'handoffNodeId', 'attempt', 'requestId', 'execution',
    'publicationCount', 'followUp', 'routes', 'requirement',
  ])
})

test('the details of an instance still carry the fields the cockpit reads', () => {
  const source = read('universe/adapters/workflow.ts')
  assertFields(source, 'PlanetDetails', [
    'inputs', 'outputs', 'events', 'allowed', 'tools', 'quota',
  ])
  assertFields(source, 'UniverseProjection', [
    'mode', 'observed', 'planets', 'routes', 'note',
    'context', 'choices', 'nodes', 'details', 'controls',
  ])
})

test('the energy evidence the view reads still matches the core shape', () => {
  // The core's Sample carries its quota windows inside windows[], and
  // each window has a name, a remaining and a reset. The view reads them
  // there: a flat sample would hide every window, and the card would
  // write "unknown" for every reading. Both sides are checked member by
  // member, so a rename on either side is reported here.
  const core = read('workflow/energy.ts')
  const view = read('universe/podView.ts')
  assertFields(core, 'EnergyFrame', ['projectId', 'slots'])
  assertFields(core, 'EnergySlot', [
    'agent', 'ready', 'models', 'stoppable', 'resume', 'samples',
  ])
  assertFields(core, 'Sample', [
    'group', 'sampledAt', 'expires', 'allowed', 'windows',
  ])
  assertFields(core, 'Reading', ['name', 'remaining', 'reset'])
  assertFields(view, 'EnergySlot', [
    'agent', 'ready', 'models', 'stoppable', 'resume', 'samples',
  ])
  assertFields(view, 'EnergySample', [
    'group', 'sampledAt', 'expires', 'allowed', 'windows',
  ])
  assertFields(view, 'EnergyReading', ['name', 'remaining', 'reset'])
  assertFields(view, 'EnergyEvidence', [
    'model', 'capability', 'quota', 'budget', 'stats', 'suggestion',
    'slots', 'candidates',
  ])
})

test('the binding dropdown still has the four fields it reads', () => {
  // NodeChoice is a Pick of the host's node spec, so the names are quoted
  // members and not fields: the dropdown reads id, title, agent and kind.
  const source = read('universe/adapters/workflowProjection.ts')
  assertValues(source, 'NodeChoice', ['id', 'title', 'agent', 'kind'])
})

// The wiring list is the core line's work order: what it has defined but
// not yet projected, and what it has not defined at all.
//
// These checks read the core's committed types. When the core projects one
// of these names, this fails — that is the signal to wire it up on the view
// side, instead of leaving the view quietly reading "the host did not
// report it" forever.
test('the wiring list still matches what the core has and has not brought over', () => {
  const contract = read('workflow/contract.ts')
  const energy = read('workflow/energy.ts')
  const projection = read('universe/adapters/workflowProjection.ts')
  const adapters = read('universe/adapters/workflow.ts')
  const host = read('universe/adapters/hostWorkflow.ts')
  const doc = readDelivery('docs/delivery/UNIVERSE-FRONTEND-SYNC-STATUS.md')

  // The core's contract still defines them.
  for (const name of [
    'publicationCount', 'followUp', 'projectBudget',
    'budgetUnavailable', 'requirementsUnavailable',
  ]) {
    assert.ok(contract.includes(name), 'the core contract still defines ' + name)
  }
  for (const name of ['EnergyFrame', 'EnergySlot', 'Sample']) {
    assert.ok(energy.includes(name), 'the core energy module still defines ' + name)
  }

  // The projection still does not carry them. The names are compared as
  // fields, not as words: "lock" is inside "blocked" and "publication" is
  // inside "publicationCount".
  const projected = new Set([
    ...fieldNames(declaration(projection, 'WorkflowNodeProjection') ?? ''),
    ...fieldNames(declaration(adapters, 'PlanetDetails') ?? ''),
    ...fieldNames(declaration(adapters, 'UniverseProjection') ?? ''),
  ])
  for (const name of [
    'budget', 'energy',
    'role', 'fallback', 'acceptance', 'goal',
    'publication', 'branch', 'lock', 'stalePreview',
  ]) {
    assert.ok(!projected.has(name), 'the projection now carries ' + name + ': wire it up')
  }

  // The contract does not define them either: the list says "契约尚无", and
  // a core line that defines one of them without projecting it is exactly
  // the moment the list has to be rewritten.
  const contracted = new Set([
    ...fieldNames(declaration(contract, 'NodeRun') ?? ''),
    ...fieldNames(declaration(contract, 'Flow') ?? ''),
    ...fieldNames(declaration(contract, 'NodeSpec') ?? ''),
    ...fieldNames(declaration(contract, 'ProjectBudget') ?? ''),
  ])
  for (const name of ['publication', 'branch', 'lock', 'stalePreview']) {
    assert.ok(!contracted.has(name), 'the core contract now defines ' + name + ': move it to the A class')
  }

  // The note chain covers the two flags: a host that cannot report the
  // budget or the requirements says so in the panel instead of saying
  // nothing.
  assert.ok(host.includes('budgetUnavailable'), 'the note chain no longer covers budgetUnavailable')
  assert.ok(host.includes('requirementsUnavailable'), 'the note chain no longer covers requirementsUnavailable')

  // The delivery document still lists every one of them. The ranked
  // candidates the view waits for are on the list too: a wiring list that
  // forgets them is a wiring list the core line cannot work from.
  for (const name of [
    'publicationCount', 'followUp', 'projectBudget',
    'budgetUnavailable', 'requirementsUnavailable',
    'publication', 'branch', 'lock', 'stalePreview', 'candidates',
  ]) {
    assert.ok(doc.includes(name), 'the wiring list still mentions ' + name)
  }
})

test('the buttons still speak the actions the host names', () => {
  const source = read('universe/adapters/workflow.ts')
  assertKeys(map(source, 'nodeActionLabels'), 'nodeActionLabels', [
    'complete', 'accept', 'approve', 'revoke', 'reject', 'retry',
    'rework', 'assign', 'correct', 'stop', 'dispatch', 'reconcile',
  ])
  assertKeys(map(source, 'flowControlLabels'), 'flowControlLabels', [
    'start', 'pause', 'resume', 'stop', 'delete',
  ])
})

test('the workflow contract still names the states the view reads', () => {
  const source = read('workflow/contract.ts')
  assertValues(source, 'NodeState', [
    'pending', 'running', 'submitted', 'waiting', 'done', 'failed', 'blocked', 'unknown', 'stopped',
  ])
  assertValues(source, 'NodeKind', ['human', 'approval', 'agent', 'checkpoint'])
  assertValues(source, 'RunState', [
    'draft', 'active', 'paused', 'stopping', 'stopped', 'done', 'failed', 'unknown',
  ])
  assertValues(source, 'Action', [
    'complete', 'accept', 'approve', 'revoke', 'reject', 'retry',
    'rework', 'assign', 'correct', 'dispatch', 'reconcile', 'stop',
  ])
})

test('the run the host reports still carries the fields the view reads', () => {
  const source = read('workflow/contract.ts')
  assertFields(source, 'NodeRun', [
    'followUp', 'publicationCount', 'execution', 'id', 'state', 'detail',
    'attempt', 'result', 'evidence', 'sessionId', 'requestId', 'allowed',
  ])
  assertFields(source, 'Flow', [
    'projectBudget', 'budgetUnavailable', 'requirementsUnavailable',
    'executionUnavailable', 'publicationsUnavailable',
    'definition', 'nodes', 'events', 'usedAgentTurns', 'expiresAt', 'controls',
  ])
  assertFields(source, 'ProjectBudget', [
    'projectId', 'revision', 'updatedAt', 'stamp', 'limits',
    'usedAgentTurns', 'outstanding', 'unknown', 'blocked',
  ])
  assertFields(source, 'ProjectLimits', ['maxAgentTurns', 'parallel'])
  assertFields(source, 'Destination', ['runtimeId', 'model', 'effort', 'catalogEpoch'])
})

test('the execution the host reports still names its phases', () => {
  const source = read('workflow/contract.ts')
  const body = declaration(source, 'Execution')
  assert.ok(body, 'the host type Execution is gone')
  assertPhasesIn(body)
})

// A check that can never fail is worse than no check at all: it would
// promise the view is aligned while the host has already moved. Every kind
// of check is proved here by changing a copy of the declaration the host
// actually wrote and watching the check fail.
//
// The copies are derived from the real declaration text with a pattern,
// never from literal source lines: a host that reformats its own types
// must not make this guard cry wolf.
test('the guard tells a renamed name from a kept one', () => {
  const projection = read('universe/adapters/workflowProjection.ts')
  const workflow = read('universe/adapters/workflow.ts')
  const contract = read('workflow/contract.ts')

  // A field the view reads is renamed.
  const nodeBlock = declaration(projection, 'WorkflowNodeProjection')
  const renamed = nodeBlock.replace(/(^|[\s{;])state(\??\s*:)/, '$1nodeState$2')
  assert.notEqual(renamed, nodeBlock, 'the sample rename did not happen')
  assertFieldsIn(nodeBlock, 'WorkflowNodeProjection', ['state'])
  assert.throws(() => assertFieldsIn(renamed, 'WorkflowNodeProjection', ['state']))

  // A quota window the core renamed: the view reads it by that name.
  const sampleBlock = declaration(read('workflow/energy.ts'), 'Sample')
  const renamedWindows = sampleBlock.replace(/(^|[\s{;])windows(\??\s*:)/, '$1window$2')
  assert.notEqual(renamedWindows, sampleBlock, 'the sample rename did not happen')
  assertFieldsIn(sampleBlock, 'Sample', ['windows'])
  assert.throws(() => assertFieldsIn(renamedWindows, 'Sample', ['windows']))

  // The view drifts back to a flat sample: the same check reports it.
  const viewSample = declaration(read('universe/podView.ts'), 'EnergySample')
  const flatSample = viewSample.replace(/(^|[\s{;])windows(\??\s*:)/, '$1remaining$2')
  assert.notEqual(flatSample, viewSample, 'the view rename did not happen')
  assertFieldsIn(viewSample, 'EnergySample', ['windows'])
  assert.throws(() => assertFieldsIn(flatSample, 'EnergySample', ['windows']))

  // A member of the binding choices is taken out of the Pick.
  const pickBlock = declaration(projection, 'NodeChoice')
  const withoutKind = pickBlock
    .replace(/\s*\|\s*'kind'/, '')
    .replace(/'kind'\s*\|\s*/, '')
  assert.notEqual(withoutKind, pickBlock, 'the sample Pick did not happen')
  assertValuesIn(pickBlock, 'NodeChoice', ['id', 'title', 'agent', 'kind'])
  assert.throws(() => assertValuesIn(withoutKind, 'NodeChoice', ['id', 'title', 'agent', 'kind']))

  // A state of the contract is dropped.
  const stateBlock = declaration(contract, 'NodeState')
  const withoutStopped = stateBlock
    .replace(/\s*\|\s*'stopped'/, '')
    .replace(/'stopped'\s*\|\s*/, '')
  assert.notEqual(withoutStopped, stateBlock, 'the sample state did not happen')
  assertValuesIn(stateBlock, 'NodeState', ['stopped'])
  assert.throws(() => assertValuesIn(withoutStopped, 'NodeState', ['stopped']))

  // An action of the host loses its label.
  const labelBlock = map(workflow, 'nodeActionLabels')
  const withoutReconcile = labelBlock.replace(/(^|[\s{;,])reconcile:[^\n,}]*,?[ \t]*/, '$1')
  assert.notEqual(withoutReconcile, labelBlock, 'the sample label did not happen')
  assertKeysIn(labelBlock, 'nodeActionLabels', ['reconcile'])
  assert.throws(() => assertKeysIn(withoutReconcile, 'nodeActionLabels', ['reconcile']))

  // An execution phase is dropped.
  const executionBlock = declaration(contract, 'Execution')
  const withoutAccepted = executionBlock
    .replace(/\s*\|\s*'accepted'/, '')
    .replace(/'accepted'\s*\|\s*/, '')
  assert.notEqual(withoutAccepted, executionBlock, 'the sample phase did not happen')
  assertPhasesIn(executionBlock)
  assert.throws(() => assertPhasesIn(withoutAccepted))
})