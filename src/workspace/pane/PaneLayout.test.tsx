// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, type Browser } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { warmUp } from '../../ui/browser-test-support'

// 在 Chromium 里挂实际分格树与下单表单 reducer，输入不经过控制器或订单网关。
const fixture = `
import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '@lingui/react'
import { activateLocale, i18n } from '/src/i18n/i18n.ts'
import { PaneLayout } from '/src/workspace/pane/PaneLayout.tsx'
import { createPresetTree } from '/src/workspace/pane/split-tree.ts'
import { useTicketFormState } from '/src/panels/order-ticket/use-ticket-form-state.ts'

function Ticket() {
  const { state, dispatch } = useTicketFormState('ETHUSDT.OKX', null)
  return ['price','stopLoss'].map(key => h('input', {
    key, name:key, value:state.prices[key],
    onChange:event=>dispatch({type:'setPrice',key,value:event.target.value})
  }))
}
function Desk() {
  const [preset, setPreset] = useState('4-cols')
  const tree = createPresetTree(preset, ['ticket','chart','book','watch'])
  return h('main', null,
    h('button',{onClick:()=>setPreset(preset==='4-cols'?'4-grid':'4-cols')},'switch'),
    h(PaneLayout,{tree,hiddenPanes:[],onResize:()=>{},renderPane:id=>id==='ticket'?h(Ticket):id}))
}
activateLocale('zh-CN').then(()=>createRoot(document.body.appendChild(document.createElement('div'))).render(h(I18nProvider,{i18n},h(Desk))))
`
let server: ViteDevServer
let browser: Browser
let origin: string

beforeAll(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('../../../', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'pane-layout-test-fixture',
        resolveId: (id) => (id === '/__pane_layout_test__.js' ? '\0pane-layout-test.js' : undefined),
        load: (id) => (id === '\0pane-layout-test.js' ? fixture : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__pane_layout_test__') return next()
            res.setHeader('Content-Type', 'text/html')
            const html = '<script type="module" src="/__pane_layout_test__.js"></script>'
            res.end(await vite.transformIndexHtml('/__pane_layout_test__', html))
          })
        },
      },
    ],
  })
  await server.listen()
  origin = server.resolvedUrls!.local[0]!
  // 跟 ToolCard.test.tsx 一样：Windows 上 headless_shell 可能起不来，用完整 Chromium
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
  await warmUp(browser, server, '/__pane_layout_test__')
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

it('四列与 2×2 往返时，原下单输入节点、限价和止损草稿都保留', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}__pane_layout_test__`)
    const price = page.locator('input[name=price]')
    const stopLoss = page.locator('input[name=stopLoss]')
    await price.fill('3200')
    await stopLoss.fill('3150')
    const original = await price.elementHandle()
    for (const rows of [2, 0]) {
      await page.getByRole('button', { name: 'switch' }).click()
      await page
        .locator('.kc-split-column')
        .first()
        .waitFor({ state: rows ? 'attached' : 'detached' })
      expect(await price.evaluate((input, before) => input === before, original)).toBe(true)
      expect(await price.inputValue()).toBe('3200')
      expect(await stopLoss.inputValue()).toBe('3150')
    }
  } finally {
    await page.close()
  }
})
