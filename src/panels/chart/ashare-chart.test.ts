// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect, type Browser } from '@playwright/test'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, it } from 'vite-plus/test'

// 与 TrialBar.test.tsx 一样挂载真实组件。断开连接和换色期间保留同一棵 React 树。
const fixture = `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { createStore } from '@tanstack/react-store'
import { I18nProvider } from '@lingui/react'
import { DEFAULT_OPTIONS } from '@katanaview/chart'
import { CAPABILITY_IDS } from '@katanaview/market/wire/protocol'
import { simBars, SIM_INSTRUMENTS } from '@katanaview/market/sim'
import { activateLocale, i18n } from '/src/i18n/i18n.ts'
import { serviceSources } from '/src/connections/sources/service-sources.ts'
import { PanelHostContext } from '/src/panels/kit/host.ts'
import { SymbolState } from '/src/panels/kit/symbol/SymbolState.tsx'
import { SingleTradeReplay } from '/src/panels/chart/replay/SingleTradeReplay.tsx'
import { applyAppearance, DEFAULT_APPEARANCE } from '/src/styles/appearance.ts'

await activateLocale('zh-CN')
const root = createRoot(document.getElementById('root'))
const render = child => root.render(h(I18nProvider, { i18n }, child))
if (location.hash === '#empty') {
  serviceSources.set([{ id: 'ashare', name: '沪市', venues: ['XSHG'], state: 'ready', scope: '测试', note: '测试',
    firstTime: 0, capabilities: Object.fromEntries(CAPABILITY_IDS.map(id => [id, { ok: true }])) }])
  const state = on => ({ prefs: { connections: [{ provider: 'ashare', on }] } })
  const store = createStore(state(true))
  let instruments = [{ ref: '000001.XSHG' }, { ref: '600519.XSHG' }]
  serviceSources.list()[0].directory = async () => ({ instruments, quotes: new Map() })
  render(h(PanelHostContext.Provider, { value: { store } },
    h(SymbolState, { ctx: { market: 'cn', instance: { id: 'chart' } }, resolved: { state: 'idle' }, quickConnect: true })))
  window.disconnect = () => store.setState(() => state(false))
  window.reconnect = () => {
    instruments = instruments.slice(1)
    store.setState(() => state(true))
  }
} else {
  const bars = simBars(SIM_INSTRUMENTS[0], 'M1', { now: Date.UTC(2026, 9, 8, 3), limit: 4 })
    .map(bar => ({ ...bar, open: 10, high: 13, low: 9, close: 12 }))
  const trade = { id: 't', side: 'long', entryTime: bars[1].time, exitTime: bars[3].time,
    entryPrice: 10, exitPrice: 12, quantity: 100, pnl: 200, open: false }
  const api = { mainSeries: () => ({ bars: () => bars }), options: () => ({ ...DEFAULT_OPTIONS,
    colors: { ...DEFAULT_OPTIONS.colors, up: '#00ff00', down: '#ff0000' } }) }
  const ctx = { settings: { barType: 'time', timeframe: 'M1' } }
  const focus = { symbol: '600519.XSHG', runKey: 'run', trade }
  const setColors = choice => {
    const element = document.getElementById('root')
    element.style.setProperty('--pnl-up', choice === 'auto' ? '#ff0000' : '#00ff00')
    element.style.setProperty('--pnl-up-area', choice === 'auto' ? '#ff0000' : '#00ff00')
    element.style.setProperty('--pnl-down', choice === 'auto' ? '#00ff00' : '#ff0000')
    element.style.setProperty('--pnl-down-area', choice === 'auto' ? '#00ff00' : '#ff0000')
    applyAppearance(document.documentElement, { ...DEFAULT_APPEARANCE, updownChoice: choice }, false)
  }
  setColors('intl')
  window.followMarket = () => setColors('auto')
  render(h(SingleTradeReplay, { api, ctx, focus }))
}
`

let server: ViteDevServer
let browser: Browser
beforeAll(async () => {
  server = await createServer({
    cacheDir: 'node_modules/.vite-ashare-chart',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'ashare-chart-test',
        resolveId: (id) => (id === '/fixture.js' ? '\0ashare-chart.js' : undefined),
        load: (id) => (id === '\0ashare-chart.js' ? fixture : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/fixture') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await vite.transformIndexHtml(
                '/fixture',
                '<div id="root"></div><script type="module" src="/fixture.js"></script>',
              ),
            )
          })
        },
      },
    ],
  })
  await server.listen()
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

it('同一沪市源移除指数后重连，空图不再推荐指数', async () => {
  const page = await browser.newPage()
  try {
    const index = page.getByRole('button', { name: '打开 上证指数' })
    // 首次预构建可能使页面的模块请求失效，只在挂载阶段重新打开（同 TrialBar.test.tsx）。
    await expect(async () => {
      await page.goto(`${server.resolvedUrls!.local[0]}fixture#empty`)
      await index.waitFor({ timeout: 30_000 })
    }).toPass({ timeout: 100_000 })
    await page.evaluate('disconnect()')
    await expect(index).toHaveCount(0)
    await page.evaluate('reconnect()')
    await expect(page.getByRole('button', { name: '选择品种' })).toBeVisible()
    await expect(index).toHaveCount(0)
  } finally {
    await page.close()
  }
}, 120_000)

it('回放暂停在开仓后切换涨跌色，阳线与开仓箭头一起换色并保留进度', async () => {
  const page = await browser.newPage()
  try {
    const pause = page.getByRole('button', { name: '暂停' })
    await expect(async () => {
      await page.goto(`${server.resolvedUrls!.local[0]}fixture#replay`)
      await pause.waitFor({ timeout: 30_000 })
    }).toPass({ timeout: 100_000 })
    await pause.click()
    const next = page.getByRole('button', { name: '下一根' })
    await next.click()
    const colors = () =>
      page.locator('canvas').evaluateAll((canvases) => {
        const result = new Set<string>()
        for (const canvas of canvases as HTMLCanvasElement[]) {
          const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data
          if (!pixels) continue
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] === 255 && pixels[i + 1] === 0 && pixels[i + 2] === 0) result.add('red')
            if (pixels[i] === 0 && pixels[i + 1] === 255 && pixels[i + 2] === 0) result.add('green')
          }
        }
        return [...result]
      })
    await expect.poll(colors).toEqual(['green'])
    await page.evaluate('followMarket()')
    await expect.poll(colors).toEqual(['red'])
    await expect(page.getByText(/开多/)).toBeVisible()
    await next.click()
    await expect.poll(colors).toEqual(['red'])
  } finally {
    await page.close()
  }
}, 120_000)
