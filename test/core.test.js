const test = require('node:test')
const assert = require('node:assert/strict')
const { analyze, report } = require('../src/core.js')

// Only synthetic records. Tests never need access to a real session directory.
const jsonl = (...rows) => rows.map(row => JSON.stringify(row)).join('\n')
const msg = (type, ...content) => ({ type, message: { content } })
const use = (id, input = { file_path: 'a.js' }, name = 'Read') => ({ type: 'tool_use', id, name, input })
const result = (tool_use_id, content, is_error = false) => ({ type: 'tool_result', tool_use_id, content, is_error })
const ask = (...args) => msg('assistant', use(...args))
const reply = (...args) => msg('user', result(...args))
const item = payload => ({ type: 'response_item', payload })
const exec = (call_id, args = { cmd: 'node --test' }) => item({
  type: 'function_call', name: 'exec_command', call_id, arguments: JSON.stringify(args)
})
const output = (call_id, output) => item({ type: 'function_call_output', call_id, output })
const end = (call_id, exit_code, aggregated_output) => ({
  type: 'event_msg', payload: { type: 'exec_command_end', call_id, exit_code, aggregated_output }
})

test('pairs parallel blocks by ID, preserving invocation order, line numbers and timestamps', () => {
  const run = analyze('\uFEFF\r\n' + jsonl(
    { ...msg('assistant', use('a'), use('b')), timestamp: '2026-01-01T00:00:00.000Z' },
    { ...reply('b', '🌿'), timestamp: '2026-01-01T00:00:00.100Z' },
    { ...reply('a', '🌿'), timestamp: '2026-01-01T00:00:00.240Z' }
  ).replaceAll('\n', '\r\n'))
  assert.equal(run.source, 'Claude Code')
  assert.deepEqual(run.calls[0], { index: 1, line: 2, tool: 'Read', detail: 'a.js', kind: 'read',
    status: 'ok', bytes: 4, ms: 240, previous: null, repeat: 'first' })
  assert.deepEqual(run.calls[1], { ...run.calls[0], index: 2, repeat: 'same', previous: 1, ms: 100 })
  assert.deepEqual(run.summary, { total: 2, same: 1, changed: 0, unknown: 0, errors: 0, missing: 0,
    sameBytes: 4, elapsedMs: 240 })
})

test('matches only the most recent identical input and compares status as well as text', () => {
  const run = analyze(jsonl(
    ask('a'), reply('a', 'A'),
    ask('b'), reply('b', 'B'),
    ask('c'), reply('c', 'A'),
    ask('d'), reply('d', 'A', true),
    ask('e'), reply('e', 'A', true)
  ))
  assert.deepEqual(run.calls.map(c => c.previous), [null, 1, 2, 3, 4])
  assert.deepEqual(run.calls.map(c => c.repeat), ['first', 'changed', 'changed', 'changed', 'same'])
  assert.equal(run.summary.errors, 2)
  assert.equal(run.summary.sameBytes, 1)
  assert.equal(run.summary.elapsedMs, null)
  assert.equal(run.calls[0].ms, null)
})

test('canonical JSON ignores nested key order but preserves lists, types, tool names and whitespace', () => {
  const a = { b: [1, '2'], a: { c: false, d: ' x ' } }
  const b = { a: { d: ' x ', c: false }, b: [1, '2'] }
  const run = analyze(jsonl(
    ask('a', a), reply('a', [{ text: 'x', type: 'text' }]),
    ask('b', b), reply('b', [{ type: 'text', text: 'x' }]),
    ask('c', { ...b, b: ['2', 1] }), ask('d', { ...b, b: [1, 2] }),
    ask('e', { ...a, a: { c: false, d: 'x' } }), ask('f', b, 'Edit'),
    exec('g', a), exec('h', b), exec('i', { cmd: 'x' }), exec('j', { cmd: ' x ' })
  ))
  assert.equal(run.source, 'Mixed')
  assert.deepEqual(run.calls.map(c => c.previous), [null, 1, null, null, null, null, null, 7, null, null])
  assert.equal(run.calls[1].repeat, 'same')
  assert.equal(run.calls[7].repeat, 'unknown')
})

test('missing results, truncation markers and persisted output never prove equality', () => {
  const run = analyze(jsonl(
    ask('a'), ask('b'), reply('b', ''), ask('c'), reply('c', ''),
    ask('d'), reply('d', '<persisted-output>...</persisted-output>'),
    ask('e'), reply('e', 'x'), ask('f'), { ...reply('f', 'x'), toolUseResult: { truncated: true } },
    exec('g'), output('g', 'A…24 tokens truncated…B'),
    exec('h'), output('h', 'A…24 tokens truncated…B')
  ))
  assert.deepEqual(run.calls.map(c => c.repeat),
    ['first', 'unknown', 'same', 'unknown', 'unknown', 'unknown', 'first', 'unknown'])
  assert.equal(run.summary.missing, 1)
  assert.equal(run.summary.unknown, 5)
  assert.equal(run.calls[0].status, 'missing')
  assert.equal(run.calls[1].status, 'ok')
})

test('Codex strips recognized headers and keeps command output verbatim', () => {
  const body = 'Wall time: 2 seconds\nhello\n'
  const run = analyze(jsonl(
    exec('a'), output('a', 'Chunk ID: a103\nWall time: 0.021 seconds\nProcess exited with code 0\nOriginal token count: 11\nOutput:\n' + body),
    exec('b'), output('b', 'Exit code: 0\r\nWall time: 1 seconds\r\nOutput:\r\n' + body),
    exec('c'), output('c', 'Exit code: 0\nWall time: 3 seconds\nOutput:\n' + body.replace('2', '3')),
    exec('d'), output('d', 'Exit code: 1\nWall time: 1 seconds\nOutput:\n' + body),
    exec('e'), output('e', 'Exit code: 2\nWall time: 1 seconds\nOutput:\n' + body),
    exec('f'), output('f', 'Wall time: 1 seconds\nProcess running with session ID 4141\nOutput:\n' + body)
  ))
  assert.equal(run.source, 'Codex')
  assert.equal(run.calls[0].ms, 21)
  assert.equal(run.calls[0].detail, 'node --test')
  assert.equal(run.calls[0].kind, 'shell')
  assert.equal(run.summary.sameBytes, Buffer.byteLength(body))
  assert.equal(run.summary.errors, 2)
  assert.deepEqual(run.calls.map(c => c.repeat), ['first', 'same', 'changed', 'changed', 'changed', 'unknown'])
})

test('handles legacy Codex JSON results, structured text, custom patches and exec end events', () => {
  const patch = '*** Begin Patch\n*** Update File: main.js\n@@\n-x\n+y\n*** End Patch'
  const run = analyze(jsonl(
    exec('a'), output('a', JSON.stringify({ output: 'abc', metadata: { duration_seconds: 0.2, exit_code: 1 } })),
    exec('b'), output('b', [{ type: 'input_text', text: 'abc' }]),
    { type: 'event_msg', payload: { type: 'exec_command_end', exit_code: 1, call_id: 'b' } },
    item({ type: 'custom_tool_call', name: 'apply_patch', input: patch, call_id: 'p' }),
    item({ type: 'custom_tool_call_output', call_id: 'p', output: 'apply_patch verification failed: mismatch' })
  ))
  assert.equal(run.summary.total, 3)
  assert.equal(run.summary.errors, 3)
  assert.equal(run.calls[0].ms, 200)
  assert.equal(run.calls[1].repeat, 'same')
  assert.equal(run.calls[2].kind, 'edit')
  assert.equal(run.calls[2].detail, 'main.js')
})

test('removes a Codex script clock while preserving printed text and detecting wrapper failures', () => {
  const script = call_id => item({ type: 'custom_tool_call', name: 'exec', input: 'text(42)', call_id })
  const part = text => ({ type: 'input_text', text })
  const printed = (call_id, ...parts) => item({ type: 'custom_tool_call_output', call_id, output: parts.map(part) })
  const run = analyze(jsonl(
    script('a'), printed('a', 'Script completed\nWall time 0.04 seconds\nOutput:\n', '42'),
    script('b'), printed('b', 'Script completed\nWall time 0.1 seconds\nOutput:\n42'),
    script('c'), printed('c', 'Script completed\nWall time 0.2 seconds\nOutput:\n', '42', 'extra'),
    script('d'), printed('d', 'Script failed\nError: no result')
  ))
  assert.deepEqual(run.calls.map(c => c.repeat), ['first', 'same', 'changed', 'changed'])
  assert.equal(run.calls[0].ms, 40)
  assert.equal(run.summary.sameBytes, 2)
  assert.equal(run.summary.errors, 1)
})

test('keeps sessions, agents, tool namespaces and providers separate', () => {
  const run = analyze(jsonl(
    { ...ask('a'), sessionId: 'c1' }, { ...reply('a', 'hi'), sessionId: 'c1' },
    { ...ask('a'), sessionId: 'c2' }, { ...ask('a'), sessionId: 'c2', agentId: 'other' },
    { type: 'session_meta', payload: { id: 'a' } }, exec('a'), output('a', 'hi'),
    { type: 'session_meta', payload: { id: 'b' } }, exec('a'), output('a', 'hi'),
    item({ ...exec('b').payload, namespace: 'separate' })
  ))
  assert.equal(run.summary.total, 6)
  assert.equal(run.summary.missing, 3)
  assert.ok(run.calls.every(c => c.repeat === 'first'))
})

test('deduplicates identical records and refuses conflicting IDs', () => {
  const run = analyze(jsonl(
    ask('a'), ask('a'), reply('a', 'ok'), reply('a', 'ok'),
    ask('b'), ask('b', { file_path: 'elsewhere' }), reply('b', 'ok'),
    ask('c'), reply('c', 'ok'), reply('c', 'different'),
    ask('d'), reply('d', 'ok')
  ))
  assert.equal(run.summary.total, 4)
  assert.equal(run.summary.missing, 2)
  assert.equal(run.summary.unknown, 3)
  assert.equal(run.warnings.length, 1)
})

test('contradictory exit codes do not become successful or identical results', () => {
  const run = analyze(jsonl(
    exec('a'), end('a', 0), output('a', 'Exit code: 1\nWall time: 1 seconds\nOutput:\nabc'),
    exec('b'), output('b', 'Exit code: 0\nOutput:\nabc'), end('b', 1),
    exec('c'), output('c', 'Exit code: 0\nProcess exited with code 1\nOutput:\nabc'),
    exec('d'), end('d', 0), end('d', 1), output('d', 'abc'),
    exec('e'), end('e', 0), item({ ...output('e', 'abc').payload, success: false })
  ))
  assert.equal(run.summary.missing, 5)
  assert.equal(run.summary.unknown, 4)
  assert.equal(run.summary.sameBytes, 0)
  assert.ok(run.calls.every(c => c.bytes === 0 && c.ms === null))
  assert.match(run.warnings[0], /Conflicting/)
})

test('command-end fallback requires an explicit exit and body, and never replaces model-visible output', () => {
  const run = analyze(jsonl(
    exec('a'), end('a', 1, 'fail'),
    exec('b'), end('b', 1, 'diagnostic text'), output('b', 'fail'),
    exec('c'), end('c', 1),
    exec('d'), end('d', undefined, 'incomplete'),
    exec('e'), end('e', undefined), output('e', 'Exit code: 1\nOutput:\nfail'),
    exec('f'), end('f', 1, '…100 tokens truncated…')
  ))
  assert.deepEqual(run.calls.map(c => c.status), ['error', 'error', 'missing', 'missing', 'error', 'error'])
  assert.deepEqual(run.calls.map(c => c.repeat), ['first', 'same', 'unknown', 'unknown', 'unknown', 'unknown'])
  assert.equal(run.summary.sameBytes, 4)
  assert.equal(run.warnings.length, 1)
})

test('absent and whitespace IDs never bind by position or conflate unrelated calls', () => {
  const run = analyze(jsonl(
    ask(undefined), reply(undefined, 'ok'),
    ask(' '), reply(' ', 'ok'),
    exec(''), output('', 'hello'),
    exec(undefined), end(undefined, 0, 'hello'),
    exec('valid'), output('valid', 'hello')
  ))
  assert.equal(run.summary.total, 5)
  assert.equal(run.summary.missing, 4)
  assert.equal(run.summary.unknown, 3)
  assert.equal(run.summary.same, 0)
  assert.match(run.warnings[0], /without a usable tool ID/)
})

test('long numeric output is compared unless there is an actual truncation marker', () => {
  const digits = '9'.repeat(1024 * 1024)
  const run = analyze(jsonl(
    ask('a'), reply('a', digits), ask('b'), reply('b', digits),
    ask('c'), reply('c', 'prefix123 tokens truncated'),
    ask('d'), reply('d', 'prefix123 tokens truncated')
  ))
  assert.deepEqual(run.calls.map(c => c.repeat), ['first', 'same', 'unknown', 'unknown'])
  assert.equal(run.summary.sameBytes, digits.length)
})

test('unexpected public input types, deep nesting and invalid scopes fail safely', () => {
  assert.throws(() => analyze({ split: 'private' }), /Expected JSONL text/)
  assert.throws(() => report({ summary: {}, calls: { length: 1e9 }, warnings: [] }), /Expected a RetryTrace analysis/)
  let nested = 'private'
  for (let i = 0; i < 150; i++) nested = [nested]
  const run = analyze(jsonl(ask('a'), reply('a', nested),
    { ...ask('b'), sessionId: { private: 'value' } }, ask('c'), reply('c', 'ok')))
  assert.equal(run.summary.total, 2)
  assert.equal(run.summary.missing, 1)
  assert.equal(run.summary.unknown, 1)
  assert.ok(!JSON.stringify(run.warnings).includes('private'))
})

test('malformed records are counted without disclosing input in warnings or errors', () => {
  const run = analyze('{"secret":\n' + jsonl(ask('x'), reply('x', 'ok')) + '\n{')
  assert.equal(run.calls[0].line, 2)
  assert.equal(run.warnings.length, 1)
  assert.match(run.warnings[0], /2/)
  assert.doesNotMatch(run.warnings[0], /secret/)
  for (const text of ['', 'secret', jsonl(msg('user', 'secret')), jsonl({ type: 'event_msg', payload: {} })]) {
    assert.throws(() => analyze(text), error => /No supported tool calls/.test(error.message) && !error.message.includes('secret'))
  }
})

test('report omits tool names, IDs, output, arguments and warning text, including injected properties', () => {
  const secret = 'DO_NOT_EXPORT'
  const run = analyze(jsonl(
    ask(secret, { command: secret.repeat(80) }, secret), reply(secret, secret)
  ))
  assert.ok(run.calls[0].detail.startsWith(secret))
  assert.ok(run.calls[0].detail.length <= 200)
  assert.ok(!Object.hasOwn(run.calls[0], 'output'))
  const expected = { source: 'Claude Code', summary: { ...run.summary }, calls: [
    { index: 1, kind: 'other', status: 'ok', repeat: 'first', previous: null, bytes: secret.length, ms: null, line: 1 }
  ], warningCount: 0 }
  assert.deepEqual(report(run), expected)
  run.source = secret
  run.warnings.push(secret)
  run.summary.secret = secret
  run.summary.total = secret
  Object.assign(run.calls[0], { kind: secret, ms: secret, custom: secret, status: secret, repeat: secret })
  const safe = report(run)
  assert.equal(safe.warningCount, 1)
  assert.ok(!JSON.stringify(safe).includes(secret))
})
