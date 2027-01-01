// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, type Browser } from '@playwright/test'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { warmUp } from './browser-test-support'

// 真浏览器里量真的动画对象：只有鼠标点出来的才动。
const fixture = `
import { createElement as h, useRef } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { usePageMotion } from '/src/ui/board-motion.ts'
function Board({ page }) {
  const root = useRef(null)
  usePageMotion(root, page)
  return h('div', { ref: root }, h('div', { className: 'kc-board-page', 'data-shown': 'true' }, h('p', { className: 'kc-board-tile' }, '格子')))
}
const root = createRoot(document.querySelector('main'))
window.show = (page) => {
  for (const old of document.getAnimations()) old.cancel()
  flushSync(() => root.render(h(Board, { page })))
  return document.getAnimations().map((move) => move.effect.getKeyframes()[0].translate)
}
window.show(0)
`

let server: ViteDevServer
let browser: Browser

beforeAll(async () => {
  server = await createServer({
    cacheDir: 'node_modules/.vite-motion-test',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'motion-test',
        resolveId: (id) => (id === '/__motion.js' ? '\0motion.js' : undefined),
        load: (id) => (id === '\0motion.js' ? fixture : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__motion') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await vite.transformIndexHtml(
                '/__motion',
                '<main style="width:424px"></main><script type="module" src="/__motion.js"></script>',
              ),
            )
          })
        },
      },
    ],
  })
  await server.listen()
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
  await warmUp(browser, server, '/__motion')
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

it('鼠标点的换页从那一侧进来；时间自己翻页、键盘切换立刻到位', async () => {
  const page = await browser.newPage()
  const show = (index: number) =>
    page.evaluate((at) => (window as unknown as { show: (at: number) => string[] }).show(at), index)
  try {
    await page.goto(`${server.resolvedUrls!.local[0]}__motion`)
    const tile = page.getByText('格子')
    await tile.waitFor({ timeout: 60_000 })
    expect(await show(1)).toEqual([])
    await tile.click()
    expect(await show(2)).toEqual(['36px'])
    await tile.click()
    expect(await show(1)).toEqual(['-36px'])
    await tile.click()
    await page.keyboard.press('ArrowRight')
    expect(await show(2)).toEqual([])
  } finally {
    await page.close()
  }
})
