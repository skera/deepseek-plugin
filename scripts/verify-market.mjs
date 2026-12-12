#!/usr/bin/env node
/**
 * Verify the published market index end to end:
 *   1. fetch the index URL the market would fetch,
 *   2. validate it with the installed format-1 validator,
 *   3. resolve each version's install spec,
 *   4. optionally (--install) run that spec in a throwaway pnpm project and check
 *      the package resolves, which also proves the pinned commit really contains it.
 *
 *   node scripts/verify-market.mjs
 *   node scripts/verify-market.mjs --install
 */
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const args = process.argv.slice(2)
const withInstall = args.includes('--install')
const indexUrl = process.env.MARKET_INDEX_URL
  ?? 'https://raw.githubusercontent.com/skera/deepseek-plugin/main/market/index.json'
const installDir = process.env.DSH_INSTALL_DIR
  ?? '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh'

function fail(message) {
  console.error(`verify-market: ${message}`)
  process.exit(1)
}

console.log(`index: ${indexUrl}`)
const response = await fetch(indexUrl, { redirect: 'follow' })
if (!response.ok) fail(`HTTP ${response.status} — a private repository needs a credential-free URL (see README)`)
const document = await response.json()
console.log(`  fetched ${(JSON.stringify(document).length / 1024).toFixed(1)} KiB`)

const resolve = createRequire(join(installDir, 'package.json'))
const validator = resolve('@deepseek-ai/dsh-plugin-market-index')
const index = validator.parseMarketIndex(document, indexUrl)
console.log(`  valid format 1, ${index.plugins.length} plugin(s)`)

const targets = []
for (const plugin of index.plugins) {
  for (const version of plugin.versions) {
    const target = validator.marketInstallTarget(plugin.name, version)
    targets.push({ name: plugin.name, version: version.version, target })
    console.log(`  ${plugin.name}@${version.version}`)
    console.log(`    ${target.spec}${target.registry ? `  (registry ${target.registry})` : ''}`)
  }
}

if (withInstall) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-market-'))
  try {
    for (const { name, version, target } of targets) {
      console.log(`  installing ${name}@${version} …`)
      const pnpm = (process.env.DSH_PNPM ?? 'pnpm').split(' ').filter(Boolean)
      execFileSync(pnpm[0], [...pnpm.slice(1), 'add', '--ignore-scripts', target.spec], {
        cwd: dir,
        stdio: 'pipe',
        env: { ...process.env, npm_config_registry: target.registry ?? process.env.npm_config_registry ?? 'https://registry.npmjs.org/' },
      })
      const manifestPath = join(dir, 'node_modules', ...name.split('/'), 'package.json')
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
      if (manifest.name !== name) fail(`${name}: installed manifest names ${manifest.name}`)
      if (manifest.dsh?.bundle === undefined) fail(`${name}: installed package declares no dsh.bundle`)
      console.log(`    ok — ${manifest.name}@${manifest.version}, dsh.bundle=${JSON.stringify(manifest.dsh.bundle)}`)
      rmSync(join(dir, 'node_modules'), { recursive: true, force: true })
      rmSync(join(dir, 'pnpm-lock.yaml'), { force: true })
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

console.log('verify-market: ok')
