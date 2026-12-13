'use strict'

const fs = require('node:fs')
const path = require('node:path')
const core = require('../src/core')
const graph = require('../src/graph')
const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')

// The only embedded sessions are these two public, synthetic examples.
function build() {
  const examples = ['before', 'after'].map(key => read('examples/' + key + '.jsonl'))
  const data = JSON.stringify(examples).replace(/</g, '\\u003c')
  const code = [read('src/core.js'), read('src/graph.js'),
    'const examples = ' + data, read('src/app.js')].join('\n;\n')
  if (/<\/script/i.test(code)) throw new Error('Unexpected closing script tag')
  const html = read('src/template.html')
    .replace('/* STYLES */', () => read('src/style.css'))
    .replace('/* SOURCE */', () => code)
  const report = core.report(core.analyze(examples[0]))
  return {
    'RetryTrace.html': html,
    'docs/preview.svg': graph.card(report) + '\n',
    'docs/preview.zh.svg': graph.card(report, null, true) + '\n'
  }
}

if (require.main === module) {
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true })
  for (const [name, text] of Object.entries(build())) {
    fs.writeFileSync(path.join(root, name), text)
    console.log(name, Buffer.byteLength(text), 'bytes')
  }
}
module.exports = build
