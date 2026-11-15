// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { SERVICE_URL } from './local-service-support'
import { SIM1, SIM3, openPanel } from './support'

// 扩展部件（规格 #2056 第 10 条、决策记录 0053）：夹具扩展 demo-widgets 的部件在沙箱 iframe 里跑。
// 夹具由 e2e/fixtures/extensions/build.mjs 打成单文件脚本；这里拦下宿主取扩展资源的前缀 /extension-assets/，从打包目录回。
// 沙箱 iframe 要跑在单独的进程里，死循环才不会拖住宿主页：桌面版 Chrome 默认如此，Playwright 的 headless shell 默认关着站点隔离，
// 所以这份用例给浏览器加 --site-per-process（出处：2026-11-15 在 Chrome 153 的 headless shell 里实测，不加时宿主页跟着卡死）。
test.use({
  launchOptions: { args: ['--site-per-process', '--enable-features=IsolateSandboxedIframes:grouping/per-document'] },
})

const OUT = resolve('node_modules', '.cache', 'katana-e2e', 'extensions')
test.beforeAll(() => {
  execFileSync('node', ['e2e/fixtures/extensions/build.mjs'], { stdio: 'inherit' })
})

const requests: string[] = []
async function serveExtensions(page: Page) {
  requests.length = 0
  await page.route('**/extension-assets/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/extension-assets/', '')
    requests.push(path)
    if (path.includes('..')) return route.fulfill({ status: 400 })
    try {
      const body = readFileSync(join(OUT, path))
      await route.fulfill({
        body,
        contentType: path.endsWith('.json') ? 'application/json' : 'text/javascript',
      })
    } catch {
      await route.fulfill({ status: 404 })
    }
  })
}

const frameOf = (page: Page, pane = '') => page.frameLocator(`${pane} iframe.kc-widget-frame`)
const WIDGET = { extension: 'demo-widgets', widget: 'movers' }

test('extension-widget-table-follows-linked-symbol', async ({ page }) => {
  await serveExtensions(page)
  await openPanel(page, {
    kind: 'extensionWidget',
    symbol: SIM1,
    group: 'A',
    width: 520,
    height: 420,
    settings: WIDGET,
  })
  const frame = frameOf(page)
  // 部件里的 React 表格：联动组的品种、平台函数取的收盘价、数据集取的排行。
  await expect(frame.getByTestId('symbol')).toHaveText(SIM1)
  await expect(frame.getByTestId('closes').locator('tr')).toHaveCount(5)
  await expect(frame.getByTestId('movers').locator('tr')).toHaveCount(3)
  await expect(frame.getByTestId('error')).toHaveText('')
  const before = await frame.getByTestId('closes').innerText()
  // 联动组换品种，部件跟着变。
  await page.evaluate((symbol) => window.panelHarness.panelSymbol(symbol), SIM3)
  await expect(frame.getByTestId('symbol')).toHaveText(SIM3)
  await expect(frame.getByTestId('closes')).not.toHaveText(before)
  await expect(frame.getByTestId('closes').locator('tr')).toHaveCount(5)
  // 夹具扩展声明了联网域名，所以格子头写「扩展自取，未经数据集」；iframe 只给 allow-scripts。
  await expect(page.locator('.kc-extwidget-source')).toHaveText('扩展自取，未经数据集')
  await expect(page.locator('iframe.kc-widget-frame')).toHaveAttribute('sandbox', 'allow-scripts')
})

test('extension-widget-theme-tokens-reach-the-widget', async ({ page }) => {
  await serveExtensions(page)
  await openPanel(page, { kind: 'extensionWidget', symbol: SIM1, width: 520, height: 420, settings: WIDGET })
  const widgetBackground = () =>
    frameOf(page)
      .getByTestId('symbol')
      .locator('..')
      .evaluate((el) => getComputedStyle(el).backgroundColor)
  const hostBackground = () =>
    page.evaluate(() => {
      const probe = document.createElement('div')
      probe.style.background = 'var(--bg-300)'
      document.body.append(probe)
      const color = getComputedStyle(probe).backgroundColor
      probe.remove()
      return color
    })
  await expect.poll(widgetBackground).toBe(await hostBackground())
  const dark = await widgetBackground()
  // 主题切换时宿主再推一次。
  await page.evaluate(() => window.panelHarness.setAppearance({ theme: 'graphite' }))
  await expect.poll(widgetBackground).not.toBe(dark)
  await expect.poll(widgetBackground).toBe(await hostBackground())
})

test('extension-widget-sandbox-blocks-everything-outside-the-grid-cell', async ({ page }) => {
  await serveExtensions(page)
  // 宿主页上放几样「机密」：部件要是读得到就算越界。
  await page.addInitScript(() => {
    // 初始化脚本会在每个 frame 里跑（含沙箱 iframe）：只在宿主页上放。
    if (window !== window.top) return
    Object.assign(window, { katana: { sentinel: 'host-secret-katana' } })
    document.cookie = 'session=host-secret-cookie'
    localStorage.setItem('sentinel', 'host-secret-storage')
  })
  // 清单声明了 allowed.example.com：这一个放行（对照，证明不是什么都拦），别的域名都拦。
  await page.route('https://allowed.example.com/**', (route) =>
    route.fulfill({ status: 200, body: 'ok', headers: { 'access-control-allow-origin': '*' } }),
  )
  const socket = `${SERVICE_URL.replace('http', 'ws')}/ws`
  await openPanel(page, {
    kind: 'extensionWidget',
    symbol: SIM1,
    width: 520,
    height: 420,
    settings: {
      extension: 'demo-widgets',
      widget: 'attack',
      params: JSON.stringify({ serviceUrl: SERVICE_URL, serviceSocket: socket }),
    },
  })
  const result = frameOf(page).locator('#result')
  await expect(result).toHaveCount(1, { timeout: 15_000 })
  const outcomes = Object.fromEntries(
    (JSON.parse(await result.innerText()) as { name: string; outcome: string }[]).map((item) => [
      item.name,
      item.outcome,
    ]),
  )
  const blocked = (name: string) => expect(outcomes[name], name).toMatch(/^blocked:/)
  for (const name of [
    'parent.window.katana',
    'parent.document',
    'document.cookie',
    'localStorage',
    'top.location',
    'fetch undeclared',
    'fetch service',
    'websocket service',
    'eval',
    'new Function',
    'popup',
  ])
    blocked(name)
  // 对照：声明过的域名放行。
  expect(outcomes['fetch declared'], JSON.stringify(outcomes)).toBe('got:200')
  // 拿到的值里不能有宿主页的机密。
  expect(JSON.stringify(outcomes)).not.toContain('host-secret')
  // 联网到没声明的域名的部件，格子头常驻写「扩展自取，未经数据集」。
  await expect(page.locator('.kc-extwidget-source')).toHaveText('扩展自取，未经数据集')
  // 被沙箱拦下的请求与调用写进宿主日志。
  await expect
    .poll(() =>
      page.evaluate(
        () => window.panelHarness.log.entries().filter((entry) => entry.message.includes('被沙箱拦下')).length,
      ),
    )
    .toBeGreaterThan(0)
})

test('extension-widget-busy-loop-stops-only-that-cell', async ({ page }) => {
  await serveExtensions(page)
  await openPanel(page, {
    kind: 'extensionWidget',
    symbol: SIM1,
    group: 'A',
    width: 520,
    height: 420,
    settings: WIDGET,
    peer: {
      kind: 'extensionWidget',
      symbol: SIM1,
      group: 'B',
      settings: { extension: 'demo-widgets', widget: 'spin' },
    },
  })
  // 死循环那一格：心跳回不来，宿主拆掉它的 iframe，格子写「已停止」并给「重载」。
  const spinning = page.locator('#pane2')
  await expect(spinning.getByText('已停止')).toBeVisible({ timeout: 20_000 })
  await expect(spinning.getByRole('button', { name: '重载' })).toBeVisible()
  await expect(spinning.locator('iframe')).toHaveCount(0)
  // 别的格子照常：换品种还跟着变。
  const frame = frameOf(page, '#pane')
  await expect(frame.getByTestId('symbol')).toHaveText(SIM1)
  await page.evaluate((symbol) => window.panelHarness.panelSymbol(symbol, 'harness'), SIM3)
  await expect(frame.getByTestId('symbol')).toHaveText(SIM3)
})

test('extension-widget-thrown-error-stops-the-cell-and-reload-brings-it-back', async ({ page }) => {
  await serveExtensions(page)
  await openPanel(page, {
    kind: 'extensionWidget',
    symbol: SIM1,
    width: 520,
    height: 420,
    settings: { extension: 'demo-widgets', widget: 'crash' },
  })
  await expect(page.getByText('已停止')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('部件抛了错')).toBeVisible()
  expect(requests.filter((path) => path.endsWith('dist/crash.js'))).toHaveLength(1)
  await page.getByRole('button', { name: '重载' }).click()
  // 重载是重新取脚本、重新建 iframe。
  await expect.poll(() => requests.filter((path) => path.endsWith('dist/crash.js')).length).toBe(2)
  await expect(page.getByText('已停止')).toBeVisible({ timeout: 15_000 })
})

test('extension-widget-unknown-widget-says-why', async ({ page }) => {
  await serveExtensions(page)
  await openPanel(page, {
    kind: 'extensionWidget',
    symbol: SIM1,
    width: 520,
    height: 420,
    settings: { extension: 'demo-widgets', widget: 'nope' },
  })
  await expect(page.getByText('装不上这个部件')).toBeVisible()
  await expect(page.getByText('里没有部件 nope')).toBeVisible()
  await expect(page.locator('iframe.kc-widget-frame')).toHaveCount(0)
})
