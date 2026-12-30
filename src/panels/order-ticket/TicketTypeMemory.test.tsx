// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, type Browser } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { warmUp } from '../../ui/browser-test-support'

// 单测环境没有 DOM：真浏览器里挂真组件，票据的页签用同样结构的替身。
const fixture = `
import { createElement as h, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { TicketTypeMemory } from '/src/panels/order-ticket/TicketTypeMemory.tsx'

function Ticket({ panel, fromChart }) {
  const priced = useRef(fromChart)
  const [type, setType] = useState('limit')
  const tab = value => h('button', { role: 'tab', 'aria-selected': type === value, onClick: () => setType(value) }, value)
  return h('div', null, h('div', { 'data-slot': 'ticket-type' }, tab('limit'), tab('market')), h(TicketTypeMemory, { panel, priced }))
}
const settle = () => new Promise(done => setTimeout(done, 30))
const open = new Map()
window.ticketTest = {
  // 换账户、换品种就是换 key 重新挂载，跟关掉再开一样从头来
  async mount(panel, fromChart = false) {
    open.get(panel)?.root.unmount()
    const box = document.body.appendChild(document.createElement('div'))
    const root = createRoot(box)
    open.set(panel, { root, box })
    flushSync(() => root.render(h(Ticket, { panel, fromChart })))
    await settle()
    return this.type(panel)
  },
  type: panel => open.get(panel).box.querySelector('[aria-selected=true]').textContent,
  async pick(panel, index) {
    open.get(panel).box.querySelectorAll('button')[index].click()
    await settle()
  },
}
`
type TicketTest = {
  mount(panel: string, fromChart?: boolean): Promise<string>
  type(panel: string): string
  pick(panel: string, index: number): Promise<void>
}

let server: ViteDevServer
let browser: Browser
let origin: string

beforeAll(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('../../../', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'ticket-type-test-fixture',
        resolveId: (id) => (id === '/__ticket_type_test__.js' ? '\0ticket-type-test.js' : undefined),
        load: (id) => (id === '\0ticket-type-test.js' ? fixture : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__ticket_type_test__') return next()
            res.setHeader('Content-Type', 'text/html')
            const html = '<script type="module" src="/__ticket_type_test__.js"></script>'
            res.end(await vite.transformIndexHtml('/__ticket_type_test__', html))
          })
        },
      },
    ],
  })
  await server.listen()
  origin = server.resolvedUrls!.local[0]!
  // 跟 ToolCard.test.tsx 一样：Windows 上 headless_shell 可能起不来，用完整 Chromium
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
  await warmUp(browser, server, '/__ticket_type_test__')
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

it('每个下单面板记自己的限价、市价：别的面板选了市价，停在限价的这个重新挂上仍是限价', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}__ticket_type_test__`)
    await page.waitForFunction('window.ticketTest')
    const seen = await page.evaluate(async () => {
      const t = (window as unknown as { ticketTest: TicketTest }).ticketTest
      const out: Record<string, string> = {}
      await t.mount('甲')
      await t.mount('乙')
      await t.pick('乙', 1)
      out['甲没点过，乙选市价后重新挂上'] = await t.mount('甲')
      out['乙重新挂上'] = await t.mount('乙')
      out['第一次打开的面板跟最近一次选的'] = await t.mount('丙')
      out['从图上点价打开'] = await t.mount('乙', true)
      out['点价后再换品种'] = await t.mount('乙')
      return out
    })
    expect(seen).toEqual({
      '甲没点过，乙选市价后重新挂上': 'limit',
      乙重新挂上: 'market',
      第一次打开的面板跟最近一次选的: 'market',
      从图上点价打开: 'limit',
      点价后再换品种: 'limit',
    })
  } finally {
    await page.close()
  }
}, 60_000)
