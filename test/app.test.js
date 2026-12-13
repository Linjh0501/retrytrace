const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const build = require('../scripts/build')
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const html = read('RetryTrace.html')

test('the checked-in page and README cards match a fresh build', () => {
  const files = build()
  assert.deepEqual(Object.keys(files).sort(), ['RetryTrace.html', 'docs/preview.svg', 'docs/preview.zh.svg'])
  for (const [name, data] of Object.entries(files)) {
    assert.ok(data === read(name), name + ' is stale. Run node scripts/build.js')
  }
  assert.ok(read('README.md').includes('(docs/preview.svg)'))
  assert.ok(read('README.zh-CN.md').includes('(docs/preview.zh.svg)'))
})

test('the offline page embeds its styles and script and disallows connections', () => {
  const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1]
  assert.ok(policy.includes("default-src 'none';") && policy.includes("connect-src 'none';"))
  assert.equal((html.match(/<script\b/gi) || []).length, 1)
  assert.doesNotMatch(html, /\b(?:src|href)\s*=\s*["'](?!data:)|@import\b|url\(\s*['"]?https?:/i)
  assert.doesNotMatch(html, /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(/)
})

// Exercise the shipped inline script and event handlers without installing a
// browser. Only model the DOM operations used here, not layout or file dialogs.
function openApp() {
  class Element {
    children = []
    dataset = {}
    clientWidth = 1050
    get childElementCount() { return this.children.length }
    append(...nodes) { this.children.push(...nodes) }
    replaceChildren(...nodes) { this.children = nodes }
    setAttribute(key, value) { this[key] = value }
    click() { this.onclick?.() }
    showModal() { this.open = true }
    close() { this.open = false }
    remove() {}
    get textContent() { return this.children.map(c => c.textContent ?? c).join('') }
    set textContent(text) { this.replaceChildren(text) }
  }
  const nodes = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(m => [m[1], new Element()]))
  const document = {
    documentElement: {}, body: new Element(), createElement: () => new Element(),
    getElementById: id => nodes[id], querySelectorAll: () => []
  }
  let download
  vm.runInNewContext(html.match(/<script>([\s\S]+?)<\/script>/)[1], {
    document, window: { addEventListener() {} }, navigator: { language: 'en' },
    Blob, TextEncoder, TextDecoder, ResizeObserver: class { observe() {} },
    URL: { createObjectURL(blob) { download = blob; return 'blob:test' }, revokeObjectURL() {} },
    setTimeout: fn => fn()
  })
  async function save(label) {
    nodes.share.click()
    nodes.dialogBody.children.at(-1).children.find(b => b.textContent === label).click()
    return download.text()
  }
  return { nodes, save }
}

test('embedded examples render, compare and switch languages', async () => {
  const { nodes, save } = openApp()
  assert.match(nodes.headline.textContent, /11 repeats/)
  assert.equal(await save('Save SVG card'), read('docs/preview.svg').trimEnd())
  nodes.compare.click()
  assert.equal(nodes.compareBar.hidden, false)
  const report = JSON.parse(await save('Save JSON'))
  assert.equal(report.current.summary.same, 1)
  assert.equal(report.baseline.summary.same, 11)
  assert.equal(report.delta.same, -10)
  nodes.lang.click()
  assert.match(nodes.headline.textContent, /1 次重复调用/)
  nodes.reset.click()
  assert.equal(await save('保存 SVG 卡片'), read('docs/preview.zh.svg').trimEnd())
})

test('private inputs stay hidden by default and out of exports even after reveal', async () => {
  const { nodes, save } = openApp()
  const log = [
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'x', name: 'private-tool', input: { path: 'private-path' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'private-result' }] } }
  ].map(row => JSON.stringify(row)).join('\n')
  const file = new Blob([log])
  file.name = 'private-name.jsonl'
  nodes.open.click()
  await nodes.file.onchange({ target: { files: [file] } })
  assert.equal(nodes.notice.hidden, true)
  assert.equal(nodes.reveal.checked, false)
  assert.doesNotMatch(nodes.rows.textContent + nodes.inspector.textContent + nodes.map.innerHTML, /private-/)
  nodes.reveal.checked = true
  nodes.reveal.onchange()
  assert.match(nodes.inspector.textContent, /private-path/)
  const report = await save('Save JSON')
  assert.equal(JSON.parse(report).current.summary.total, 1)
  assert.doesNotMatch(report + await save('Save SVG card'), /private-/)
})
