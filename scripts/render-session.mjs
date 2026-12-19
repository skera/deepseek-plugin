#!/usr/bin/env node
/**
 * Render a DSH session log (session.v4.jsonl) as one SVG process picture per
 * turn: question -> step cards (goal, thinking, tools) -> answer.
 *
 *   node scripts/render-session.mjs --log <session.jsonl> --out <dir>
 *
 * The log can be decompressed from session.v4.jsonl.zstd with `zstd -dc`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
const value = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const logPath = value('log', '/tmp/current-session.jsonl')
const outDir = value('out', '/Users/hejiangtao/deepseek/开发/think-graph-export')

const escape = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const flat = s => String(s || '').replace(/\s+/g, ' ').trim()
const units = s => [...String(s)].reduce((n, ch) => n + (/[\x00-\xff]/.test(ch) ? 0.56 : 1), 0)
function wrap(text, maxUnits, maxLines = 99) {
  const chars = [...flat(text)]
  const lines = []
  let line = ''
  let width = 0
  for (const ch of chars) {
    const w = /[\x00-\xff]/.test(ch) ? 0.56 : 1
    if (width + w > maxUnits && line) {
      lines.push(line)
      line = ''
      width = 0
      if (lines.length >= maxLines) break
    }
    line += ch
    width += w
  }
  if (line && lines.length < maxLines) lines.push(line)
  if (lines.length === maxLines && (lines.join('').length < chars.length)) {
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/\s+$/, '').slice(0, -1)}…`
  }
  return lines
}
function clip(text, maxUnits) {
  const s = flat(text)
  if (units(s) <= maxUnits) return s
  return wrap(s, maxUnits, 1)[0] || ''
}

const MARKERS = /需要|要解决|搞清楚|弄清|确认|确保|判断|是否|为了|希望|避免|保证|问题|排查|验证|目标|打算|准备/
const DISCOURSE = /^(?:好(?:的|吧)?|那么|接下来|现在|然后|我们|我来|我先|接着|所以|因此|不过|但是)[，,、：:\s]*/
const sentences = text => flat(String(text || '').replace(/[`*_>#]/g, ' '))
  .replace(/^\s*[-+*\d.、)）]+\s*/gm, '')
  .split(/(?<=[。！？!?；;])/u).map(s => s.trim()).filter(Boolean)
const tidy = s => s.replace(DISCOURSE, '').replace(/[吧呢啊呀]+$/u, '').trim()
function toolTarget(step) {
  // The first tool call with a readable argument, so a step without reasoning
  // still says which object it is about.
  for (const call of step.toolCalls) {
    let args = {}
    try { args = JSON.parse(call.args || '{}') } catch { args = {} }
    const pick = key => (typeof args[key] === 'string' ? args[key] : '')
    const path = pick('file_path') || pick('path')
    const base = path ? path.split('/').filter(Boolean).pop() || path : ''
    switch (call.name) {
      case 'read': return `弄清楚 ${base || '?'} 里有什么`
      case 'grep': return `确认 ${clip(pick('pattern'), 24) || '?'} 的用法`
      case 'glob': return `找出符合 ${clip(pick('pattern'), 24) || '?'} 的文件`
      case 'bash':
      case 'pwsh': return `看看 ${clip((pick('command') || '?').split('\\n')[0], 34)} 跑出来的结果`
      case 'web_search': return `查清 ${clip(Array.isArray(args.queries) ? args.queries.join(' / ') : pick('query'), 28) || '?'}`
      case 'web_fetch': return `搞清楚 ${clip(pick('url'), 32) || '?'} 在讲什么`
      case 'write':
      case 'edit':
      case 'apply_patch':
      case 'str_replace_editor': return `让 ${base || '?'} 达到需要的样子`
      case 'skill': return `把 ${pick('name') || '?'} 的做法弄对`
      case 'subagent':
      case 'subagent_fork':
      case 'spawn_teammate':
      case 'workflow': {
        const task = pick('prompt') || pick('task') || pick('description')
        return task ? `搞清「${clip(task, 28)}」` : '搞清需要深挖的那一块'
      }
      case 'present': return '把结果交到人手里'
      case 'todo_write': return '重新对齐这一轮要解决的问题'
      case 'plugin_manager': return '让插件变更生效'
      case 'ask_user_question': return '把选择确定下来'
      default: return `处理 ${call.name} 这一侧的问题`
    }
  }
  return ''
}
function goalOf(step) {
  const thought = step.thinking
  if (step.answer) return '给出最终答复'
  for (const s of sentences(thought)) {
    if (!MARKERS.test(s)) continue
    return clip(tidy(s.replace(/[。．.,，;；:：\s]+$/, '')), 52)
  }
  const first = sentences(thought)[0]
  if (first) return clip(tidy(first.replace(/[。．.,;；:：\s]+$/, '')), 52)
  return clip(toolTarget(step) || '推进一步判断', 52)
}

// ---- read and group the log ------------------------------------------------
const file = readFileSync(logPath, 'utf8').split('\n')
const turns = []
let current = null
const stepOf = new Map()
for (const line of file) {
  if (!line.trim()) continue
  let record
  try { record = JSON.parse(line) } catch { continue }
  const data = record.data || {}
  if (record.type === 'turn/start') {
    current = { turn: data.turn, question: '', steps: [] }
    turns.push(current)
    continue
  }
  if (current === null) continue
  if (record.type === 'user/message' && (data.source || {}).kind === 'user' && !current.question) {
    current.question = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n')
    continue
  }
  if (record.type === 'assistant/message') {
    const key = `${data.turn}:${data.step}`
    let step = stepOf.get(key)
    if (!step) {
      step = { turn: data.turn, step: data.step, thinking: '', text: '', toolCalls: [], tools: [], answer: false }
      stepOf.set(key, step)
      const turn = turns.find(t => t.turn === data.turn)
      if (turn) turn.steps.push(step)
    }
    for (const block of (data.message || {}).content || []) {
      if (block.type === 'reasoning' || block.type === 'thinking') step.thinking += (step.thinking ? '\n' : '') + (block.text || '')
      else if (block.type === 'text') step.text += (step.text ? '\n' : '') + (block.text || '')
      else if (block.type === 'tool-call') {
        step.toolCalls.push({ id: block.id, name: block.name, args: block.arguments || '' })
        step.tools.push({ id: block.id, name: block.name, ok: null })
      }
    }
    continue
  }
  if (record.type === 'tool/result') {
    const callId = data.message?.toolCallId || data.toolCallId
    for (const step of stepOf.values()) {
      const tool = step.tools.find(t => t.id === callId)
      if (tool) tool.ok = !(data.message || {}).isError
    }
    continue
  }
}
for (const turn of turns) {
  for (const step of turn.steps) {
    step.answer = step.tools.length === 0 && step.text.trim() !== ''
    step.goal = goalOf(step)
  }
}

// ---- render -----------------------------------------------------------------
const CARD_W = 860
const PAD = 28
const COLORS = ['#eef4ff', '#eefaf1', '#fff6e8', '#f4efff', '#ffeff2', '#e9f8f8', '#f7f3ea', '#eff1fb']
const CARD_GAP = 34

function svgForTurn(turn) {
  const steps = turn.steps
  const shown = []
  const MAX = 26
  if (steps.length > MAX) {
    shown.push(...steps.slice(0, 12))
    shown.push({ omitted: steps.length - 24 })
    shown.push(...steps.slice(-12))
  } else shown.push(...steps)

  const titleLines = wrap(turn.question || '（无用户消息）', 54, 2)
  const headerH = 34 + titleLines.length * 22 + 14
  const cardHeights = shown.map(s => {
    if (s.omitted) return 46
    const thinkLines = wrap(s.thinking, 62, 2)
    return 34 + 20 + Math.max(1, thinkLines.length) * 20 + (s.tools.length ? 22 : 0) + 14
  })
  const height = PAD + headerH + cardHeights.reduce((a, b) => a + b + CARD_GAP, 0) + PAD
  const parts = []
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="916" height="${height}" viewBox="0 0 916 ${height}" font-family="-apple-system,'PingFang SC','Helvetica Neue',Arial,sans-serif">`)
  parts.push(`<rect width="916" height="${height}" fill="#f7f9fc"/>`)
  parts.push(`<rect x="${PAD}" y="${PAD}" width="${CARD_W}" height="${headerH}" rx="12" fill="#ffffff" stroke="#d8dee9"/>`)
  parts.push(`<text x="${PAD + 16}" y="${PAD + 24}" font-size="15" font-weight="700" fill="#111827">第 ${turn.turn} 轮 · 思考与解决问题</text>`)
  parts.push(`<text x="${PAD + 16}" y="${PAD + 44}" font-size="12.5" font-weight="600" fill="#2563eb">问题</text>`)
  titleLines.forEach((line, i) => {
    parts.push(`<text x="${PAD + 52}" y="${PAD + 44 + i * 22}" font-size="13" fill="#1f2937">${escape(line)}</text>`)
  })

  let y = PAD + headerH + 16
  let prevBottom = PAD + headerH
  shown.forEach((step, index) => {
    const h = cardHeights[index]
    if (step.omitted) {
      parts.push(`<line x1="458" y1="${prevBottom}" x2="458" y2="${y}" stroke="#9aa7b8" stroke-width="1.4"/>`)
      parts.push(`<rect x="${PAD + 60}" y="${y}" width="${CARD_W - 120}" height="${h}" rx="10" fill="#eef2f7" stroke="#cbd5e1" stroke-dasharray="4 4"/>`)
      parts.push(`<text x="458" y="${y + 28}" text-anchor="middle" font-size="12" fill="#64748b">… 中间省略 ${step.omitted} 步（共 ${steps.length} 步）…</text>`)
      prevBottom = y + h
      y += h + CARD_GAP
      return
    }
    const argOf = call => {
      let parsed = {}
      try { parsed = JSON.parse(call.args || '{}') } catch { parsed = {} }
      for (const key of ['command', 'file_path', 'path', 'pattern', 'query', 'url', 'name', 'prompt', 'description']) {
        if (typeof parsed[key] === 'string' && parsed[key].trim()) return parsed[key]
      }
      return call.args || ''
    }
    const actionLine = step.toolCalls.length
      ? step.toolCalls.map(call => `${call.name}: ${clip(String(argOf(call)).replace(/\n/g, ' '), 52)}`).join('  ')
      : '（无思考文本）'
    const thinkLines = step.thinking
      ? wrap(step.thinking, 62, 2)
      : wrap(actionLine, 62, 2)
    const fill = step.answer ? '#eef2ff' : COLORS[index % COLORS.length]
    const stroke = step.answer ? '#818cf8' : '#d8dee9'
    parts.push(`<line x1="458" y1="${prevBottom}" x2="458" y2="${y}" stroke="#9aa7b8" stroke-width="1.4" marker-end="url(#arrow)"/>`)
    parts.push(`<rect x="${PAD}" y="${y}" width="${CARD_W}" height="${h}" rx="12" fill="${fill}" stroke="${stroke}"/>`)
    parts.push(`<rect x="${PAD}" y="${y + 10}" width="4" height="${h - 20}" rx="2" fill="${step.answer ? '#6366f1' : '#94a3b8'}"/>`)
    const label = step.answer ? '答复' : `第 ${step.step} 步`
    parts.push(`<text x="${PAD + 16}" y="${y + 22}" font-size="12" font-weight="700" fill="#6b7280">${escape(label)}</text>`)
    const goalText = clip(step.goal, 40)
    parts.push(`<text x="${PAD + 16}" y="${y + 42}" font-size="13" font-weight="700" fill="#111827">目标  ${escape(goalText)}</text>`)
    thinkLines.forEach((line, i) => {
      parts.push(`<text x="${PAD + 16}" y="${y + 62 + i * 20}" font-size="11.5" fill="#4b5563">${i === 0 ? (step.thinking ? '思考' : '动作') : '    '}  ${escape(line)}</text>`)
    })
    if (step.tools.length) {
      const names = [...new Set(step.tools.map(t => `${t.name}${t.ok === false ? ':err' : t.ok ? ':ok' : ''}`))]
      parts.push(`<text x="${PAD + 16}" y="${y + h - 12}" font-size="11" fill="#64748b" font-family="ui-monospace,Menlo,Consolas,monospace">attr  ${escape(clip(names.join('  '), 100))}</text>`)
    }
    prevBottom = y + h
    y += h + CARD_GAP
  })
  parts.push(`<defs><marker id="arrow" markerWidth="7" markerHeight="7" refX="5" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7 z" fill="#9aa7b8"/></marker></defs>`)
  parts.push('</svg>')
  return parts.join('\n')
}

mkdirSync(outDir, { recursive: true })
let index = []
for (const turn of turns) {
  const file = `turn-${String(turn.turn).padStart(2, '0')}.svg`
  writeFileSync(join(outDir, file), svgForTurn(turn))
  index.push({ turn: turn.turn, file, question: flat(turn.question).slice(0, 60), steps: turn.steps.length })
}
writeFileSync(join(outDir, 'index.json'), JSON.stringify(index, null, 2))
const html = ['<!doctype html><html><head><meta charset="utf-8"><title>思考与解决问题 · 每轮对话</title>',
  '<style>body{font-family:-apple-system,"PingFang SC",sans-serif;background:#f7f9fc;color:#111827;margin:0;padding:24px} h1{font-size:18px} .turn{background:#fff;border:1px solid #d8dee9;border-radius:12px;margin:18px 0;padding:14px} .turn h2{font-size:14px;margin:0 0 6px} .q{font-size:13px;color:#374151;margin:0 0 8px} img{max-width:100%;border:1px solid #e5e7eb;border-radius:8px} .meta{font-size:12px;color:#6b7280}</style></head><body>',
  '<h1>思考与解决问题 · 每轮对话</h1><p class="meta">来自会话日志的每轮渲染：问题 → 步骤（目标 / 思考 / 工具）→ 答复</p>']
for (const item of index) {
  html.push(`<div class="turn"><h2>第 ${item.turn} 轮 <span class="meta">· ${item.steps} 步</span></h2><p class="q">${escape(item.question)}</p><a href="${item.file}" target="_blank"><img src="${item.file}" alt="第 ${item.turn} 轮"></a></div>`)
}
html.push('</body></html>')
writeFileSync(join(outDir, 'index.html'), html.join('\n'))
console.log(`rendered ${index.length} turns to ${outDir}`)
