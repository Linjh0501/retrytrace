'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { version } = require('../package.json');

const cli = path.join(__dirname, '..', 'bin', 'retrytrace.js');
const before = path.join(__dirname, '..', 'examples', 'before.jsonl');
const marker = 'PRIVATE_DO_NOT_PRINT';

function run(args, input = '') {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: __dirname, input, encoding: 'utf8', timeout: 10000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE_DO_NOT_PRINT/);
  return result;
}

// Three calls with identical inputs and outputs, each on its own pair of lines.
function session(count, name = 'Read') {
  const lines = [];
  for (let i = 1; i <= count; i++) {
    const id = `tool_${i}_${marker}`;
    lines.push(
      { type: 'assistant', message: { id: 'msg_' + i, content: [
        { type: 'tool_use', id, name, input: { file_path: `/private/${marker}.txt` } },
      ] } },
      { type: 'user', message: { content: [
        { type: 'tool_result', tool_use_id: id, content: marker, is_error: false },
      ] } },
    );
  }
  return lines.map(line => JSON.stringify(line)).join('\n');
}

test('help and version work from outside the project root', () => {
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--max-increase/);
  const v = run(['--version']);
  assert.equal(v.status, 0);
  assert.equal(v.stdout.trim(), version);
});

test('stdin reports the previous call by original JSONL line, including skipped lines', () => {
  const result = run(['-'], marker + '\n' + session(3));
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Line 4 matches line 2/);
  assert.match(result.stdout, /Line 6 matches line 4/);
  assert.match(result.stdout, /warnings: 1/i);
});

test('JSON has stable fields and contains no inputs, outputs, custom tool names or raw warnings', () => {
  const input = session(2, marker) + '\n' + marker;
  const result = run(['--json', '-'], input);
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  const report = JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(report), ['version', 'current', 'baseline', 'delta', 'violations']);
  assert.equal(report.version, 1);
  assert.equal(report.current.summary.total, 2);
  assert.equal(report.current.warningCount, 1);
  assert.equal(report.baseline, null);
  assert.equal(report.delta, null);
  assert.deepEqual(report.violations, []);
  assert.equal(run(['-'], input).status, 0);
});

test('the demo uses the same parser as a positional file and supports baseline comparisons', () => {
  const result = run(['--demo', '--baseline', before, '--json', '--max-increase', '0']);
  assert.equal(result.status, 0);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.current, report.baseline);
  assert.deepEqual(report.delta, { total: 0, same: 0, errors: 0, sameBytes: 0 });
  assert.deepEqual(report.violations, []);
  const file = run([before, '--json']);
  assert.equal(file.status, 0);
  assert.deepEqual(JSON.parse(file.stdout).current, report.current);
});

test('both limits are inclusive and report all violations using signed count differences', () => {
  const args = ['--demo', '--baseline', '-', '--json'];
  const exceeded = run([...args, '--max-same', '0', '--max-increase', '0'], session(1));
  assert.equal(exceeded.status, 2);
  const report = JSON.parse(exceeded.stdout);
  assert.deepEqual(report.violations, ['max-same', 'max-increase']);
  const current = report.current.summary;
  assert.deepEqual(report.delta, {
    total: current.total - 1, same: current.same, errors: current.errors, sameBytes: current.sameBytes,
  });
  const n = String(current.same);
  const exact = run([...args, '--max-same', n, '--max-increase', n], session(1));
  assert.equal(exact.status, 0);
  assert.deepEqual(JSON.parse(exact.stdout).violations, []);
  const improved = run(['--baseline', before, '--json', '--max-increase', '0', '-'], session(1));
  assert.equal(improved.status, 0);
  assert.equal(JSON.parse(improved.stdout).delta.same, -current.same);
  const human = run(['--baseline', before, '-'], session(1));
  assert.equal(human.status, 0);
  assert.match(human.stdout, /Current\s+Baseline\s+Change/);
  assert.ok(human.stdout.includes('-' + current.same));
});

test('max-same works without a baseline', () => {
  const result = run(['--max-same', '1', '-'], session(3));
  assert.equal(result.status, 2);
  assert.match(result.stdout, /Exceeded --max-same/);
});

test('strict rejects partial data on either side while preserving the JSON report', () => {
  const missing = session(1).split('\n')[0];
  const unknown = session(2).replaceAll('"content":"' + marker + '"', '"content":"[truncated]"');
  for (const input of [missing, marker + '\n' + session(1), unknown]) {
    for (const files of [['-'], ['--demo', '--baseline', '-']]) {
      const result = run([...files, '--json', '--strict'], input);
      assert.equal(result.status, 2);
      assert.deepEqual(JSON.parse(result.stdout).violations, ['strict']);
    }
  }
  assert.equal(run(['--demo', '--strict']).status, 0);
  assert.equal(run(['--strict', '-'], missing).status, 2);
  assert.equal(run(['-'], missing).status, 0);
});

test('malformed input, missing files, and bad options fail without leaking file names or content', () => {
  for (const args of [
    [], ['--' + marker], [marker + '.jsonl'], ['--baseline', marker, '--demo'],
    ['-'], ['--json', '-'], ['--baseline', '-', '-'], ['--demo', '-'],
    ['--demo', '--max-increase', '0'], ['--demo', '--max-same', '-1'],
    ['--demo', '--max-same', '1.2'], ['--demo', '--max-same', '9007199254740992'],
    ['--demo', '--max-same'], ['--baseline', '--demo'], ['--demo', '--demo'],
  ]) {
    const result = run(args, marker);
    assert.equal(result.status, 1, args.join(' '));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^RetryTrace:/);
  }
});
