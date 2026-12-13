# RetryTrace

**AI 编程助手反复调用同一个工具，结果变了吗？** 双击一个 HTML 文件，就能离线查看 Claude Code 和 Codex 的会话记录，找到每次重复调用对应的上一次调用，以及它们在原始日志里的行号。

**[下载 RetryTrace.html](https://github.com/Linjh0501/retrytrace/releases/latest/download/RetryTrace.html)** · [English](README.md) · [匹配规则](docs/method.md) · [CI 使用指南](docs/ci.md)

![Claude Code 示例共 24 次工具调用，其中 11 次重复调用的结果相同，3 次调用失败。弧线连接重复调用。](docs/preview.zh.svg)

## 先试试内置示例

双击下载好的 **RetryTrace.html**，或直接打开仓库根目录里的同名文件。整个页面在本机运行，无需启动服务器或提供 API 密钥，也不会发起外部请求。可以用[发布页](https://github.com/Linjh0501/retrytrace/releases/latest)提供的 SHA-256 校验下载文件。

默认打开的是一段模拟排错过程的[示例日志](examples/before.jsonl)。在调用图上选中 **#12**，点击详情里的 **← #7** 往回看。第 **4、7、12** 次调用跑的是同一个测试，三次都报了相同的错。第 **13** 次调用修改了代码，到了第 **15** 次，测试通过了。

- 绿色弧线代表工具、参数和结果都相同。蓝色表示工具和参数相同，结果有变化。虚线表示日志信息不足，无法判断。
- 红色菱形表示调用失败。连续出现相同的报错，可能同时计入「调用失败」和「结果相同」。
- 点击「对比示例」，把[另一段示例](examples/after.jsonl)与原始示例对比。调用总数从 **24 次降到 14 次**，结果相同的重复调用从 **11 次降到 1 次**。这是两段示例的统计结果。实际排查时，主动复核也可能得到相同结果。

## 查看自己的会话

1. 点击「打开 JSONL」，或直接拖入一个 UTF-8 编码的本地 JSONL 会话文件。浏览器版每个文件最大 **64 MiB**。
2. 选中一次调用查看详情。自己的日志默认隐藏原始工具名和参数预览，勾选「显示入参」后才会显示。内置示例默认显示。
3. 想对比两次运行，点击「添加基准」，再选一个较早的会话文件。RetryTrace 分别在每段会话内部匹配重复调用，再对比两段会话的统计结果。
4. 点击「导出」，保存展示最多 48 次调用的 SVG 卡片，或包含全部调用的 JSON 报告。两种格式都省略原始工具名、参数和输出，分享前仍请检查调用规律和元数据是否适合公开。

| 工具 | 常见日志路径 |
| --- | --- |
| Claude Code | `~/.claude/projects/<项目>/<会话>.jsonl` |
| Codex | `~/.codex/sessions/年/月/日/rollout-*.jsonl` |

**请勿上传真实日志，也不要把它们提交到 Git。** 查看私人会话时请避免共享屏幕。提交问题时，可以用[模拟日志](examples/codex.jsonl)复现。

## 命令行

准备好 Node.js 20 或更高版本，即可在仓库目录里直接运行，无需安装第三方依赖。

```sh
git clone https://github.com/Linjh0501/retrytrace.git
cd retrytrace
node bin/retrytrace.js --demo
node bin/retrytrace.js --baseline examples/before.jsonl examples/after.jsonl
```

第二段示例里只有一次重复调用返回了相同结果。日志[第 21 行和第 27 行](examples/after.jsonl#L21-L27)都执行了 `node --test`。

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

用 `-` 从标准输入读取日志，或加 `--json` 输出结构化报告。指定基准文件后，加上 `--max-increase 0`，就能在结果相同的重复调用次数增加时让检查失败。加上 `--strict`，出现解析警告、结果缺失或无法判断的重复调用时，检查也会失败。阈值和退出码详见 [CI 使用指南](docs/ci.md)，算法和限制见[匹配规则](docs/method.md)。

## 开发

运行 `node --test` 执行测试。修改源码后，运行 `node scripts/build.js` 重新生成 HTML 文件和两张预览图。

[MIT 许可证](LICENSE)
