const test = require('node:test')
const assert = require('node:assert/strict')
const { map, card } = require('../src/graph.js')

const call = (index, previous = null, repeat = 'first', status = 'ok') =>
  ({ index, previous, repeat, status })
const run = (calls, same = 0) => ({
  source: 'Codex',
  summary: { total: calls.length, same, errors: 0 },
  calls
})

test('single call stays centered with a selectable target and no fabricated link', () => {
  const svg = map([call(1)], 1, 480)
  assert.match(svg, /viewBox="0 0 480 184"/)
  assert.match(svg, /data-index="1".*aria-pressed="true"/)
  assert.match(svg, /circle cx="240" cy="144" r="10"/)
  assert.doesNotMatch(svg, /NaN|Infinity|undefined|→/)
  assert.match(map([call(1)], null, 480, true), /首次调用/)
})

test('draws different links, highlights selection and preserves error status', () => {
  const svg = map([call(1), call(2, 1, 'same', 'error'), call(3, 2, 'changed'), call(4, 3, 'unknown', 'missing')], 2)
  assert.match(svg, /stroke="#c0f66b" stroke-width="3"/)
  assert.match(svg, /stroke="#76d7ff"/)
  assert.match(svg, /stroke-dasharray="4 5"/)
  assert.match(svg, /fill="#ff8277"/)
  assert.match(svg, /#1 → #2 · Same result · Error/)
  assert.match(svg, /#3 → #4 · Unknown result · Missing result/)
  assert.equal(svg.match(/aria-pressed="true"/g).length, 1)
})

test('global indexes survive page boundaries and labels thin out on narrow screens', () => {
  const calls = Array.from({ length: 48 }, (_, i) => call(49 + i, 18 + i, 'same'))
  const svg = map(calls, 49, 380)
  assert.match(svg, /#18 → #49/)
  assert.match(svg, /data-index="49"[^>]*aria-pressed="true"/)
  assert.match(svg, /M8 138l-6 6 6 6/)
  assert.equal(svg.match(/data-index=/g).length, 48)
  assert.ok(svg.match(/<text /g).length < 12)
  assert.match(svg, />#96<\/text>/)
})

test('card picks the densest 48 calls, showing whole-run totals and baseline deltas', () => {
  const calls = Array.from({ length: 100 }, (_, i) => i < 52 ? call(i + 1) : call(i + 1, i, 'same'))
  const input = run(calls, 48)
  const svg = card(input, run(calls, 50))
  assert.match(svg, /viewBox="0 0 1200 630"/)
  assert.match(svg, /#53 – #100/)
  assert.match(svg, /48 \/ 100/)
  assert.match(svg, />-2</)
  assert.doesNotMatch(svg, /data-index|tabindex/)
  assert.match(card(input, run(calls, 42), true), />\+6</)
  assert.match(card(input), />48%</)
  assert.match(card(input, null, true), /相同结果占比/)
  assert.match(card(input), /github.com\/Linjh0501\/retrytrace/)
})

test('ignores arbitrary input, including hostile strings in enum and numeric fields', () => {
  const secret = 'private-note"><script>alert(1)</script>'
  const item = { index: secret, previous: secret, status: secret, repeat: secret, detail: secret, tool: secret }
  const input = { calls: [item], source: secret, summary: { total: secret, same: secret, errors: secret } }
  for (const svg of [map(input.calls, secret, secret), card(input, input), card(run([call(1), { ...item, index: 2 }]))]) {
    assert.doesNotMatch(svg, /private-note|script|NaN|Infinity|undefined|href=/)
  }
})
