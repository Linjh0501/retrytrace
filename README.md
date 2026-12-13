# RetryTrace

**Which tool calls did your coding agent repeat, and did the result change?** Open a Claude Code or Codex session in one offline HTML file. Trace each repeat back to its previous call and the exact lines in your log.

**[Download RetryTrace.html](https://github.com/Linjh0501/retrytrace/releases/latest/download/RetryTrace.html)** · [简体中文](README.zh-CN.md) · [How matching works](docs/method.md) · [CI guide](docs/ci.md)

![A Claude Code example with 24 tool calls, 11 unchanged results and 3 errors. Arcs connect repeats.](docs/preview.svg)

## Try the built-in example

Double-click **RetryTrace.html** from the download or the repository root. The page runs locally with no server, external requests or API key. You can verify the download against the SHA-256 digest on the [release page](https://github.com/Linjh0501/retrytrace/releases/latest).

The page opens with [before.jsonl](examples/before.jsonl), a synthetic debugging session. Select **#12** in the call map and follow the **← #7** link. The same test failed at calls **#4**, **#7** and **#12**. After an edit at **#13**, the test passed at **#15**.

- Green arcs connect calls with the same tool, inputs and result. Blue arcs mean the result changed. A dashed arc means the log lacks enough evidence to decide.
- Red diamonds mark errors. Repeated failures can count as both errors and unchanged results.
- Choose **Compare demo** to compare [after.jsonl](examples/after.jsonl) against the original. Total calls drop from **24 to 14**, and unchanged repeats from **11 to 1**. These are example counts. A deliberate recheck can be useful.

## Inspect your own session

1. Choose **Open JSONL** or drop one local UTF-8 JSONL session file onto the page. The browser accepts up to **64 MiB per file**.
2. Select a call to inspect it. **Show inputs** reveals tool names and argument previews. These are hidden for your files and visible in the demo.
3. To compare two runs, choose **Add baseline** and select one earlier session. RetryTrace matches calls within each run, then compares the totals.
4. Choose **Export** to save an SVG card with up to 48 calls or a JSON report covering every call. Both omit raw tool names, inputs and outputs. Review the activity patterns and metadata before sharing.

| Tool | Typical session location |
| --- | --- |
| Claude Code | `~/.claude/projects/<project>/<session>.jsonl` |
| Codex | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` |

**Keep real logs private.** Never upload them to an issue or commit them to Git. Avoid screen sharing while inspecting private sessions. For bug reports, use a [synthetic example](examples/codex.jsonl).

## Run from the terminal

The CLI requires Node.js 20+ and has zero third-party dependencies. Run it directly from the checkout.

```sh
git clone https://github.com/Linjh0501/retrytrace.git
cd retrytrace
node bin/retrytrace.js --demo
node bin/retrytrace.js --baseline examples/before.jsonl examples/after.jsonl
```

The comparison finds one unchanged repeat in the second run. The agent ran `node --test` on [lines 21 and 27](examples/after.jsonl#L21-L27).

```text
                       Current    Baseline      Change
Tool calls                  14          24         -10
Same result                  1          11         -10
Errors                       1           3          -2
Same-result bytes           30         566        -536

Changed results: 2   Unknown repeats: 0   Missing results: 0
Session span: 66930 ms

Same results in the current session
  Line 27 matches line 21  (shell, 30 bytes)
```

Use `-` for stdin or `--json` for a structured report. To fail a check when the repeat count rises, add `--max-increase 0` with a baseline. Add `--strict` to flag parser warnings, missing results and unknown repeats. See the [CI guide](docs/ci.md) for thresholds and exit codes, and the [matching rules](docs/method.md) for limitations.

## Development

Run `node --test` to check the project. Run `node scripts/build.js` after changing the source to regenerate the HTML file and both preview cards.

[MIT license](LICENSE)
