// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { laneClient } from './lanes'
import { SERVICE_URL } from './local-service-support'
import { SIM1, SIM3, openPanel } from './support'

// 扩展部件（规格 #2056 第 10 条、决策记录 0053）：夹具扩展 demo-widgets 的部件在沙箱 iframe 里跑。
// 夹具由 e2e/fixtures/extensions/build.mjs 打成单文件脚本，再经测试车道的 /__test/packs 装进本机服务的登记表；
// 页面与脚本由服务出在 `w-<随机>.localhost:<端口>` 子域下，每个部件一个站点，所以用浏览器的默认配置就能证明死循环只停那一格
// （不加任何站点隔离的启动参数；Chrome 153 的 headless shell 里实测，见决策记录 0053 第 8 条）。
// 完整的 Chromium（新无头模式，跟用户的 Chrome 一样默认开着站点隔离）；Playwright 默认的 headless shell 不做站点隔离，
// 所有 iframe 与宿主页挤在一个渲染进程里，那种环境证明不了「一格死循环只停那一格」（2026-11-15 在 Chromium 1243 实测）。
test.use({ channel: 'chromium' })
const OUT = resolve('node_modules', '.cache', 'katana-e2e', 'extensions')
const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
let installed = ''
test.beforeAll(async () => {
  execFileSync('node', ['e2e/fixtures/extensions/build.mjs'], { stdio: 'inherit' })
  installed = await lanes.installPack(join(OUT, 'demo-widgets'))
})
test.afterAll(async () => {
  if (installed) await lanes.removePack(installed)
})

/** 记下页面（含各部件 iframe）请求过的部件页地址（入口脚本内联在页面里，载一次页面就是取一次脚本）。 */
function trackScripts(page: Page): string[] {
  const urls: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/p/demo-widgets/')) urls.push(request.url())
  })
  return urls
}

const frameOf = (page: Page, pane = '') => page.frameLocator(`${pane} iframe.kc-widget-frame`)
const WIDGET = { extension: 'demo-widgets', widget: 'movers' }

test('extension-widget-table-follows-linked-symbol', async ({ page }) => {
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
  // 十几种越界办法一个一个试，连页面带车道在忙的机器上要三十多秒：放宽的是整条用例的总时限，断言一条不动。
  test.slow()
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
  // 部件 frame 发出去的请求：除了它自己的页面，只许去声明过的域名；别的都得是被 CSP 拦下的（请求没出浏览器）。
  const fromWidget: string[] = []
  const blockedByCsp = new Set<string>()
  page.on('request', (request) => {
    if (request.frame() !== page.mainFrame()) fromWidget.push(request.url())
  })
  page.on('requestfailed', (request) => {
    // Playwright 把 CSP 拦下的请求报成 errorText 'csp'。
    if (request.failure()?.errorText === 'csp') blockedByCsp.add(request.url())
  })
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
    'script src service',
    'script src declared host',
    'dynamic import',
    'webrtc',
    'eval',
    'new Function',
    'popup',
  ])
    blocked(name)
  // 网络上能看到的：部件 frame 只请求过自己的页面（子域名上的 /p/…）与声明过的域名；对本机服务与未声明域名的请求都是被 CSP 拦下的，没有一次出得去。
  expect(
    fromWidget.filter((url) => {
      const { hostname, pathname } = new URL(url)
      if (hostname.endsWith('.localhost') && pathname.startsWith('/p/')) return false
      if (hostname === 'allowed.example.com') return false
      return !blockedByCsp.has(url)
    }),
  ).toEqual([])
  expect([...blockedByCsp].some((url) => url.startsWith(SERVICE_URL))).toBe(true)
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
  // 要等心跳超时才拆，两格都要载页面：同上，只放宽总时限。
  test.slow()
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
  const scripts = trackScripts(page)
  await openPanel(page, {
    kind: 'extensionWidget',
    symbol: SIM1,
    width: 520,
    height: 420,
    settings: { extension: 'demo-widgets', widget: 'crash' },
  })
  await expect(page.getByText('已停止')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('部件抛了错')).toBeVisible()
  expect(scripts.filter((url) => url.includes('/p/demo-widgets/crash/'))).toHaveLength(1)
  await page.getByRole('button', { name: '重载' }).click()
  // 重载是重新取脚本、重新建 iframe。
  await expect.poll(() => scripts.filter((url) => url.includes('/p/demo-widgets/crash/')).length).toBe(2)
  await expect(page.getByText('已停止')).toBeVisible({ timeout: 15_000 })
})

test('extension-widget-navigating-the-frame-away-stops-the-cell', async ({ page }) => {
  await page.route('https://allowed.example.com/**', (route) => route.fulfill({ status: 200, body: 'ok' }))
  await openPanel(page, {
    kind: 'extensionWidget',
    symbol: SIM1,
    width: 520,
    height: 420,
    settings: { extension: 'demo-widgets', widget: 'nav' },
  })
  // 部件把自己的 frame 导航走：宿主见到页面第二次载入就拆掉它，格子写原因并给「重载」。
  await expect(page.getByRole('heading', { name: '已停止' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('部件试图跳转，已停止')).toBeVisible()
  await expect(page.locator('iframe.kc-widget-frame')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '重载' })).toBeVisible()
})

test('extension-widget-creating-a-child-frame-stops-the-cell', async ({ page }) => {
  await openPanel(page, {
    kind: 'extensionWidget',
    symbol: SIM1,
    width: 520,
    height: 420,
    settings: { extension: 'demo-widgets', widget: 'subframe' },
  })
  // srcdoc 子框架绕得过 WebRTC 锁定：宿主在心跳里发现框架数大于 0 就拆掉这一格。
  await expect(page.getByRole('heading', { name: '已停止' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('部件创建了子框架，已停止')).toBeVisible()
  await expect(page.locator('iframe.kc-widget-frame')).toHaveCount(0)
  const logs = await page.evaluate(() =>
    window.panelHarness.log
      .entries()
      .map((entry) => entry.message)
      .filter((message) => message.includes('已停止（subframe）')),
  )
  expect(logs.length).toBeGreaterThan(0)
})

test('extension-widget-huge-message-stops-the-cell-and-the-host-survives', async ({ page }) => {
  let crashed = false
  page.on('crash', () => (crashed = true))
  await openPanel(page, {
    kind: 'extensionWidget',
    symbol: SIM1,
    width: 520,
    height: 420,
    settings: { extension: 'demo-widgets', widget: 'big' },
  })
  // 64 MB 的一条调用：宿主不序列化它，量出超限就拆掉这一格。
  await expect(page.getByText('已停止')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('部件发消息太快')).toBeVisible()
  expect(crashed).toBe(false)
  await expect(page.locator('iframe.kc-widget-frame')).toHaveCount(0)
})

test('extension-widget-flooding-before-hello-stops-the-cell', async ({ page }) => {
  await openPanel(page, {
    kind: 'extensionWidget',
    symbol: SIM1,
    width: 520,
    height: 420,
    settings: { extension: 'demo-widgets', widget: 'flood' },
  })
  // 不握手、不 hello，只刷消息：洪泛闸从连接建起就数，不等握手。
  await expect(page.getByText('已停止')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('部件发消息太快')).toBeVisible()
  await expect(page.locator('iframe.kc-widget-frame')).toHaveCount(0)
})

test('extension-widget-unknown-widget-says-why', async ({ page }) => {
  await openPanel(page, {
    kind: 'extensionWidget',
    symbol: SIM1,
    width: 520,
    height: 420,
    settings: { extension: 'demo-widgets', widget: 'nope' },
  })
  await expect(page.getByText('装不上这个部件')).toBeVisible()
  await expect(page.getByText('的部件 nope')).toBeVisible()
  await expect(page.locator('iframe.kc-widget-frame')).toHaveCount(0)
})
