#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../package.json');
const RetryTrace = require('../src/core.js');

const demo = path.join(__dirname, '..', 'examples', 'before.jsonl');
const help = `RetryTrace ${version} — find tool calls that returned the same result

Usage
  retrytrace [options] FILE.jsonl
  retrytrace [options] --demo

Options
  --baseline FILE   Compare with an earlier session (current minus baseline)
  --json            Print a content-free report as JSON
  --max-same N      Fail if the current same-result count exceeds N
  --max-increase N  Fail if that count rose by more than N (requires --baseline)
  --strict          Fail on warnings, missing results or unknown repeats in either run
  --demo            Analyze the bundled example as the current session
  -h, --help        Show help
  -v, --version     Show version

Use - for stdin in either file position. N must be a non-negative integer.
Exit codes: 0 success, 1 usage or input error, 2 check failed.
`;

// Keep all error messages independent of user input and filesystem errors.
class CliError extends Error {}

function parse(args) {
  const options = {};
  const files = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      files.push(...args.slice(i + 1));
      break;
    }
    if (arg === '--help' || arg === '-h') return { info: help };
    if (arg === '--version' || arg === '-v') return { info: version + '\n' };
    if (arg === '-' || !arg.startsWith('-')) {
      files.push(arg);
      continue;
    }
    if (Object.hasOwn(options, arg)) throw new CliError('Duplicate option.');
    if (arg === '--json' || arg === '--demo' || arg === '--strict') {
      options[arg] = true;
    } else if (arg === '--baseline') {
      const file = args[++i];
      if (!file || (file !== '-' && file.startsWith('-'))) {
        throw new CliError('Expected a file or - after --baseline.');
      }
      options[arg] = file;
    } else if (arg === '--max-same' || arg === '--max-increase') {
      const value = args[++i];
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
        throw new CliError('Thresholds must be non-negative safe integers.');
      }
      options[arg] = Number(value);
    } else {
      throw new CliError('Unknown option. Run retrytrace --help for usage.');
    }
  }
  if (options['--demo']) files.push(demo);
  if (files.length !== 1 || !files[0]) {
    throw new CliError('Provide one file, - for stdin, or --demo. Run retrytrace --help for usage.');
  }
  if (files[0] === '-' && options['--baseline'] === '-') {
    throw new CliError('Only one input can use stdin.');
  }
  if (options['--max-increase'] !== undefined && !options['--baseline']) {
    throw new CliError('--max-increase requires --baseline.');
  }
  return { ...options, file: files[0] };
}

function read(file, label) {
  let input;
  try {
    input = fs.readFileSync(file === '-' ? 0 : file, 'utf8');
  } catch {
    throw new CliError(`Could not read the ${label} session.`);
  }
  try {
    return RetryTrace.report(RetryTrace.analyze(input));
  } catch {
    throw new CliError(`Could not analyze the ${label} session. Expected Claude Code or Codex JSONL with tool calls.`);
  }
}

const metrics = {
  total: 'Tool calls',
  same: 'Same result',
  errors: 'Errors',
  sameBytes: 'Same-result bytes',
};
const signed = n => (n > 0 ? '+' : '') + n;

function format({ current, baseline, delta, violations }) {
  const s = current.summary;
  const row = (...cells) => cells.map((cell, i) =>
    i === 0 ? cell.padEnd(18) : String(cell).padStart(12)).join('');
  const lines = [
    `RetryTrace / ${current.source}` + (baseline ? ` vs ${baseline.source}` : ''),
    '',
    baseline ? row('', 'Current', 'Baseline', 'Change') : row('', 'Current'),
  ];
  for (const [key, label] of Object.entries(metrics)) {
    lines.push(baseline ? row(label, s[key], baseline.summary[key], signed(delta[key])) : row(label, s[key]));
  }
  lines.push('', `Changed results: ${s.changed}   Unknown repeats: ${s.unknown}   Missing results: ${s.missing}`);
  if (s.elapsedMs !== null) lines.push(`Session span: ${s.elapsedMs} ms`);
  if (current.warningCount) lines.push(`Current session warnings: ${current.warningCount}`);
  if (baseline?.warningCount) lines.push(`Baseline session warnings: ${baseline.warningCount}`);
  if (s.same) {
    lines.push('', 'Same results in the current session');
    for (const call of current.calls) {
      if (call.repeat !== 'same') continue;
      const previous = current.calls[call.previous - 1];
      lines.push(`  Line ${call.line} matches line ${previous.line}  (${call.kind}, ${call.bytes} bytes)`);
    }
  }
  for (const name of violations) lines.push(name === 'strict'
    ? 'Failed --strict. Check warnings, missing results and unknown repeats in both inputs.'
    : `Exceeded --${name}.`);
  return lines.join('\n');
}

function main(args) {
  const options = parse(args);
  if (options.info) return process.stdout.write(options.info);
  const current = read(options.file, 'current');
  const baseline = options['--baseline'] ? read(options['--baseline'], 'baseline') : null;
  const delta = baseline ? Object.fromEntries(Object.keys(metrics).map(key =>
    [key, current.summary[key] - baseline.summary[key]])) : null;
  const violations = [];
  if (current.summary.same > (options['--max-same'] ?? Infinity)) violations.push('max-same');
  if (delta && delta.same > (options['--max-increase'] ?? Infinity)) violations.push('max-increase');
  if (options['--strict'] && [current, baseline].some(run =>
    run && (run.warningCount || run.summary.missing || run.summary.unknown))) violations.push('strict');
  const result = { version: 1, current, baseline, delta, violations };
  console.log(options['--json'] ? JSON.stringify(result) : format(result));
  if (violations.length) process.exitCode = 2;
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error('RetryTrace:', error instanceof CliError ? error.message : 'Unexpected error while processing the session.');
  process.exitCode = 1;
}
