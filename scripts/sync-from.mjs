#!/usr/bin/env node
/**
 * Copy a plugin from its development directory into this repository, or diff the
 * two copies. Development stays in the workspace; this repository is the
 * distribution copy that the market index pins.
 *
 *   node scripts/sync-from.mjs --check          # report differences only
 *   node scripts/sync-from.mjs                  # copy the workspace copy in
 *   node scripts/sync-from.mjs --from <dir> --name <plugin-name>
 *
 * After a copy: bump the version, commit, `npm run market`, commit the index, push.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = name => args.includes(`--${name}`)
const value = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}

const fromDir = resolve(value('from', join(homedir(), 'deepseek', '开发', 'dsh-think-graph')))
if (!existsSync(join(fromDir, 'package.json'))) {
  console.error(`sync-from: ${fromDir} has no package.json`)
  process.exit(1)
}
const manifest = JSON.parse(readFileSync(join(fromDir, 'package.json'), 'utf8'))
const name = value('name', String(manifest.name).replace(/^@[^/]+\//, ''))
const toDir = join(root, 'plugins', name)

const SKIP = new Set(['.git', '.gitignore', 'node_modules', '.DS_Store'])
const list = dir => {
  const files = []
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue
      const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      const absolute = join(dir, entry.name)
      if (entry.isDirectory()) walk(absolute, relative)
      else files.push(relative)
    }
  }
  walk(dir, '')
  return files.sort()
}

const sourceFiles = list(fromDir)
const targetFiles = existsSync(toDir) ? list(toDir) : []
const missing = sourceFiles.filter(file => !targetFiles.includes(file))
const extra = targetFiles.filter(file => !sourceFiles.includes(file))
const changed = sourceFiles.filter(file => {
  if (!targetFiles.includes(file)) return false
  const a = readFileSync(join(fromDir, file))
  const b = readFileSync(join(toDir, file))
  return !a.equals(b)
})

console.log(`sync-from: ${fromDir}`)
console.log(`        →  ${toDir}   (${manifest.name}@${manifest.version})`)
for (const file of changed) console.log(`  changed  ${file}`)
for (const file of missing) console.log(`  new      ${file}`)
for (const file of extra) console.log(`  removed  ${file}`)

if (flag('check')) {
  const drift = changed.length + missing.length + extra.length
  if (drift > 0) {
    console.error(`sync-from: ${drift} file(s) differ — run without --check to copy`)
    process.exit(1)
  }
  console.log('sync-from: the repository copy is identical')
  process.exit(0)
}

rmSync(toDir, { recursive: true, force: true })
mkdirSync(toDir, { recursive: true })
for (const file of sourceFiles) {
  const target = join(toDir, file)
  mkdirSync(dirname(target), { recursive: true })
  cpSync(join(fromDir, file), target)
}
console.log(`sync-from: copied ${sourceFiles.length} file(s)`)
console.log('next: bump plugins/' + name + '/package.json if needed → git add -A && git commit && git push'
  + ' → npm run market → git add market/index.json && git commit && git push')
