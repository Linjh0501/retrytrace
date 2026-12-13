# Catch repeat regressions in CI

Use RetryTrace on a trusted runner that already holds two local Claude Code or Codex sessions. Keep the raw files outside the checkout. Never commit, upload, cache or print them. Use a trusted revision of RetryTrace and keep jobs that can read private sessions separate from untrusted pull request code.

Run the commands below from the repository root with Node.js 20 or later. No package installation or model access is required.

## Check the gate with synthetic logs

```sh
node bin/retrytrace.js --baseline examples/before.jsonl \
  --max-same 2 --max-increase 0 examples/after.jsonl
```

This passes with **1** same-result repeat against **11** in the baseline. The change is **−10**. Swap the files to exercise the failure path in a separate test step.

```sh
node bin/retrytrace.js --baseline examples/after.jsonl \
  --max-increase 0 --json examples/before.jsonl
```

The second command prints a report with `"violations":["max-increase"]` and exits with **2**.

## Set a budget for an existing job

Have the runner provide `BASELINE_JSONL` and `CURRENT_JSONL` as absolute paths to its existing, access-controlled files. Disable shell tracing so paths stay out of job logs.

```sh
set +x
set -eu
node bin/retrytrace.js --baseline "$BASELINE_JSONL" \
  --strict --max-increase 0 --max-same 2 "$CURRENT_JSONL"
```

Both limits are inclusive. This example allows up to two same-result repeats and no increase over the reference run. A change from zero to one fails even though the current count is under two. Omit `--max-same` to check only the change in count, or drop both `--baseline` and `--max-increase` for a fixed ceiling. Thresholds accept non-negative integers.

Choose a baseline from the same task, inputs and tool configuration. Run it several times to check normal variation before choosing a tolerance. Repeated tests, deliberate polling and identical failures can all produce equal results. Treat the count as a review signal. Keep your task correctness checks in place.

## Read the report

Add `--json` for one JSON object on stdout. Even without prompts, commands, paths, tool names or result text, the report reveals activity patterns, line numbers, sizes and timings. Keep it within the same access boundary.

| Field | Meaning |
| --- | --- |
| `version` | Schema version, currently `1`. |
| `current`, `baseline` | Independent session reports. The baseline is `null` when omitted. |
| `source`, `warningCount` | Provider and number of parser warnings in each report. One warning can cover many damaged lines. |
| `summary` | Counts for `total`, `same`, `changed`, `unknown`, `errors`, `missing`, plus `sameBytes` and nullable `elapsedMs`. |
| `calls[]` | Each call has a one-based `index`, source `line`, `kind`, `status`, `repeat`, `previous`, `bytes` and nullable `ms`. The previous value is a call index or `null`. |
| `delta` | Current minus baseline for `total`, `same`, `errors` and `sameBytes`. Without a baseline this is `null`. |
| `violations` | Array containing any failed checks among `max-same`, `max-increase` and `strict`. Empty on success. |

The CLI compares counts across runs. It matches calls **within** each session. A sequence of three identical calls with the same complete result counts as two repeats. `sameBytes` sums the repeated results in UTF-8 bytes. It cannot predict token or billing savings.

## Handle exit codes and incomplete data

| Exit | Meaning |
| --- | --- |
| `0` | Analysis succeeded and all supplied limits passed. |
| `1` | Invalid arguments, unreadable file or no usable session. Read stderr. No JSON report is guaranteed. |
| `2` | Analysis succeeded and a check failed. The report is available on stdout. |

Run the CLI directly as the last command of the check. Piping through a formatter can hide the failing status unless the shell supports and enables `pipefail`.

Partially damaged logs can still produce a report. Missing or visibly truncated results may leave repeats classified as `unknown`. Add `--strict` to reject either report when `warningCount`, `summary.missing` or `summary.unknown` is nonzero. This check cannot detect every incomplete capture, such as a truncated result with no previous match or a missing session tail.
