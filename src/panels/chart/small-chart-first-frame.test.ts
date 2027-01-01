// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect as expectPage, type Browser } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, it } from 'vite-plus/test'

// 小格子的图第一帧就得是收好边栏的样子：上层的 useLayoutEffect（上屏前最后一个时机）里已经看得到 data-small。
const fixture = `
import { createElement as h, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { useSmallChart } from '/src/panels/chart/use-small-chart.ts'

function Chart() {
  const ref = useSmallChart('p1', false)
  return h('div', { ref, id: 'chart', style: { width: '320px', height: '300px' } })
}
function Probe() {
  useLayoutEffect(() => {
    document.body.dataset.first = String(document.getElementById('chart').hasAttribute('data-small'))
  }, [])
  return h(Chart)
}
createRoot(document.getElementById('root')).render(h(Probe))
`

let server: ViteDevServer
let browser: Browser

beforeAll(async () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  server = await createServer({
    root,
    cacheDir: fileURLToPath(new URL('../../../node_modules/.vite-small-chart-test', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'small-chart-test-fixture',
        resolveId: (id) => (id === '/__small_chart_test__.js' ? '\0small-chart-test.js' : undefined),
        load: (id) => (id === '\0small-chart-test.js' ? fixture : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__small_chart_test__') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await vite.transformIndexHtml(
                '/__small_chart_test__',
                '<div id="root"></div><script type="module" src="/__small_chart_test__.js"></script>',
              ),
            )
          })
        },
      },
    ],
  })
  await server.listen()
  // Windows 上单独的 headless_shell 可能在创建进程时返回 EFTYPE。使用同版 Playwright 完整 Chromium 的无头模式。
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

it('小格子的图首帧就收着边栏，不是画出来再收', async () => {
  const page = await browser.newPage()
  try {
    await expectPage(async () => {
      await page.goto(`${server.resolvedUrls!.local[0]}__small_chart_test__`)
      await page.locator('body[data-first]').waitFor({ timeout: 30_000 })
    }).toPass({ timeout: 100_000 })
    await expectPage(page.locator('body')).toHaveAttribute('data-first', 'true')
  } finally {
    await page.close()
  }
}, 120_000)
