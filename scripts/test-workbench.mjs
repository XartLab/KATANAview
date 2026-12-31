// SPDX-License-Identifier: AGPL-3.0-only
// pnpm test:workbench [KatanaUI 目录] [--failed]。只读源码，不安装、不打包。浏览器走隔离的本机测试服务。
import { talosLevels } from './talos-levels.mjs'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, openSync, closeSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { fileURLToPath } from 'node:url'

const app = fileURLToPath(new URL('../', import.meta.url))
const args = process.argv.slice(2)
const kit = resolve(args.find((arg) => !arg.startsWith('-')) ?? process.env.KATANAUI_DIR ?? resolve(app, '../KatanaUI'))
const ui = resolve(kit, 'packages/react')
const out = resolve(app, 'test-results/workbench')
const report = resolve(out, 'results.json')
const evidence = resolve(out, 'view-results', 'playwright.json')
const levels = resolve(out, 'talos-levels.json')
const retry = args.includes('--failed') && existsSync(report)
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const scripts = read(resolve(app, 'package.json')).scripts
const vp = 'node_modules/vite-plus/bin/vp'
const tsc = 'node_modules/typescript/bin/tsc'
const playwright = 'node_modules/@playwright/test/cli.js'
const filters = new Set([
  'src/analysis/',
  'src/panels/analysis/',
  'src/panels/run-center/timeline/',
  'src/panels/order-book/',
  'src/panels/kit/market/aggregate-book.test.ts',
  'src/panels/kit/engine-symbol.test.ts',
  'src/panels/run-center/volume-ranking.test.ts',
  'src/panels/run-center/instance-limits.test.tsx',
  'packages/ledger/src/daily-nav.test.ts',
  'src/panels/run-center/strategy/',
  'src/panels/ledger-tables/nav-view.test.ts',
  'src/panels/ledger-tables/book-overview.test.ts',
  'src/panels/run-center/held-size.test.ts',
  'src/panels/rebalance/rebalance.test.ts',
  'src/panels/order-ticket/slice-method.test.ts',
  'packages/market/src/wire/engine-history.test.ts',
  'packages/service/src/engines/engine-history.test.ts',
  'packages/service/src/trading/paper-route.test.ts',
  'packages/service/src/trading/paper-transfers.test.ts',
  'packages/ledger/src/ledger-store.test.ts',
  'packages/execution/src/order-rules.test.ts',
  'packages/service/src/trading/paper-cross.test.ts',
  'packages/service/src/trading/paper.test.ts',
  'packages/service/src/trading/trading-protocol.test.ts',
  'packages/service/src/trading/matching-rollback.test.ts',
  'packages/service/src/trading/matching-failstop.test.ts',
  'src/panels/kit/analysis-body/',
  'src/panels/catalog.test.ts',
  'scripts/katanaui-source-plugin.test.ts',
  'scripts/talos-levels.test.ts',
  'packages/service/src/dev/algorithm-execution.test.ts',
])
for (const name of ['test:execution-cost', 'test:order-progress', 'test:exits', 'test:slices']) {
  for (const word of scripts[name].split(' ')) if (/^(src|packages|scripts)\//.test(word)) filters.add(word)
}
const type = [tsc, '-p', 'tsconfig.json', '--noEmit', '--pretty', 'false']
const unit = [vp, 'test', 'run', '--maxWorkers=2']
const browser = [playwright, 'test', '--workers=1', '--retries=0']
/** @type {Array<[string, string, string[], NodeJS.ProcessEnv?]>} */
const jobs = [
  ['view-types', app, type],
  ['service-types', app, [tsc, '-p', 'packages/service/tsconfig.json', '--noEmit', '--pretty', 'false']],
  ['ui-types', ui, type],
  ['view-unit', app, [...unit, ...filters]],
  ['ui-unit', ui, unit],
  [
    'view-browser',
    app,
    [
      ...browser,
      '--reporter=list,json',
      '--output',
      resolve(out, 'view-results'),
      'run-center-cost-app.spec.ts',
      'analysis-a2ui-app.spec.ts',
      'spot-cross-app.spec.ts',
    ],
    {
      PLAYWRIGHT_JSON_OUTPUT_FILE: evidence,
      E2E_GROUP: 'app',
      KATANAUI_DIR: kit,
      KATANA_SIM_ASHARE: 'fixture',
      KATANA_DATA_DIR: resolve(out, 'isolated-service', String(process.pid)),
      SHOTS: resolve(out, 'shots'),
    },
  ],
  [
    'ui-browser',
    ui,
    [
      ...browser,
      '--reporter=list',
      '--output',
      resolve(out, 'ui-results'),
      'link-group.spec.ts',
      'review-linked.spec.ts',
      'a2ui-link.spec.ts',
    ],
    {
      E2E_PORT: process.env.KATANA_UI_TEST_PORT ?? '15331',
      ...(process.env.KATANA_UI_BROWSERS_PATH ? { PLAYWRIGHT_BROWSERS_PATH: process.env.KATANA_UI_BROWSERS_PATH } : {}),
      SHOTS: resolve(out, 'shots'),
    },
  ],
]

if (!existsSync(resolve(ui, 'src/a2ui/catalog.ts'))) throw new Error('请传入 KatanaUI 仓库目录，或设置 KATANAUI_DIR')
if (existsSync(resolve(ui, 'docs/ely-pages.json'))) jobs.push(['ui-ely', ui, ['scripts/ui-coverage.mjs', '--ely']])
mkdirSync(out, { recursive: true })
const results = retry ? read(report) : {}
// 只有完整浏览器报告可以重算等级。单独修复类型或单测后，沿用已经通过的完整回归。
const fullEvidence = !retry || (results['view-browser']?.ok && !results['view-browser'].partial && existsSync(evidence))
writeFileSync(report, JSON.stringify(results, null, 2) + '\n')
if (!retry) {
  writeFileSync(levels, JSON.stringify({ status: 'running' }) + '\n')
  mkdirSync(resolve(out, 'view-results'), { recursive: true })
  writeFileSync(evidence, '{}')
}
const env = {
  ...process.env,
  BROWSER: 'none',
  PLAYWRIGHT_HTML_OPEN: 'never',
  E2E_DEV: '1',
  KATANA_DETECT: 'off',
  KATANA_TDX_ROOTS: '',
}
delete env.KATANAUI_DIR
delete env.KATANA_ENGINE_URL
delete env.KATANA_SERVICE_HANDOFF
// 不短路，任一组失败也要给出其余结果。浏览器与随机状态机都只在本机跑。
for (const [name, cwd, command, extra] of jobs) {
  if (results[name]?.ok) continue
  if (results[name]?.ok === false && command[0] === playwright) {
    const lastRun = resolve(command[command.indexOf('--output') + 1], '.last-run.json')
    if (existsSync(lastRun) && read(lastRun).failedTests?.length) command.push('--last-failed')
  }
  const log = resolve(out, name === 'ui-ely' ? 'ely-candidates.json' : name + '.log')
  const fd = openSync(log, 'w')
  const start = Date.now()
  const result = spawnSync(process.execPath, command, {
    cwd,
    windowsHide: true,
    stdio: ['ignore', fd, fd],
    env: { ...env, ...extra },
  })
  closeSync(fd)
  const ok = result.status === 0
  const seconds = Math.round((Date.now() - start) / 1000)
  const lines = stripVTControlCharacters(readFileSync(log, 'utf8')).split(/\r?\n/)
  const summary = ok
    ? lines.findLast((line) => /^\s*(Tests\s+\d+|\d+ passed \()/.test(line))?.trim()
    : (result.error?.message ??
      lines.find((line) => /error TS\d+|^\s*(FAIL |× |Error:|\d+\) \[|error:)/.test(line))?.trim())
  results[name] = { ok, seconds, log, summary, exitCode: result.status, partial: command.includes('--last-failed') }
  writeFileSync(report, JSON.stringify(results, null, 2) + '\n')
  console.log(name, ok ? '通过' : '失败', seconds + 's', summary ?? '', ok ? '' : log)
}
const failed = jobs.filter(([name]) => !results[name]?.ok)
console.log(`工作台检查 ${jobs.length - failed.length}/${jobs.length}`, report)
if (fullEvidence) {
  const summary = talosLevels(
    readFileSync(resolve(app, 'docs/parity/talos.md'), 'utf8'),
    readFileSync(resolve(app, 'docs/parity/talos-levels.md'), 'utf8'),
    existsSync(evidence) ? read(evidence) : {},
  )
  const status = failed.length ? 'incomplete' : 'passed'
  writeFileSync(levels, JSON.stringify({ status, ...summary }, null, 2) + '\n')
  console.log('Talos L4', summary.l4 + '/' + summary.total, status, levels)
}
if (failed.length) process.exitCode = 1
