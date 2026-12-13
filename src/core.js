// No DOM, filesystem or network access. Both the browser and CLI use this parser.
const RetryTrace = (() => {
  'use strict'

  const encoder = new TextEncoder()
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  const isId = value => typeof value === 'string' && value.trim().length > 0

  // Ignore JSON object key order, but preserve arrays, types and every character
  // of a command. A raw patch is a string even if it looks like JSON.
  function canonical(value, depth = 0) {
    if (depth > 128 || (typeof value === 'number' && !Number.isFinite(value))) {
      throw new RangeError('Unsupported JSON value')
    }
    if (Array.isArray(value)) {
      return '[' + value.map(item => canonical(item, depth + 1)).join(',') + ']'
    }
    if (isObject(value)) {
      return '{' + Object.keys(value).sort().map(key =>
        JSON.stringify(key) + ':' + canonical(value[key], depth + 1)
      ).join(',') + '}'
    }
    return JSON.stringify(value)
  }

  function parseOrKeep(value) {
    if (typeof value !== 'string') return value
    try { return JSON.parse(value) } catch { return value }
  }

  function kindOf(name) {
    if (/^(read|read_file|list_dir|ls|view_image|notebookread)$/i.test(name)) return 'read'
    if (/^(glob|grep|grep_files|search|web_search|websearch|webfetch|toolsearch)$/i.test(name)) return 'search'
    if (/^(write|write_file|edit|edit_file|multiedit|notebookedit|apply_patch)$/i.test(name)) return 'edit'
    if (/^(bash|powershell|shell|shell_command|exec_command|write_stdin)$/i.test(name)) return 'shell'
    return 'other'
  }

  function preview(input) {
    let text
    if (typeof input === 'string') {
      text = /^\*\*\* (?:Update|Add|Delete) File: (.+)$/m.exec(input)?.[1] ?? input
    } else if (isObject(input)) {
      const cmd = input.cmd ?? input.command
      if (Array.isArray(cmd) && cmd.every(part => typeof part === 'string')) text = cmd.join(' ')
      else text = [cmd, input.file_path, input.pattern, input.query, input.url, input.path, input.description]
        .find(value => typeof value === 'string')
    }
    text = (text ?? canonical(input) ?? '').slice(0, 1024)
      .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
      .replace(/[\s\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim()
    if (text.length <= 200) return text
    return text.slice(0, 199).replace(/[\ud800-\udbff]$/, '') + '…'
  }

  function truncated(value, depth = 0) {
    if (depth > 128) throw new RangeError('Unsupported JSON value')
    if (Array.isArray(value)) return value.some(item => truncated(item, depth + 1))
    if (isObject(value)) return value.truncated === true || value.is_truncated === true ||
      value.isTruncated === true || (typeof value.text === 'string' && truncated(value.text))
    // Only the final digit is needed. Keep every alternative bounded even on
    // megabytes of numeric output, including a count adjacent to other text.
    return typeof value === 'string' &&
      /<persisted-output>|\d (?:tokens?|characters?|chars?|bytes?|lines?) truncated\b|\boutput (?:was )?truncated\b|\[truncated\]|\[\.\.\. truncated/i.test(value)
  }

  // Restrict normalization to the Codex envelope. A timing line printed by the
  // command itself must still participate in comparisons.
  function codexOutput(payload) {
    let body = payload.output
    let partial = truncated(payload) || truncated(body)
    let failed = payload.success === false || payload.is_error === true || payload.status === 'failed'
    let code, wallMs
    const plainPart = part => part?.type === 'input_text' && typeof part.text === 'string' && Object.keys(part).length === 2
    const first = Array.isArray(body) && plainPart(body[0]) ? body[0].text : body
    if (payload.type === 'custom_tool_call_output' && typeof first === 'string') {
      failed ||= /^Script failed(?:\r?\n|$)/.test(first)
      partial ||= /^Script running with cell ID /.test(first)
      const script = /^Script (?:completed|failed)\r?\nWall time:? (\d+(?:\.\d+)?) seconds?\r?\nOutput:[ \t]*(?:\r?\n|$)/.exec(first)
      if (script) {
        wallMs = Math.round(Number(script[1]) * 1000)
        const tail = first.slice(script[0].length)
        const parts = Array.isArray(body) ? body.slice(1) : []
        if (tail) parts.unshift({ type: 'input_text', text: tail })
        body = parts.length === 0 ? '' : parts.length === 1 && plainPart(parts[0]) ? parts[0].text : parts
        return { body, partial, failed, wallMs }
      }
    }
    if (Array.isArray(body) && body.length === 1 && plainPart(body[0])) body = body[0].text
    const envelope = typeof body === 'string' && body.trimStart().startsWith('{') ? parseOrKeep(body) : body
    if (isObject(envelope) && typeof envelope.output === 'string' && Number.isSafeInteger(envelope.metadata?.exit_code)) {
      code = envelope.metadata.exit_code
      const seconds = envelope.metadata.duration_seconds
      if (Number.isFinite(seconds) && seconds >= 0) wallMs = Math.round(seconds * 1000)
      partial ||= truncated(envelope) || truncated(envelope.metadata) || truncated(envelope.output)
      if (Object.keys(envelope).every(key => ['output', 'metadata'].includes(key)) &&
          Object.keys(envelope.metadata).every(key => ['exit_code', 'duration_seconds'].includes(key))) {
        body = envelope.output
      }
    } else if (typeof body === 'string') {
      const head = body.slice(0, 1024)
      const header = /^((?:(?:Chunk ID: [\w-]+|Wall time: [\d.]+ seconds?|Process exited with code -?\d+|Process running with session ID [\w-]+|Exit code: -?\d+|Original token count: \d+|Total output lines: \d+)[ \t]*\r?\n){1,7})Output:[ \t]*(?:\r?\n|$)/.exec(head)
      const meta = header?.[1] ?? head.split('\n', 1)[0]
      const exits = meta.matchAll(/^(?:Process exited with code |Exit code: )(-?\d+)[ \t]*\r?$/gm)
      for (const exit of exits) {
        const n = Number(exit[1])
        if (!Number.isSafeInteger(n) || (code != null && code !== n)) return { body, conflict: true }
        code = n
      }
      if (header && (code != null || /^(?:Wall time|Chunk ID|Process running)/m.test(meta))) {
        const wall = /^Wall time: (\d+(?:\.\d+)?) seconds?/m.exec(meta)
        if (wall) wallMs = Math.round(Number(wall[1]) * 1000)
        partial ||= /^Process running with session ID /m.test(meta)
        body = body.slice(header[0].length)
      }
    }
    failed ||= typeof body === 'string' && code == null &&
      /^(?:apply_patch verification failed:|failed to parse function arguments:|error executing tool:)/i.test(body)
    return { body, partial, failed, code, wallMs }
  }

  function analyze(text) {
    if (typeof text !== 'string') throw new TypeError('Expected JSONL text.')
    const calls = []
    const records = new Map()
    const scopes = new Map()
    const ordered = []
    const warnings = []
    const sources = new Set()
    let session = scopeFor('Codex', ''), start = null, end = null, damaged = 0, conflicts = 0, noId = 0

    // Keep each session label once, even on a row with many parallel blocks.
    function scopeFor(...parts) {
      const key = JSON.stringify(parts)
      if (!scopes.has(key)) scopes.set(key, scopes.size)
      return scopes.get(key)
    }

    // Join by ID, never by proximity. Some tools finish in reverse order, and
    // Codex may emit an extra command-end event for an existing response item.
    function record(scope, id) {
      if (!isId(id)) { noId++; return {} }
      const key = JSON.stringify([scope, id])
      if (!records.has(key)) records.set(key, {})
      return records.get(key)
    }

    function addCall(scope, source, id, name, input, line, time, type, namespace) {
      if (!isId(name)) { damaged++; return }
      const signature = input == null ? null : JSON.stringify([scope, type, namespace, name, canonical(input)])
      const entry = record(scope, id)
      if (entry.call) {
        if (entry.signature !== signature || entry.call.tool !== name) entry.conflict = true
        return
      }
      sources.add(source)
      const call = { index: calls.length + 1, line, tool: name, detail: preview(input), kind: kindOf(name) }
      Object.assign(entry, { call, signature, time })
      calls.push(call)
      ordered.push(entry)
    }

    function addResult(scope, id, result, time, slot = 'result') {
      const entry = record(scope, id)
      if (!isId(id) || result.body == null) return
      if (result.conflict) entry.conflict = true
      const content = typeof result.body === 'string' ? result.body : canonical(result.body)
      const format = typeof result.body
      const old = entry[slot]
      if (old) {
        if (old.content !== content || old.format !== format || old.failed !== result.failed ||
            old.code !== result.code) entry.conflict = true
        old.partial ||= result.partial
        return
      }
      entry[slot] = { content, format, time, failed: result.failed, code: result.code,
        partial: result.partial, wallMs: result.wallMs }
    }

    function readRow(row, line) {
      if (!isObject(row)) { damaged++; return }
      const time = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN
      if (Number.isFinite(time)) {
        if (start === null) start = time
        else end = time
      }
      const p = row.payload
      if (row.type === 'session_meta') {
        session = scopeFor('Codex', isId(p?.id) ? p.id : line)
      } else if (row.type === 'response_item' || row.type === 'event_msg') {
        if (!isObject(p)) { damaged++; return }
        const id = row.session_id ?? row.sessionId ?? p.session_id
        if (id != null && !isId(id)) { damaged++; return }
        const scope = id == null ? session : scopeFor('Codex', id)
        if (row.type === 'event_msg') {
          if (p.type === 'exec_command_end') {
            const entry = record(scope, p.call_id)
            if (!Number.isSafeInteger(p.exit_code)) { damaged++; return }
            if (entry.exit != null && entry.exit !== p.exit_code) entry.conflict = true
            entry.exit = p.exit_code
            // Command-end text is only a fallback. The model-visible output
            // can legitimately be shorter than the captured command output.
            if (isId(p.call_id) && typeof p.aggregated_output === 'string') {
              addResult(scope, p.call_id, {
                body: p.aggregated_output, code: p.exit_code,
                partial: truncated(p) || truncated(p.aggregated_output)
              }, time, 'fallback')
            }
          }
        } else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
          const input = p.type === 'function_call' ? parseOrKeep(p.arguments) : p.input
          addCall(scope, 'Codex', p.call_id, p.name, input, line, time, p.type, p.namespace)
        } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
          addResult(scope, p.call_id, codexOutput(p), time)
        }
      } else if (row.type === 'assistant' || row.type === 'user') {
        if (!Array.isArray(row.message?.content)) return
        const id = row.sessionId ?? row.session_id
        if ((id != null && !isId(id)) || (row.agentId != null && !isId(row.agentId))) { damaged++; return }
        const scope = scopeFor('Claude Code', id ?? '', row.agentId ?? '')
        const partial = row.type === 'user' && truncated(row.toolUseResult)
        for (const block of row.message.content) {
          if (row.type === 'assistant' && block?.type === 'tool_use') {
            addCall(scope, 'Claude Code', block.id, block.name, block.input, line, time, block.type)
          } else if (row.type === 'user' && block?.type === 'tool_result') {
            addResult(scope, block.tool_use_id, {
              body: block.content, failed: block.is_error === true,
              partial: partial || truncated(block) || truncated(block.content)
            }, time)
          }
        }
      }
    }

    let line = 0
    for (const raw of text.split('\n')) {
      line++
      const value = raw.trim()
      if (!value) continue
      try {
        readRow(JSON.parse(value), line)
      } catch (error) {
        if (!(error instanceof SyntaxError || error instanceof RangeError)) throw error
        damaged++
      }
    }
    if (!calls.length) throw new Error('No supported tool calls found. Choose a Claude Code or Codex session JSONL file.')

    const summary = { total: calls.length, same: 0, changed: 0, unknown: 0, errors: 0, missing: 0,
      sameBytes: 0, elapsedMs: end !== null && end >= start ? end - start : null }
    const last = new Map()
    for (const entry of ordered) {
      entry.result ??= entry.fallback
      const { call, signature, result, exit, time } = entry
      const conflict = entry.conflict || (exit != null && result?.code != null && exit !== result.code) ||
        (result?.failed && (exit ?? result.code) === 0)
      if (conflict) conflicts++
      const code = exit ?? result?.code
      if (!result || conflict) call.status = 'missing'
      else call.status = result.failed || (code != null && code !== 0) ? 'error' : 'ok'
      if (call.status === 'missing') summary.missing++
      if (call.status === 'error') summary.errors++
      call.bytes = result && !conflict ? encoder.encode(result.content).length : 0
      const delta = result?.time - time
      call.ms = conflict ? null : Number.isSafeInteger(delta) && delta >= 0 ? delta :
        Number.isSafeInteger(result?.wallMs) ? result.wallMs : null
      const before = last.get(signature)
      call.previous = before?.call.index ?? null
      call.repeat = 'first'
      if (before) {
        if (call.status === 'missing' || before.call.status === 'missing' || result.partial || before.result.partial) {
          call.repeat = 'unknown'
        } else if (call.status === before.call.status && result.format === before.result.format &&
            code === (before.exit ?? before.result.code) && result.content === before.result.content) {
          call.repeat = 'same'
          summary.sameBytes += call.bytes
        } else {
          call.repeat = 'changed'
        }
        summary[call.repeat]++
      }
      if (signature !== null) last.set(signature, entry)
    }
    if (damaged) warnings.push(`Skipped ${damaged} malformed or unsupported record(s).`)
    if (noId) warnings.push(`Could not pair ${noId} record(s) without a usable tool ID.`)
    if (conflicts) warnings.push(`Conflicting records for ${conflicts} tool call(s). Results marked missing.`)
    return { source: sources.size === 1 ? sources.values().next().value : 'Mixed', calls, summary, warnings }
  }

  // This is an allowlist, not a copy with sensitive properties deleted. Treat
  // even enum fields as untrusted so custom names never become report labels.
  function report(run) {
    if (!isObject(run) || !isObject(run.summary) || !Array.isArray(run.warnings) ||
        !Array.isArray(run.calls) || !run.calls.every(isObject)) {
      throw new TypeError('Expected a RetryTrace analysis.')
    }
    const count = (value, fallback = 0) => Number.isSafeInteger(value) && value >= 0 ? value : fallback
    const choice = (value, options, fallback) => options.includes(value) ? value : fallback
    const s = run.summary
    return {
      source: choice(run.source, ['Codex', 'Claude Code'], 'Mixed'),
      summary: {
        total: count(s.total), same: count(s.same), changed: count(s.changed), unknown: count(s.unknown),
        errors: count(s.errors), missing: count(s.missing), sameBytes: count(s.sameBytes),
        elapsedMs: count(s.elapsedMs, null)
      },
      calls: Array.from(run.calls, c => ({
        index: count(c.index),
        kind: choice(c.kind, ['read', 'search', 'edit', 'shell'], 'other'),
        status: choice(c.status, ['ok', 'error'], 'missing'),
        repeat: choice(c.repeat, ['first', 'same', 'changed'], 'unknown'),
        previous: count(c.previous, null), bytes: count(c.bytes), ms: count(c.ms, null), line: count(c.line)
      })),
      warningCount: count(run.warnings.length)
    }
  }

  return { analyze, report }
})()

if (typeof module !== 'undefined') module.exports = RetryTrace
