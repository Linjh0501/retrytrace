// Interactive state lives in this tab only. Never put log content into markup.
;(() => {
  'use strict'
  const $ = id => document.getElementById(id)
  const t = (en, cn) => zh ? cn : en
  const fmt = n => n.toLocaleString('en-US')
  const delta = n => (n > 0 ? '+' : '') + fmt(n)
  const size = n => n < 1024 ? n + ' B' : n < 1048576 ?
    (n / 1024).toFixed(1) + ' KiB' : (n / 1048576).toFixed(1) + ' MiB'
  const duration = n => n == null ? '—' : n < 1000 ? n + ' ms' : (n / 1000).toFixed(1) + ' s'
  const pageSize = 8
  let zh = navigator.language.toLowerCase().startsWith('zh')
  let current, baseline, selected, filter, page, demo, loading = 0, adding = false
  function el(tag, text, cls) {
    const node = document.createElement(tag)
    if (cls) node.className = cls
    if (text !== undefined) node.textContent = text
    return node
  }
  function button(text, fn, cls, disabled = false) {
    const b = el('button', text, cls)
    b.onclick = fn
    b.disabled = disabled
    return b
  }
  function label(key) {
    return ({
      all:t('All','全部'), first:t('First','首次'), same:t('Same','相同'), changed:t('Changed','变化'),
      unknown:t('Unknown','未知'), error:t('Errors','错误'), missing:t('Missing','缺失'),
      read:t('Read','读取'), edit:t('Edit','编辑'), shell:t('Shell','命令'), search:t('Search','搜索'),
      other:t('Other tool','其他工具')
    })[key]
  }
  function name(c) {
    return $('reveal').checked ? c.tool.slice(0,80) : label(c.kind)
  }
  function reset(run, base, isDemo) {
    current = run
    baseline = base
    demo = isDemo
    $('notice').hidden = true
    $('reveal').checked = demo
    filter = 'all'
    select((run.calls.find(c => c.repeat === 'same') || run.calls[0]).index)
  }
  function getExample(compare) {
    ++loading
    const before = RetryTrace.analyze(examples[0])
    if (compare) reset(RetryTrace.analyze(examples[1]), before, true)
    else reset(before, null, true)
  }
  function showStatus(message) {
    $('notice').textContent = message
    $('notice').hidden = false
  }
  function promptFile(asBaseline) {
    adding = asBaseline
    $('file').value = ''
    $('file').click()
  }
  async function load(files, asBaseline) {
    const ticket = ++loading
    if (files.length !== 1) return showStatus(t('Choose one session at a time.', '请一次选择一个会话文件。'))
    const file = files[0]
    if (file.size > 64 * 1024 * 1024) return showStatus(t('Choose a file up to 64 MiB.', '文件大小上限为 64 MiB。'))
    showStatus(t('Reading locally…', '正在本机读取…'))
    try {
      const bytes = await file.arrayBuffer()
      if (ticket !== loading) return
      const run = RetryTrace.analyze(new TextDecoder('utf-8', {fatal:true}).decode(bytes))
      if (asBaseline) {
        baseline = run
        $('notice').hidden = true
        render()
      } else reset(run, null, false)
    } catch {
      if (ticket === loading) showStatus(t('Could not load a session. Choose UTF-8 Claude Code or Codex JSONL with tool calls. The previous view is unchanged.',
        '未能载入，请选择含工具调用的 Claude Code 或 Codex UTF-8 JSONL。当前视图保持不变。'))
    }
  }
  function overview() {
    const s = current.summary
    const provider = current.source === 'Mixed' ? t('Mixed','混合来源') : current.source
    const source = $('source')
    source.replaceChildren()
    if (demo) source.append(el('span', t('Demo','示例'), 'tag'))
    source.append(provider + '  /  ' + t('Session inspector','会话分析'))
    $('headline').textContent = t(fmt(s.same) + (s.same === 1 ? ' repeat returned the same result' : ' repeats returned the same result'),
      '有 ' + fmt(s.same) + ' 次重复调用返回了相同的结果')
    $('caption').textContent = demo ? t('Explore the sample, or drop a Claude Code or Codex .jsonl file here.', '查看合成示例，或将 Claude Code、Codex 的 .jsonl 文件拖到这里。') :
      t('Each arc links the same tool and inputs. Select a dot to inspect the result.',
        '弧线连接工具和入参相同的两次调用。点击圆点查看详情。')
    $('compare').textContent = demo ? (baseline ? t('Original demo','原始示例') : t('Compare demo','对比示例')) :
      (baseline ? t('Replace baseline','更换基准') : t('Add baseline','添加基准'))
    const bar = $('compareBar')
    bar.hidden = !baseline
    bar.replaceChildren()
    if (baseline) {
      const b = baseline.summary
      const controls = el('div', undefined, 'tools')
      controls.append(button(t('Swap','交换'), () => reset(baseline, current, demo), 'small'))
      controls.append(button(t('Clear comparison','取消对比'), () => {
        if (demo) getExample(false)
        else { baseline = null; render() }
      }, 'small'))
      bar.append(el('b', t('Baseline → current','基准 → 当前') + ' · ' + baseline.source + ' → ' + current.source +
        '  /  ' + label('same') + ' ' + fmt(b.same) + ' → ' + fmt(s.same)), controls)
    }
    const warnings = $('warnings')
    warnings.replaceChildren()
    for (const [run, title] of [[current,t('Current','当前')],[baseline,t('Baseline','基准')]]) {
      if (run?.warnings.length) warnings.append(el('p', title + ' · ' + run.warnings.join(' ')))
      if (run?.summary.missing) warnings.append(el('p', title + ' · ' + t('Missing results','缺失结果') + ' ' + run.summary.missing))
    }
    warnings.hidden = !warnings.childElementCount
    const stats = $('summary')
    stats.replaceChildren()
    for (const [key, title] of [
      ['total',t('Tool calls','工具调用')], ['same',t('Same result','结果相同')],
      ['changed',t('Changed result','结果变化')], ['errors',t('Errors','调用错误')]]) {
      const box = el('div', undefined, 'metric')
      box.append(el('span', title), el('b', fmt(s[key])))
      if (baseline) box.append(el('small', t('vs baseline  ','相对基准  ') + delta(s[key] - baseline.summary[key])))
      stats.append(box)
    }
  }
  function drawMap() {
    const width = $('map').clientWidth
    const n = Math.max(6, Math.min(48, Math.floor((width - 24) / 21)))
    const offset = Math.floor((selected - 1) / n) * n
    const slice = current.calls.slice(offset, offset + n)
    // TraceGraph only emits fixed SVG primitives, numbers and enum labels.
    $('map').innerHTML = TraceGraph.map(slice, selected, width, zh)
    const nav = $('nav')
    nav.replaceChildren(el('span', '#' + (offset + 1) + ' – #' + (offset + slice.length) + ' / ' + current.calls.length))
    if (current.calls.length > n) {
      const group = el('div', undefined, 'tools')
      group.append(button(t('← Prev','← 上一组'), () => select(offset - n + 1), 'small', !offset),
        button(t('Next →','下一组 →'), () => select(offset + n + 1), 'small', offset + n >= current.calls.length))
      nav.append(group)
    } else nav.append(el('span', t('Select a dot to inspect','选择圆点查看详情')))
  }
  function matches(c, key) {
    return key === 'all' || c.repeat === key || c.status === key
  }
  function filtered() {
    return filter === 'all' ? current.calls : current.calls.filter(c => matches(c,filter))
  }
  function select(index, focus = '') {
    selected = index
    if (!matches(current.calls[index - 1], filter)) filter = 'all'
    page = Math.floor(filtered().findIndex(c => c.index === index) / pageSize)
    render()
    if (focus) $(focus).querySelector('[data-index="' + index + '"]')?.focus({preventScroll:true})
  }
  function callList() {
    const controls = $('filters')
    controls.replaceChildren()
    const s = current.summary
    for (const [key, value] of Object.entries({all:s.total,same:s.same,changed:s.changed,error:s.errors,unknown:s.unknown,missing:s.missing})) {
      if (!value && (key === 'unknown' || key === 'missing')) continue
      const b = button(label(key) + ' ' + fmt(value), () => {
        filter = key
        page = 0
        const first = filtered()[0]
        if (first) selected = first.index
        render()
        $('filters').querySelector('.active').focus({preventScroll:true})
      }, key === filter ? 'active' : '')
      b.setAttribute('aria-pressed', key === filter)
      controls.append(b)
    }
    const rows = $('rows')
    const list = filtered()
    rows.replaceChildren()
    for (const c of list.slice(page * pageSize, (page + 1) * pageSize)) {
      const row = button('', () => select(c.index, 'rows'), c.index === selected ? 'active' : '')
      row.setAttribute('aria-pressed', c.index === selected)
      row.dataset.index = c.index
      const tool = el('span', undefined, 'tool')
      tool.append(el('b', name(c)))
      if ($('reveal').checked) tool.append(el('code', c.detail))
      const state = c.status === 'missing' ? 'missing' : c.repeat
      const error = c.status === 'error'
      row.append(el('span', '#' + c.index, 'id'), tool,
        el('span', (error ? t('Error · ','错误 · ') : '') + label(state), 'pill ' + (error ? 'error' : state)),
        el('span', duration(c.ms), 'time'))
      rows.append(row)
    }
    if (!list.length) rows.append(el('p', t('No matching calls.','没有符合条件的调用。'), 'empty'))
    const pages = $('pages')
    pages.hidden = list.length <= pageSize
    pages.replaceChildren(button(t('Previous','上一页'), () => select(list[(page-1)*pageSize].index), 'small', !page),
      el('span', (page+1) + ' / ' + Math.ceil(list.length/pageSize)),
      button(t('Next','下一页'), () => select(list[(page+1)*pageSize].index), 'small', (page+1)*pageSize >= list.length))
  }
  function inspect() {
    const target = $('inspector')
    target.replaceChildren()
    const c = current.calls[selected - 1]
    if (!matches(c,filter)) {
      target.append(el('p', t('Select another filter to inspect calls.', '切换筛选条件查看调用。')))
      return
    }
    const prev = current.calls[c.previous - 1]
    const top = el('div', undefined, 'row')
    top.append(el('strong', '#' + c.index + ' · ' + name(c)),
      el('span', label(c.repeat), 'pill ' + c.repeat))
    target.append(top)
    if ($('reveal').checked) {
      const box = el('div', undefined, 'box')
      box.append(el('code', c.detail || t('No input preview','无入参预览')))
      target.append(box)
    }
    const line = t('Line ','行 ')
    target.append(el('span', line + c.line + ' · ' + (c.status === 'missing' ? label('missing') : size(c.bytes)) +
      ' · ' + duration(c.ms) + (c.status === 'error' ? t(' · Error',' · 错误') : ''), 'source'))
    if (prev) {
      target.append(button('← #' + prev.index + ' · ' + line + prev.line, () => select(prev.index, 'map'), 'small'))
    }
    const messages = {
      first:t('No earlier match for this tool and input.', '此前没有相同工具和入参的调用记录。'),
      same:t('The last call with these inputs returned the same recorded output and status.',
        '上一次使用这些参数调用同一工具时，记录的输出和状态都相同。'),
      changed:t('The output or status changed since the previous call. Check what happened between them.',
        '与上一次调用相比，输出或状态发生变化。可以检查两次调用之间的操作。'),
      unknown:t('Incomplete evidence. At least one result is missing, still running or marked as truncated.',
        '至少有一次返回结果缺失、尚未完成或标记为已截断，无法判断是否相同。')
    }
    target.append(el('p', messages[c.repeat]))
    if (c.repeat === 'same') {
      const tip = c.status === 'error' ? t('The error repeated. Look for a change in the failing condition before retrying.',
        '错误重复出现。再次尝试前，先检查导致失败的条件有没有变化。') :
        ['read','search'].includes(c.kind) ? t('Check for an intervening edit. If the source is stable, reuse the earlier result.',
          '看看两次调用之间是否有编辑。如果来源稳定，可以复用上次结果。') :
          t('Check for intentional polling or side effects before removing this step.',
            '先确认这一步是否在轮询或会产生副作用，再决定是否省略。')
      target.append(el('p', tip, 'note'))
    }
    const s = current.summary
    target.append(el('p', t('Repeated output in this run','本次会话的重复输出') + ' · ' + size(s.sameBytes), 'note'))
  }
  function render() {
    document.documentElement.lang = zh ? 'zh-CN' : 'en'
    $('lang').textContent = zh ? 'EN' : '中文'
    document.querySelectorAll('[data-i]').forEach(node => {
      node.textContent = t(...node.dataset.i.split('|'))
    })
    overview()
    drawMap()
    callList()
    inspect()
  }
  function dialog(title, lines, buttons) {
    const body = $('dialogBody')
    const actions = el('div',undefined,'tools')
    body.replaceChildren(el('h2',title))
    for (const line of lines) body.append(el('p',line))
    for (const [text,fn] of buttons) actions.append(button(text, () => {
      $('modal').close()
      fn()
    }, actions.childElementCount ? 'secondary' : 'primary'))
    body.append(actions)
    $('modal').showModal()
  }
  function guide() {
    dialog(t('Read a session','如何查看会话'), [
      t('Open or drop one UTF-8 JSONL file up to 64 MiB. Add a baseline to compare counts. Opening a new file clears the comparison.',
        '打开或拖入单个 UTF-8 JSONL 文件，最大 64 MiB。添加基准即可比较次数。打开新文件会清空之前的对比。'),
      'Claude Code · ~/.claude/projects/…/*.jsonl',
      'Codex · ~/.codex/sessions/…/rollout-*.jsonl',
      t('Each arc points from the previous matching input to the next. A green arc means the recorded output and status match. A red diamond marks a failure, which can also be a repeat.',
        '每条弧线连接入参相同的前后两次调用。绿线表示输出和状态相同。红色菱形表示错误，错误也可能重复。'),
      t('All processing stays in this tab. Raw inputs can contain secrets. Keep Show inputs off when sharing your screen. Use the example button to clear the session.',
        '分析仅在本页进行。入参可能包含敏感信息，共享屏幕时请关闭显示入参。载入示例可清空当前会话。')
    ], [[t('Open JSONL','打开 JSONL'), () => promptFile(false)],
        [t('Load example','载入示例'), () => getExample(false)]])
  }
  function download(name, type, data) {
    const link = el('a')
    link.download = name
    link.href = URL.createObjectURL(new Blob([data], {type}))
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }
  function share() {
    const run = RetryTrace.report(current)
    const base = baseline ? RetryTrace.report(baseline) : null
    dialog(t('Export a report','导出分析报告'), [
      t('Neither format includes file names, tool names, arguments, prompts or output text.',
        '两种格式都不包含文件名、工具名、入参、提示词或输出原文。'),
      t('SVG shows counts and up to 48 calls. JSON includes all call positions, categories, timings and byte sizes. Review metadata before sharing.',
        'SVG 包含汇总和最多 48 次调用。JSON 还包括所有调用位置、类别、耗时和字节数。分享前请检查这些信息。')
    ], [
      [t('Save SVG card','保存 SVG 卡片'), () =>
        download('retrytrace-card.svg','image/svg+xml',TraceGraph.card(run,base,zh))],
      [t('Save JSON','保存 JSON'), () => {
        const diff = base ? Object.fromEntries(['total','same','errors','sameBytes']
          .map(k => [k,run.summary[k] - base.summary[k]])) : null
        const report = {version:1,current:run,baseline:base,delta:diff,violations:[]}
        download('retrytrace-report.json','application/json',JSON.stringify(report,null,2))
      }]
    ])
  }
  $('lang').onclick = () => { zh = !zh; render() }
  $('info').onclick = guide
  $('open').onclick = () => promptFile(false)
  $('file').onchange = event => {
    const chosen = Array.from(event.target.files)
    event.target.value = ''
    return load(chosen, adding)
  }
  $('reset').onclick = () => getExample(false)
  $('share').onclick = share
  $('compare').onclick = () => demo ? getExample(!baseline) : promptFile(true)
  $('reveal').onchange = () => { callList(); inspect() }
  function activateDot(event) {
    const point = event.target.closest('[data-index]')
    if (point) select(Number(point.dataset.index), 'map')
  }
  $('map').onclick = activateDot
  $('map').onkeydown = event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      activateDot(event)
    }
  }
  window.addEventListener('dragover', e => {
    e.preventDefault()
    if (!$('modal').open && e.dataTransfer.types.includes('Files')) $('drop').hidden = false
  })
  window.addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop').hidden = true })
  window.addEventListener('drop', e => {
    e.preventDefault()
    $('drop').hidden = true
    if (!$('modal').open && e.dataTransfer.files.length) load(e.dataTransfer.files,false)
  })
  getExample(false)
  new ResizeObserver(drawMap).observe($('map'))
})()
