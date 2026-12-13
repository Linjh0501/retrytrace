// SVG fields come from numbers or fixed labels. An interactive map can receive
// full calls without ever serializing their raw tool names, inputs or outputs.
const TraceGraph = (() => {
  'use strict'

  const bg = '#14191e', ink = '#f2f5f7', muted = '#a6b3be'
  const lime = '#c0f66b', blue = '#76d7ff', red = '#ff8277', gray = '#8b99a5'
  const font = 'Inter, Segoe UI, Arial, PingFang SC, Microsoft YaHei, sans-serif'
  const mono = 'SFMono-Regular, Consolas, Liberation Mono, monospace'
  const count = n => Number.isSafeInteger(n) && n >= 0 ? n : 0
  const round = n => Math.round(n * 100) / 100
  const color = state => state === 'same' ? lime : state === 'changed' ? blue : gray
  const diamond = (x, y, r) => `<path d="M${x} ${round(y - r)}l${r} ${r} -${r} ${r} -${r} -${r}Z" fill="${red}"/>`

  // Two cubic segments approximate a half ellipse. Flatten long arcs so a
  // distant repeat and a pair of adjacent calls both fit the same plot.
  function arc(start, end, y) {
    const mid = (start + end) / 2
    const height = 124 * (1 - Math.exp(-(end - start) / 186)) + 5
    const top = round(y - height), c = round(y - height * 0.5523)
    const dx = 0.5523 * (end - start) / 2
    return `M${start} ${y}C${start} ${c} ${round(mid - dx)} ${top} ${round(mid)} ${top}S${end} ${c} ${end} ${y}`
  }

  function plot(calls, selected, width, zh, interactive) {
    if (!calls.length) return ''
    const y = 144, n = calls.length
    const digits = String(count(calls[n - 1].index)).length
    const margin = Math.max(24, 5 * (digits + 1))
    const gap = n === 1 ? width : (width - 2 * margin) / (n - 1)
    const x = i => n === 1 ? width / 2 : round(margin + i * gap)
    const positions = new Map(calls.map((call, i) => [count(call.index), x(i)]))
    const labels = Math.ceil((26 + digits * 8) / gap)
    const radius = Math.min(4.7, gap * 0.34)
    const grid = [], links = [], active = [], points = []
    for (let i = 0; i < n; i++) {
      const call = calls[i], id = count(call.index), prior = count(call.previous)
      const cx = x(i), on = id === selected, error = call.status === 'error'
      const hue = color(call.repeat)
      const label = i === n - 1 || (i % labels === 0 && n - 1 - i >= labels)
      if (label || gap > 15) {
        grid.push(`<path d="M${cx} 12V${y}" stroke="#35404a" stroke-linecap="round" stroke-dasharray="1 6"/>`)
      }
      if (prior && prior < id) {
        const offscreen = !positions.has(prior)
        const start = offscreen ? 6 : positions.get(prior)
        const path = arc(start, cx, y)
        const dash = call.repeat === 'unknown' ? ' stroke-dasharray="4 5"' : ''
        const layer = on ? active : links
        if (on) layer.push(`<path d="${path}Z" fill="${hue}" opacity=".065"/>`)
        layer.push(`<path d="${path}" fill="none" stroke="${hue}" stroke-width="${on ? 3 : 2}" opacity="${on || !selected ? 1 : 0.69}"${dash}/>`)
        if (offscreen) {
          layer.push(`<path d="M8 ${y - 6}l-6 6 6 6" stroke="${hue}" fill="none" stroke-width="2"/>`)
        }
      }
      const fill = error ? red : hue
      const badge = error ? diamond(cx, y, round(radius + 1)) :
        `<circle cx="${cx}" cy="${y}" r="${round(radius)}" fill="${call.status === 'missing' ? bg : fill}" stroke="${fill}" stroke-width="1.4"/>`
      const ring = on ? `<circle cx="${cx}" cy="${y}" r="10" fill="none" stroke="${fill}" stroke-width="1.5"/>` : ''
      const tick = !label ? '' : `<text x="${cx}" y="173" fill="${on ? ink : muted}" font-family="${mono}" font-size="12" text-anchor="middle">#${id}</text>`
      if (!interactive) {
        points.push(badge + tick)
        continue
      }
      const status = error ? (zh ? '失败' : 'Error') : call.status === 'missing' ? (zh ? '结果缺失' : 'Missing result') : ''
      const repeat = call.repeat === 'same' ? (zh ? '结果相同' : 'Same result') :
        call.repeat === 'changed' ? (zh ? '结果变化' : 'Changed result') :
        prior ? (zh ? '无法判断' : 'Unknown result') : (zh ? '首次调用' : 'First call')
      const title = [prior ? `#${prior} → #${id}` : `#${id}`, repeat, status].filter(Boolean).join(' · ')
      const hit = Math.min(gap, 48)
      points.push(`<g data-index="${id}" role="button" tabindex="0" aria-label="${title}" aria-pressed="${on}" cursor="pointer"><title>${title}</title>` +
        ring + badge + tick + `<rect x="${round(cx - hit / 2)}" y="112" width="${round(hit)}" height="70" fill="transparent"/></g>`)
    }
    return grid.join('') + `<path d="M6 ${y}H${width - 6}" stroke="#45505a"/>` +
      links.join('') + active.join('') + points.join('')
  }

  function map(calls, selected, width = 1060, zh = false) {
    const w = Number.isFinite(width) ? Math.max(Math.round(width), 200) : 1060
    const label = zh ? '工具调用顺序' : 'Tool call sequence'
    return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="184" viewBox="0 0 ${w} 184" aria-label="${label}" role="group">` +
      plot(calls, count(selected), w, zh, true) + '</svg>'
  }

  // Earliest maximum-density window. Totals always refer to the entire run.
  function sample(calls) {
    let start = 0, best = -1, score = 0
    for (let i = 0; i < calls.length; i++) {
      if (calls[i].repeat === 'same') score++
      if (i >= 48 && calls[i - 48].repeat === 'same') score--
      if (i >= 47 && score > best) {
        start = i - 47
        best = score
      }
    }
    return calls.slice(start, start + 48)
  }

  function card(run, baseline = null, zh = false) {
    const { summary, source } = run
    const total = count(summary.total), same = count(summary.same)
    const delta = baseline ? same - count(baseline.summary.same) : 0
    const provider = source === 'Codex' || source === 'Claude Code' ? source : (zh ? '混合来源' : 'Mixed')
    const calls = sample(run.calls)
    const range = calls.length ? `#${count(calls[0].index)} – #${count(calls[calls.length - 1].index)}` : '—'
    const text = (x, y, body, size, fill = ink, weight = 500, anchor = 'start') =>
      `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${body}</text>`
    function metric(x, label, value, fill) {
      const display = typeof value === 'number' ? value.toLocaleString('en-US') : value
      const size = Math.min(76, Math.floor(382 / display.length))
      return text(x, 158, label, 20, muted) + text(x - 2, 234, display, size, fill, 650)
    }
    const last = baseline
      ? metric(898, zh ? '相同结果较基准变化' : 'Same vs baseline', (delta > 0 ? '+' : '') + delta.toLocaleString('en-US'), delta > 0 ? red : delta < 0 ? lime : ink)
      : metric(898, zh ? '相同结果占比' : 'Same / all calls', total ? Math.round(1000 * same / total) / 10 + '%' : '—', ink)
    function key(x, label, hue, link = false) {
      const dash = hue === gray ? ' stroke-dasharray="4 3"' : ''
      const shape = link ? `<path d="M${x - 10} 317a10 10 0 0 1 20 0" fill="none" stroke="${hue}" stroke-width="2.4"${dash}/>` :
        hue === red ? diamond(x, 311, 6) : `<circle cx="${x}" cy="311" r="5" fill="${hue}"/>`
      return shape + text(x + 19, 317, label, 17, ink)
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" font-family="${font}" role="img">
<title>RetryTrace · ${provider} · ${same} / ${total} ${zh ? '次调用返回相同结果' : 'calls returned the same result'}</title>
<rect width="1200" height="630" rx="26" fill="${bg}"/>
<g transform="translate(56 36) scale(1.16)"><rect width="36" height="36" rx="9" fill="${lime}"/><path d="M6 24a12 12 0 0 1 24 0M11 24a7 7 0 0 1 14 0M16 24a2 2 0 0 1 4 0" stroke="${bg}" stroke-width="2.6" stroke-linecap="round" fill="none"/></g>
${text(112, 68, 'RetryTrace', 32, ink, 700)}
${text(1144, 66, provider + (zh ? '   /   会话分析' : '   /   Session report'), 22, muted, 500, 'end')}
<path d="M56 108H1144M56 272H1144M56 538H1144" stroke="#35404a"/>
${metric(56, zh ? '相同结果' : 'Same result', same, lime)}
${metric(336, zh ? '工具调用总数' : 'Total tool calls', total, ink)}
${metric(617, zh ? '调用失败' : 'Errors', count(summary.errors), ink)}
${last}
${text(56, 318, (zh ? '调用顺序   ' : 'Call sequence   ') + range, 18, muted, 600)}
${key(475, zh ? '首次调用' : 'First call', gray)}
${key(598, zh ? '结果相同' : 'Same result', lime, true)}
${key(754, zh ? '结果变化' : 'Changed', blue, true)}
${key(896, zh ? '无法判断' : 'Unknown', gray, true)}
${key(1042, zh ? '失败' : 'Error', red)}
<g transform="translate(38 335)">${plot(calls, 0, 1124, zh, false)}</g>
${text(56, 591, 'github.com/Linjh0501/retrytrace', 20, ink, 600)}
${text(1144, 591, zh ? '弧线连接工具与参数相同的两次调用' : 'Arcs connect calls with the same tool and inputs.', 18, muted, 400, 'end')}
</svg>`
  }

  return { map, card }
})()

if (typeof module !== 'undefined') module.exports = TraceGraph
