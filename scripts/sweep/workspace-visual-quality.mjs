// SPDX-License-Identifier: AGPL-3.0-only
// 整屏工作区观感自动诊断（由 `node scripts/panel-sweep.mjs --checks visual-quality --workspace` 调用）。
// 在 1600×950 默认工作区实时启动本地预览与模拟行情，运行 e2e/sweep/visual-quality.ts 的 5 类经消融准入规则，
// 并复用 scripts/sweep/{source-index,causes,report}.mjs 归因到根因组件或设计令牌，输出 causes.json 与 report.md。
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installOwner } from '../../e2e/sweep/owner.ts'
import { runVisualQualityCheck } from '../../e2e/sweep/visual-quality.ts'
import { toCauses } from './causes.mjs'
import { causeTable } from './report.mjs'
import { buildSourceIndex } from './source-index.mjs'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitUrl(url, timeoutMs = 30_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.status > 0) return
    } catch {}
    await sleep(250)
  }
  throw new Error(`等待服务超时：${url}`)
}

async function enterWorkspace(page) {
  for (let i = 0; i < 40; i++) {
    if (/#\/w\//.test(page.url())) return
    const enter = page.getByRole('button', { name: /进入工作台|Enter workspace/ })
    if (await enter.isVisible().catch(() => false)) {
      await enter.click()
      await sleep(700)
    }
    await sleep(250)
  }
}

function parseCli(args) {
  const opts = { out: join(ROOT, 'test-results/panel-sweep'), width: 1600, height: 950, failOnFindings: false }
  const rest = [...args]
  while (rest.length) {
    const a = rest.shift()
    if (a === '--out') opts.out = resolve(rest.shift() ?? opts.out)
    else if (a === '--size') {
      const [, w, h] = /^(\d+)x(\d+)$/.exec(rest.shift() ?? '') ?? []
      if (w && h) {
        opts.width = Number(w)
        opts.height = Number(h)
      }
    } else if (a === '--fail-on-findings') opts.failOnFindings = true
  }
  return opts
}

async function main() {
  const opts = parseCli(process.argv.slice(2))
  mkdirSync(opts.out, { recursive: true })

  // 确保 app 测试包已构建（源码未变时秒级跳过）
  const build = spawnSync(process.execPath, [join(ROOT, 'scripts/e2e-build.mjs'), 'app'], {
    cwd: ROOT,
    stdio: 'inherit',
  })
  if (build.status !== 0) process.exit(build.status ?? 1)

  const port = Number(process.env.E2E_PORT ?? 5330)
  const servicePort = port + 1
  const appPort = port + 2
  const handoffDir = mkdtempSync(join(tmpdir(), 'katana-vq-'))
  chmodSync(handoffDir, 0o700)
  const handoffFile = join(handoffDir, 'service.json')

  const childEnv = {
    ...process.env,
    E2E_PORT: String(port),
    KATANA_SERVICE_PORT: String(servicePort),
    KATANA_SERVICE_ORIGINS: `http://127.0.0.1:${port},http://127.0.0.1:${appPort}`,
    KATANA_SERVICE_HANDOFF: handoffFile,
    KATANA_ENGINE_URL: `ws://127.0.0.1:${servicePort}/__test/no-engine`,
    KATANA_BINANCE: 'off',
    KATANA_ASHARE: 'off',
    KATANA_ALPACA: 'off',
    KATANA_MACRO: 'off',
    KATANA_TDX_ROOTS: '',
  }

  const svc = spawn(process.execPath, ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'], {
    cwd: ROOT,
    env: childEnv,
    stdio: 'ignore',
  })
  const app = spawn(
    'pnpm',
    ['exec', 'vp', 'preview', '--config', 'e2e/vite.app.config.ts', '--outDir', 'node_modules/.cache/katana-e2e/app'],
    { cwd: ROOT, env: childEnv, stdio: 'ignore', shell: process.platform === 'win32' },
  )

  try {
    await waitUrl(`http://127.0.0.1:${servicePort}/health`)
    await waitUrl(`http://127.0.0.1:${appPort}/`)
    for (let i = 0; i < 40 && !existsSync(handoffFile); i++) await sleep(200)
    const handoff = JSON.parse(readFileSync(handoffFile, 'utf8'))
    const headers = {
      Authorization: `Bearer ${handoff.token}`,
      Origin: `http://127.0.0.1:${appPort}`,
      'Content-Type': 'application/json',
    }
    await fetch(`${handoff.url}/connection-list/sim`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ name: '模拟行情', provider: 'sim', env: 'live', autoConnect: true, fields: {} }),
    })
    await fetch(`${handoff.url}/connection-list/sim/on`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ on: true }),
    })

    const require = createRequire(join(ROOT, 'package.json'))
    const { chromium } = require('@playwright/test')
    const browser = await chromium.launch({ headless: true })
    const ctx = await browser.newContext({
      viewport: { width: opts.width, height: opts.height },
      deviceScaleFactor: 1,
      locale: 'zh-CN',
      extraHTTPHeaders: { 'Accept-Language': 'zh-CN,zh;q=0.9' },
    })
    const page = await ctx.newPage()
    await page.addInitScript(installOwner)
    await page.goto(`http://127.0.0.1:${appPort}/`, { waitUntil: 'domcontentloaded' })
    await enterWorkspace(page)
    await page.waitForSelector('.kc-chart-plot, main', { timeout: 20_000 })
    await sleep(3000)

    const { findings, snapshot } = await runVisualQualityCheck(page, 'workspace')
    await browser.close()

    const sizeTag = `${opts.width}x${opts.height}`
    const rows = findings.map((f) => ({
      panel: 'workspace:default',
      name: '默认工作区',
      sizes: [sizeTag],
      count: 1,
      ...f,
    }))
    const index = buildSourceIndex(ROOT)
    const causes = toCauses(rows, index)

    writeFileSync(join(opts.out, 'findings.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''))
    writeFileSync(join(opts.out, 'causes.json'), JSON.stringify(causes, null, 2))
    writeFileSync(join(opts.out, 'snapshot.json'), JSON.stringify(snapshot, null, 2))

    const md = [
      `# 工作区观感自动诊断报告（${sizeTag}）`,
      '',
      `- 控件数：${snapshot.clickableControls}｜字号档位：${snapshot.fontSizesPx.length}（${snapshot.fontSizesPx.join('/')}px）`,
      `- 主画布面积比：${(snapshot.primaryChartAreaRatio * 100).toFixed(1)}%｜主次比：${snapshot.primaryToSecondaryRatio.toFixed(2)}`,
      `- 发现根因：${causes.length} 条（原始发现 ${rows.length} 条）`,
      '',
      causes.length ? causeTable(causes) : '未检出观感缺陷。',
      '',
    ].join('\n')
    writeFileSync(join(opts.out, 'report.md'), md)
    console.log(md)
    if (opts.failOnFindings && causes.length > 0) process.exit(1)
  } finally {
    svc.kill('SIGTERM')
    app.kill('SIGTERM')
    rmSync(handoffDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
