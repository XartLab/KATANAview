// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 外部小组件（#727，决策记录 0040）：面板插入 TradingView 的加载脚本，脚本换成指向 tradingview-widget.com 的 iframe；面板头常驻来源文字。
// 不真的出网：到 TradingView 的请求一律拦下。能连上的那一遍用一个替身加载脚本（跟真脚本一样经 document.currentScript 读配置、
// 把自己换成 iframe）；连不上的那一遍把请求打断，面板显示空态。

const SOURCE = 'TradingView 数据 · 只做参考'
const TRADINGVIEW = /^https:\/\/([a-z0-9-]+\.)*(tradingview|tradingview-widget)\.com\//

// 替身加载脚本：读 script 里的 JSON，换成 iframe（真脚本的 _iframeSrcBase：<host>/embed-widget/<id>/）。
const STUB_LOADER = `(() => {
  const script = document.currentScript
  const config = JSON.parse(script.textContent)
  const id = /embed-widget-(.+)\\.js$/.exec(script.src)[1]
  const frame = document.createElement('iframe')
  frame.title = 'TradingView ' + id
  frame.style.width = '100%'
  frame.style.height = '100%'
  frame.src = 'https://www.tradingview-widget.com/embed-widget/' + id + '/?locale=' + config.locale
  frame.dataset.config = JSON.stringify(config)
  script.replaceWith(frame)
})()`

async function serveTradingView(page: Page) {
  const requests: string[] = []
  await page.route(TRADINGVIEW, async (route) => {
    const url = route.request().url()
    requests.push(url)
    if (url.endsWith('.js')) await route.fulfill({ contentType: 'text/javascript', body: STUB_LOADER })
    else
      await route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><body style="background:#141311">widget</body>',
      })
  })
  return requests
}

async function open(page: Page, settings: Record<string, string>) {
  await openPanel(page, { kind: 'web', symbol: null, connect: false, settings, width: 680, height: 360 })
}

test('external-widget-embeds-tradingview', async ({ page }) => {
  const requests = await serveTradingView(page)
  await open(page, { widget: 'stockHeatmap' })
  const pane = page.locator('#pane')
  await expect(pane.getByText(SOURCE)).toBeVisible()
  await expect(pane.getByText('股票热力图')).toBeVisible()
  const frame = pane.locator('iframe')
  await expect(frame).toHaveAttribute('src', /^https:\/\/www\.tradingview-widget\.com\/embed-widget\/stock-heatmap\//)
  const config = JSON.parse((await frame.getAttribute('data-config'))!)
  expect(config).toMatchObject({ locale: 'zh_CN', colorTheme: 'dark', dataSource: 'SPX500' })
  expect(requests[0]).toBe('https://s3.tradingview.com/external-embedding/embed-widget-stock-heatmap.js')
  // iframe 有实际大小：填满头下面的格子，不是零尺寸。
  const box = (await frame.boundingBox())!
  expect(box.width).toBeGreaterThan(300)
  expect(box.height).toBeGreaterThan(200)
})

test('external-widget-symbol-widget-uses-own-code', async ({ page }) => {
  await serveTradingView(page)
  await open(page, { widget: 'technicalAnalysis', tvSymbol: 'NYSE:IBM' })
  const frame = page.locator('#pane iframe')
  await expect(frame).toHaveAttribute('src', /\/embed-widget\/technical-analysis\//)
  expect(JSON.parse((await frame.getAttribute('data-config'))!)).toMatchObject({ symbol: 'NYSE:IBM' })
  await expect(page.locator('#pane').getByText(SOURCE)).toBeVisible()
})

test('external-widget-unreachable-shows-empty-state', async ({ page }) => {
  await page.route(TRADINGVIEW, (route) => route.abort('internetdisconnected'))
  await open(page, { widget: 'economicCalendar' })
  const pane = page.locator('#pane')
  await expect(pane.getByRole('status')).toContainText('连不上 TradingView')
  await expect(pane.getByText(SOURCE)).toBeVisible()
  await expect(pane.locator('iframe')).toHaveCount(0)
})

test('external-widget-retry-after-reconnect', async ({ page }) => {
  let reachable = false
  await page.route(TRADINGVIEW, async (route) => {
    if (!reachable) return route.abort('internetdisconnected')
    const url = route.request().url()
    if (url.endsWith('.js')) await route.fulfill({ contentType: 'text/javascript', body: STUB_LOADER })
    else await route.fulfill({ contentType: 'text/html', body: '<!doctype html>widget' })
  })
  await open(page, { widget: 'topStories' })
  const pane = page.locator('#pane')
  await expect(pane.getByRole('status')).toContainText('连不上 TradingView')
  reachable = true
  await pane.getByRole('button', { name: '重试' }).click()
  await expect(pane.locator('iframe')).toHaveAttribute('src', /\/embed-widget\/timeline\//)
  await expect(pane.getByRole('status')).toHaveCount(0)
})

// 一个小组件加载失败后，换成另一个小组件（或改代码）就重新去取，不用再点「重试」（Codex 审查 #1294）。
test('external-widget-failure-does-not-stick-to-next-widget', async ({ page }) => {
  await page.route(TRADINGVIEW, async (route) => {
    const url = route.request().url()
    if (url.includes('embed-widget-events')) return route.abort('internetdisconnected')
    if (url.endsWith('.js')) await route.fulfill({ contentType: 'text/javascript', body: STUB_LOADER })
    else await route.fulfill({ contentType: 'text/html', body: '<!doctype html>widget' })
  })
  await open(page, { widget: 'economicCalendar' })
  const pane = page.locator('#pane')
  await expect(pane.getByRole('status')).toContainText('连不上 TradingView')
  await page.evaluate(() => window.panelHarness.settings({ widget: 'topStories' }))
  await expect(pane.locator('iframe')).toHaveAttribute('src', /\/embed-widget\/timeline\//)
  await expect(pane.getByRole('status')).toHaveCount(0)
})
