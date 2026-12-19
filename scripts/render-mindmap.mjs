#!/usr/bin/env node
/**
 * Render a hand-authored mind map (the problem-solving ideas, not the step log)
 * as one SVG: question -> idea -> branches -> items.
 *
 *   node scripts/render-mindmap.mjs --in mindmaps/<name>.json --out <dir>
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const args = process.argv.slice(2)
const value = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const input = value('in', null)
const outDir = value('out', '/Users/hejiangtao/deepseek/开发/think-graph-export/mindmap')
if (!input) { console.error('usage: render-mindmap.mjs --in <map.json> [--out <dir>]'); process.exit(1) }

const map = JSON.parse(readFileSync(input, 'utf8'))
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
      lines.push(line); line = ''; width = 0
      if (lines.length >= maxLines) break
    }
    line += ch; width += w
  }
  if (line && lines.length < maxLines) lines.push(line)
  if (lines.length === maxLines && units(flat(text)) > maxUnits * maxLines) {
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…'
  }
  return lines
}

const FONT = "-apple-system,'PingFang SC','Helvetica Neue',Arial,sans-serif"
const PALETTE = ['#2f6fed', '#1a7f4b', '#b45309', '#6d4bd8', '#c2415e', '#0f766e', '#8a6a2f', '#4752b8']
const FILL = ['#eaf2ff', '#e9f8ee', '#fff4e3', '#f3edff', '#ffecef', '#e6f7f7', '#f6f1e7', '#eef1fb']
const ROOT_W = 300, BRANCH_W = 320, ITEM_W = 380
const GAP_ITEM = 10, GAP_BRANCH = 26, PAD = 26
const COL_ROOT = PAD
const COL_BRANCH = COL_ROOT + ROOT_W + 60
const COL_ITEM = COL_BRANCH + BRANCH_W + 60
const LINE = 18
const FONT_B = 11.4, FONT_I = 10.4, FONT_T = 12.5, FONT_Q = 11.4

const rootLines = wrap(map.question, ROOT_W / 12.5, 4)
const rootIdea = wrap(map.idea, (ROOT_W - 0) / 11, 6)

const branches = (map.branches || []).map((b, index) => {
  const items = (b.items || []).map(text => ({ text, lines: wrap(text, ITEM_W / 11, 4) }))
  const itemHeights = items.map(it => it.lines.length * LINE + 14)
  const itemsTotal = itemHeights.reduce((a, b) => a + b + GAP_ITEM, 0) - (items.length ? GAP_ITEM : 0)
  const titleLines = wrap(b.title, BRANCH_W / 12.5, 2)
  const titleH = titleLines.length * LINE + 18
  const height = Math.max(titleH, itemsTotal)
  return { ...b, index, items, itemHeights, titleLines, titleH, height, color: PALETTE[index % PALETTE.length], fill: FILL[index % FILL.length] }
})

const rootH = rootLines.length * 20 + 16 + rootIdea.length * 17 + 14
const branchesH = branches.reduce((a, b) => a + b.height + GAP_BRANCH, 0) - (branches.length ? GAP_BRANCH : 0)
const contentH = Math.max(rootH, branchesH)
const height = contentH + PAD * 2 + 34
const width = COL_ITEM + ITEM_W + PAD

const out = []
out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}">`)
out.push(`<rect width="${width}" height="${height}" fill="#f7f9fc"/>`)
out.push(`<text x="${PAD}" y="24" font-size="14" font-weight="700" fill="#111827">${escape(map.title || '')}</text>`)
const top = PAD + 34

// root
const rootCenterY = top + contentH / 2
const rootY = rootCenterY - rootH / 2
out.push(`<rect x="${COL_ROOT}" y="${rootY}" width="${ROOT_W}" height="${rootH}" rx="14" fill="#111827"/>`)
rootLines.forEach((line, i) => out.push(`<text x="${COL_ROOT + 16}" y="${rootY + 24 + i * 20}" font-size="${FONT_Q}" font-weight="600" fill="#ffffff">${escape(line)}</text>`))
rootIdea.forEach((line, i) => out.push(`<text x="${COL_ROOT + 16}" y="${rootY + 24 + rootLines.length * 20 + 10 + i * 17}" font-size="11" fill="#c7d2e5">${escape(line)}</text>`))

let cursor = top + (contentH - branchesH) / 2
for (const b of branches) {
  const branchCenterY = cursor + b.height / 2
  // connector root -> branch
  const rx = COL_ROOT + ROOT_W, ry = rootCenterY
  const bx = COL_BRANCH, by = branchCenterY
  const mid = (rx + bx) / 2
  out.push(`<path d="M ${rx} ${ry} C ${mid} ${ry}, ${mid} ${by}, ${bx} ${by}" fill="none" stroke="${b.color}" stroke-width="1.6" stroke-opacity="0.65"/>`)
  const boxH = b.titleH
  out.push(`<rect x="${COL_BRANCH}" y="${branchCenterY - boxH / 2}" width="${BRANCH_W}" height="${boxH}" rx="10" fill="${b.fill}" stroke="${b.color}" stroke-width="1.2"/>`)
  b.titleLines.forEach((line, i) => out.push(`<text x="${COL_BRANCH + 14}" y="${branchCenterY - boxH / 2 + 21 + i * LINE}" font-size="${FONT_T}" font-weight="700" fill="${b.color}">${escape(line)}</text>`))
  // items
  let iy = branchCenterY - b.height / 2
  for (let k = 0; k < b.items.length; k += 1) {
    const it = b.items[k]
    const ih = b.itemHeights[k]
    const cy = iy + ih / 2
    const x1 = COL_BRANCH + BRANCH_W, x2 = COL_ITEM
    const mid2 = (x1 + x2) / 2
    out.push(`<path d="M ${x1} ${by} C ${mid2} ${by}, ${mid2} ${cy}, ${x2} ${cy}" fill="none" stroke="${b.color}" stroke-width="1.2" stroke-opacity="0.5"/>`)
    out.push(`<rect x="${COL_ITEM}" y="${iy}" width="${ITEM_W}" height="${ih}" rx="8" fill="#ffffff" stroke="#dfe5ee"/>`)
    out.push(`<circle cx="${COL_ITEM + 12}" cy="${iy + 13}" r="3" fill="${b.color}"/>`)
    it.lines.forEach((line, i) => out.push(`<text x="${COL_ITEM + 22}" y="${iy + 17 + i * LINE}" font-size="${FONT_I}" fill="#1f2937">${escape(line)}</text>`))
    iy += ih + GAP_ITEM
  }
  cursor += b.height + GAP_BRANCH
}
out.push('</svg>')

mkdirSync(outDir, { recursive: true })
const name = basename(input).replace(/\.json$/, '')
writeFileSync(join(outDir, `${name}.svg`), out.join('\n'))
console.log(`wrote ${join(outDir, `${name}.svg`)} (${width}x${height})`)
