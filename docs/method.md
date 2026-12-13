# How RetryTrace matches calls

The unit of analysis is one tool invocation. An arc links it to the **most recent** call with the same tool and input in the same session. The two example runs are synthetic.

In [before.jsonl](../examples/before.jsonl), calls #4, #7 and #12 run the same test and produce the same failure. They count as three errors and two unchanged repeats. Call #15 runs the test after an edit. The test now passes, so #15 counts as changed. A later verification can still be useful even if the result stays the same.

## Reading supported logs

Use one original UTF-8 JSONL file per run. Preserve the line order. Call numbers start at 1 and follow invocation order, even when tools finish out of order. Line numbers start at 1 and include blank or malformed lines.

| Source | Invocation | Result |
| --- | --- | --- |
| Claude Code | `assistant.message.content[]` block of type `tool_use` | `user.message.content[]` block of type `tool_result`, joined on `tool_use_id` |
| Codex | `response_item.payload` of type `function_call` or `custom_tool_call` | Corresponding `*_output`, joined on `call_id` |

Codex command-end events can supply exit status. If the matching output item is absent, an explicit exit code and aggregated output provide a fallback. Capture and model-visible output can differ. The output item takes precedence. Retransmitted IDs count once. Conflicting records or exit codes make the result missing.

The parser skips unrelated events and warns about malformed records it detects. It rejects files with no supported tool calls. Streaming API traces, chat exports, nested wrappers and JSON arrays may use different formats.

## Matching inputs and results

1. Separate providers, available session IDs and Claude agent IDs. Include tool name, invocation type and namespace in the match.
2. Parse JSON arguments on Codex function calls. Sort JSON object keys recursively. Preserve array order, command whitespace, string case and raw custom inputs. Omitted or null inputs do not establish a match. Inputs may have invisible differences even if the short previews look identical.
3. Compare the recorded output, result type, error state and available exit code. Ignore recognized Codex metadata envelopes such as chunk IDs, execution times and token-count headers. For structured data use the same sorted JSON representation. For ordinary text preserve whitespace and line endings.
4. Mark repeats with missing, conflicting, visibly truncated or still-running results on either side as **unknown**. For comparable results, equal values count as **same** and differences count as **changed**. The initial call of each sequence is **first**. In a sequence A → B → A, both transitions count as changed.

Error detection relies on explicit flags, exit codes and a few recognized error headers. A program can return exit code zero while reporting an application error. A change in status alone can also count as changed. Hidden state such as the working directory or environment may change between identical inputs.

## Metrics and limits

- `sameBytes` sums the UTF-8 byte lengths of normalized results on the repeated side of same-result pairs. It includes identical failures and excludes the first occurrence. It does not estimate cost or tokens.
- A call's elapsed time uses the timestamps on the call and response when available, with reported wall time as a fallback. The session span measures the interval between the first and last dated records. It may include idle time.
- Comparisons subtract baseline counts from current counts. They never match individual calls across files. Prefer runs of the same task against the same inputs. See [CI checks](ci.md) for the exit codes.
- A card shows up to 48 consecutive calls. Longer runs use the earliest window with the most unchanged repeats. Totals cover the whole run. A link from the left edge refers to an earlier call outside this window.
- Missing IDs, unmarked truncation, new log schemas, merged files, and numbers beyond JavaScript's safe integer range can affect accuracy. Both clients parse in memory. The browser caps each file at 64 MiB. A large log may use several times its size in RAM.

## Data handling

The offline page reads only files you choose. It has no telemetry, storage backend or external dependencies. It never executes logged commands. Input previews are local and can contain secrets. Opening a new file turns previews off. Clearing the page drops the current view, without promising secure memory erasure.

The JSON export uses an allowlist of counts, positions, enum labels, byte lengths and timings. It contains no input hashes, raw tool names, arguments, output text, file names or session IDs. The SVG contains aggregated data and call patterns. Neither export guarantees anonymity. Check metadata before sharing, and use only synthetic fixtures in public reports.

For programmatic use, `require('./src/core').analyze(text)` contains private tool names and previews. Pass that object through `report(run)` before writing an export.

## Format references

- [OpenAI Codex protocol models](https://github.com/openai/codex/blob/main/codex-rs/protocol/src/models.rs) and [command events](https://github.com/openai/codex/blob/main/codex-rs/protocol/src/protocol.rs)
- [Claude Code tool invocation reference](https://github.com/frederick-douglas-pearce/claude-code-sessions/blob/main/reference/tool-invocation.md) from the community

Report a format change with a tiny synthetic example and the expected match. Please omit real workspace data.
