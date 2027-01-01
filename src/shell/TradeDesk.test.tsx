// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect as expectPage, type Browser } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { warmUp } from '../ui/browser-test-support'

// 台账连续更新时，TradeDesk 只重画底栏叶子（复盘计数、最近平仓、当前账户），不重画整个画布（#3570）。
const fixture = `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '@lingui/react'
import { BTC_PERP, trade } from '@katanaview/ledger/testing'
import { i18n } from '/src/i18n/i18n.ts'
import { PanelHostContext } from '/src/panels/kit/host.ts'
import { TradeDesk } from '/src/shell/TradeDesk.tsx'
import { createConsoleController } from '/src/workspace/store.ts'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY } from '/src/workspace/model.ts'

const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
const controller = createConsoleController({
  getItem: key => data.get(key) ?? null,
  setItem: (key, value) => data.set(key, value),
})
await controller.ledger.ready
controller.ledger.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
const created = controller.ledger.action({ type: 'account.create', name: '测试账户', currency: 'USDT' }, 'ui')
const accountId = created.id
const workspace = controller.activeWorkspace()

let canvasRenders = 0
const children = hidden => {
  canvasRenders += 1
  return h('div', { 'data-testid': 'desk-canvas', 'data-hidden': String(hidden.length) }, 'canvas')
}

createRoot(document.getElementById('root')).render(
  h(
    I18nProvider,
    { i18n },
    h(PanelHostContext.Provider, { value: controller }, h(TradeDesk, { workspace, controller }, children)),
  ),
)

window.deskTest = {
  renders: () => canvasRenders,
  burst(count) {
    for (let i = 0; i < count; i += 1) {
      controller.ledger.action(
        {
          type: 'trade.add',
          account: accountId,
          trades: [trade(i * 2 + 1, 'buy', '1', '100'), trade(i * 2 + 2, 'sell', '1', String(101 + i))],
        },
        'ui',
      )
      controller.execution.store.setState(state => ({ ...state, version: state.version + 1 }))
    }
  },
}
`

type DeskTest = {
  renders(): number
  burst(count: number): void
}

let server: ViteDevServer
let browser: Browser
let origin: string

beforeAll(async () => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  server = await createServer({
    root,
    cacheDir: fileURLToPath(new URL('../../node_modules/.vite-trade-desk-test', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'trade-desk-test-fixture',
        resolveId: (id) => (id === '/__trade_desk_test__.js' ? '\0trade-desk-test.js' : undefined),
        load: (id) => (id === '\0trade-desk-test.js' ? fixture : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__trade_desk_test__') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await vite.transformIndexHtml(
                '/__trade_desk_test__',
                '<div id="root"></div><script type="module" src="/__trade_desk_test__.js"></script>',
              ),
            )
          })
        },
      },
    ],
  })
  await server.listen()
  origin = server.resolvedUrls!.local[0]
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
  await warmUp(browser, server, '/__trade_desk_test__')
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

it('台账与执行状态连续更新时，TradeDesk 只重画底栏叶子，不重画整个画布（#3570）', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}__trade_desk_test__`)
    await page.waitForFunction('window.deskTest')
    await expectPage(page.locator('.kc-trade-account')).toContainText('测试账户')
    const before = await page.evaluate(() => (window as unknown as { deskTest: DeskTest }).deskTest.renders())
    await page.evaluate(() => (window as unknown as { deskTest: DeskTest }).deskTest.burst(10))
    await expectPage(page.locator('.kc-trade-count')).toHaveText('10')
    const after = await page.evaluate(() => (window as unknown as { deskTest: DeskTest }).deskTest.renders())
    expect(after).toBe(before)
  } finally {
    await page.close()
  }
})
