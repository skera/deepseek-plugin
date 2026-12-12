#!/usr/bin/env node
/**
 * Build market/index.json (plugin market index format 1) from plugins/<name>/.
 *
 * A Git source pins an exact commit, so the index must be regenerated after the
 * commit that contains the plugin exists. Run it after pushing:
 *
 *   node scripts/market-index.mjs            # commit = HEAD, refuses a missing path
 *   node scripts/market-index.mjs --commit <sha> --out /tmp/index.json
 *   node scripts/market-index.mjs --check    # validate the file that is on disk
 */
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = name => args.includes(`--${name}`)
const value = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
}

const repoUrl = value('repo', 'https://github.com/skera/deepseek-plugin')
const outPath = value('out', join(root, 'market', 'index.json'))
const commit = flag('check') ? null : value('commit', null) ?? git(['rev-parse', 'HEAD']).trim()
const checkOnly = flag('check')

function git(argv) {
  return execFileSync('git', argv, { cwd: root, encoding: 'utf8' })
}

function fail(message) {
  console.error(`market-index: ${message}`)
  process.exit(1)
}

/** Read one plugin directory into an index entry. */
function pluginEntry(directory) {
  const dir = join(root, 'plugins', directory)
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const meta = language => {
    for (const file of [`locale/${language}.json`, 'locale/en.json']) {
      const path = join(dir, file)
      if (!existsSync(path)) continue
      const text = JSON.parse(readFileSync(path, 'utf8')).meta
      if (text?.title && text?.description) return text
    }
    return null
  }
  const en = meta('en')
  const zh = meta('zh')
  if (!en) fail(`${directory}: locale/en.json needs meta.title and meta.description`)

  if (!checkOnly && !flag('force') && commit !== null) {
    try {
      git(['cat-file', '-e', `${commit}:plugins/${directory}/package.json`])
    } catch {
      fail(
        `plugins/${directory} is not in commit ${commit.slice(0, 7)} — commit the plugin first, `
        + 'then run this script again (or pass --commit <sha>)',
      )
    }
  }

  const published = commit === null
    ? Math.floor(Date.now() / 1000)
    : Number(git(['show', '-s', '--format=%ct', commit]).trim())

  return {
    name: manifest.name,
    title: { en: en.title, zh: zh?.title ?? en.title },
    description: { en: en.description, zh: zh?.description ?? en.description },
    icon: `${rawBase()}/plugins/${directory}/icon.svg`,
    author: 'skera',
    repository: { url: repoUrl, directory: `plugins/${directory}` },
    metadata: { category: 'ui', keywords: ['dsh', 'plugin', 'ui'], labels: [], sortKeys: {} },
    versions: [{
      version: manifest.version,
      publishTimestamp: published,
      source: { type: 'git', url: repoUrl, commit, path: `plugins/${directory}` },
      engines: {},
    }],
  }
}

function rawBase() {
  // https://github.com/<owner>/<repo> → https://raw.githubusercontent.com/<owner>/<repo>/main
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)$/.exec(repoUrl)
  if (!match) fail(`--repo must be https://github.com/<owner>/<repo>, got ${repoUrl}`)
  return `https://raw.githubusercontent.com/${match[1]}/${match[2]}/main`
}

if (checkOnly) {
  const document = JSON.parse(readFileSync(outPath, 'utf8'))
  validate(document)
  console.log(`market-index: ${outPath} is valid (${document.plugins.length} plugin(s))`)
} else {
  const directories = readdirSync(join(root, 'plugins'), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort()
  if (directories.length === 0) fail('no plugins found under plugins/')

  const document = {
    format: 1,
    title: { en: 'skera’s DeepSeek plugins', zh: 'skera 的 DeepSeek 插件集' },
    description: {
      en: 'DSH bundles maintained by skera. Add this index to Discover to install and update them.',
      zh: 'skera 维护的 DSH 插件集。在 Discover 里添加这个索引即可安装与升级。',
    },
    metadata: { categories: { ui: { title: { en: 'Interface', zh: '界面' } } }, labels: {}, sortKeys: {} },
    plugins: directories.map(pluginEntry),
  }
  validate(document)
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, `${JSON.stringify(document, null, 2)}\n`)
  console.log(`market-index: wrote ${outPath} (commit ${commit.slice(0, 7)}, ${document.plugins.length} plugin(s))`)
}

/** Validate with the installed reader when it is reachable; otherwise check the shape here. */
function validate(document) {
  const problems = []
  if (document.format !== 1) problems.push('format must be 1')
  for (const plugin of document.plugins) {
    if (!plugin.versions?.length) problems.push(`${plugin.name}: no versions`)
    for (const version of plugin.versions ?? []) {
      if (!/^\d+\.\d+\.\d+/.test(version.version)) problems.push(`${plugin.name}: bad version`)
      if (version.source?.type !== 'git') problems.push(`${plugin.name}: source must be git`)
      if (!/^[0-9a-f]{40}$/.test(version.source?.commit ?? '')) problems.push(`${plugin.name}: commit must be 40 hex`)
      if (!/^https:\/\//.test(version.source?.url ?? '')) problems.push(`${plugin.name}: url must be https`)
      if (!Number.isInteger(version.publishTimestamp)) problems.push(`${plugin.name}: publishTimestamp must be integer`)
    }
  }
  if (problems.length > 0) problems.forEach(problem => console.error(`  - ${problem}`))
  if (problems.length > 0) fail('index does not match format 1')

  const installDir = process.env.DSH_INSTALL_DIR
  if (!installDir) return
  try {
    const resolve = createRequire(join(installDir, 'package.json'))
    const validator = resolve('@deepseek-ai/dsh-plugin-market-index')
    const parsed = validator.parseMarketIndex(document, 'file:///index.json')
    console.log(`  validated by @deepseek-ai/dsh-plugin-market-index: ${parsed.plugins.length} plugin(s)`)
    for (const plugin of parsed.plugins) {
      for (const version of plugin.versions) {
        const target = validator.marketInstallTarget(plugin.name, version)
        console.log(`  install ${plugin.name}@${version.version} -> ${target.spec}`)
      }
    }
  } catch (error) {
    console.log(`  (shape check only: ${error.message.split('\n')[0]})`)
  }
}
