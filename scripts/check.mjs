#!/usr/bin/env node
/**
 * Cheap, dependency-free gate for every plugin in this repository:
 *   - the JavaScript parses (node --check),
 *   - manifests and locale files are valid JSON,
 *   - Chinese and English dictionaries expose the same keys,
 *   - the plugin declares a bundle patch and a web client half,
 *   - the published market index (when present) still validates.
 *
 *   node scripts/check.mjs
 */
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const problems = []
const note = message => console.log(`  ${message}`)

for (const entry of readdirSync(join(root, 'plugins'), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const dir = join(root, 'plugins', entry.name)
  const label = `plugins/${entry.name}`
  const fail = reason => problems.push(`${label}: ${reason}`)
  console.log(label)

  for (const file of ['index.js', 'client.js']) {
    const path = join(dir, file)
    if (!existsSync(path)) { fail(`${file} is missing`); continue }
    try {
      execFileSync(process.execPath, ['--check', path], { stdio: 'pipe' })
      note(`${file} parses`)
    } catch (error) {
      fail(`${file} does not parse: ${String(error.stderr ?? error.message).split('\n')[0]}`)
    }
  }

  let manifest
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    note('package.json is valid JSON')
  } catch (error) {
    fail(`package.json: ${error.message}`)
    continue
  }
  if (!manifest.dsh?.bundle?.patch) fail('package.json must declare dsh.bundle.patch')
  if (manifest.dsh?.client?.platform !== 'web') fail('package.json must declare dsh.client.platform = web')
  if (!manifest.exports?.['./client']) fail('package.json must export ./client')
  if (!/^@local\//.test(manifest.name)) fail('package name should stay under @local/')
  if (!/^\d+\.\d+\.\d+/.test(manifest.version ?? '')) fail('version must be SemVer')

  const dictionaries = {}
  for (const language of ['en', 'zh']) {
    const path = join(dir, 'locale', `${language}.json`)
    if (!existsSync(path)) { fail(`locale/${language}.json is missing`); continue }
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8'))
      dictionaries[language] = parsed
      if (!parsed.meta?.title || !parsed.meta?.description) fail(`locale/${language}.json needs meta.title and meta.description`)
      note(`locale/${language}.json is valid`)
    } catch (error) {
      fail(`locale/${language}.json: ${error.message}`)
    }
  }
  if (dictionaries.en && dictionaries.zh) {
    const en = Object.keys(dictionaries.en.meta ?? {}).sort().join(',')
    const zh = Object.keys(dictionaries.zh.meta ?? {}).sort().join(',')
    if (en !== zh) fail(`meta keys differ between locales: en(${en}) zh(${zh})`)
  }
  if (existsSync(join(dir, 'icon.svg'))) note('icon.svg present')
  else fail('icon.svg is missing')
}

const indexPath = join(root, 'market', 'index.json')
if (existsSync(indexPath)) {
  console.log('market/index.json')
  const installDir = process.env.DSH_INSTALL_DIR
  if (installDir === undefined) {
    note('skipped validation: DSH_INSTALL_DIR is not set')
  } else {
    try {
      const resolve = createRequire(join(installDir, 'package.json'))
      const validator = resolve('@deepseek-ai/dsh-plugin-market-index')
      const index = validator.parseMarketIndex(JSON.parse(readFileSync(indexPath, 'utf8')), 'file:///index.json')
      note(`valid format 1, ${index.plugins.length} plugin(s)`)
    } catch (error) {
      problems.push(`market/index.json: ${error.message.split('\n')[0]}`)
    }
  }
} else {
  note('market/index.json not generated yet (run: npm run market)')
}

if (problems.length > 0) {
  console.error(`\ncheck failed:\n${problems.map(problem => `  - ${problem}`).join('\n')}`)
  process.exit(1)
}
console.log('\ncheck: ok')
