// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 分析组件里散点的 ChartGPU 画法（#1900）：单层散点在 WebGPU 可用时用 ChartGPU 画，不可用回落到 Vega。
// 断言用户看到的：画布上有涨、跌两种语义色的像素、悬停出提示。ChartGPU 的画布是 WebGPU 的，2d 的 getImageData 读不到，
// 所以读整块图的截图（页面里解码）。默认的 Playwright Chromium 没有 WebGPU 适配器：ChartGPU 的用例按适配器有没有跳过，
// 回落的用例照常跑。本地要跑 ChartGPU 的用例：E2E_WEBGPU=1（用本机装的 Chrome，带 --enable-unsafe-webgpu）。
if (process.env.E2E_WEBGPU === '1') test.use({ channel: 'chrome', launchOptions: { args: ['--enable-unsafe-webgpu'] } })

const SIMS = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM', 'SIM3USDT.SIM', 'SIM4USDT.SIM']
const lists = [{ id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort: null }]

// 一份纯散点的工具（强弱象限有七层，不在 ChartGPU 认得的那一类里）：自选里每个品种一个点，涨绿跌红，悬停写品种与数值。
const tool = {
  title: 'Scatter',
  dataModel: { symbol: '' },
  components: [
    { id: 'root', component: 'Column', children: ['plot'] },
    {
      id: 'plot',
      component: 'Plot',
      label: 'scatter',
      spec: {
        data: { name: 'rows' },
        height: 280,
        mark: { type: 'point', filled: true },
        encoding: {
          x: { field: 'change', type: 'quantitative', axis: { title: 'Change', format: '.1~%' } },
          y: { field: 'volatility', type: 'quantitative', axis: { title: 'Volatility', format: '.2~%' } },
          color: { field: 'side', type: 'nominal', scale: { domain: ['up', 'down'], range: 'tone' }, legend: null },
          tooltip: [
            { field: 'symbol', type: 'nominal', title: 'Symbol' },
            { field: 'change', type: 'quantitative', title: 'Change', format: '+.2%' },
          ],
        },
      },
      data: {
        rows: {
          call: 'transform',
          args: {
            input: {
              call: 'stats',
              args: { symbols: { path: '/watchlist' }, interval: { path: '/interval' }, count: { path: '/count' } },
            },
            steps: [
              { filter: 'isValid(datum.change) && isValid(datum.volatility)' },
              { calculate: "datum.change >= 0 ? 'up' : 'down'", as: 'side' },
            ],
          },
        },
      },
    },
  ],
}

// 超过 50_000 行（#1922）：模拟数据集 sim.movers 的 rows 参数把排行补到 6 万行（点铺成一片）。
const bigTool = {
  title: 'Big scatter',
  dataModel: {},
  components: [
    { id: 'root', component: 'Column', children: ['plot'] },
    {
      id: 'plot',
      component: 'Plot',
      label: 'big scatter',
      spec: {
        data: { name: 'rows' },
        height: 280,
        mark: { type: 'point', filled: true },
        encoding: {
          x: { field: 'changePercent', type: 'quantitative', axis: { title: 'Change' } },
          y: { field: 'last', type: 'quantitative', axis: { title: 'Last' } },
        },
      },
      data: { rows: { call: 'query', args: { dataset: 'sim.movers', params: { rows: 60_000 } } } },
    },
  ],
}

const open = (page: Page, definition: unknown = tool) =>
  openPanel(page, {
    kind: 'analysis',
    symbol: SIM1,
    group: 'A',
    width: 560,
    height: 420,
    watchlists: lists,
    settings: { definition: JSON.stringify(definition) },
  })

/** 图的截图里接近某个主题色（CSS 变量）的像素：数量，和一个「点心」（周围一圈都是这个色的像素，CSS 像素坐标，相对图的左上角）。 */
async function near(page: Page, token: string) {
  const png = (await page.locator('.kc-an-plot').screenshot()).toString('base64')
  return page.evaluate(
    async ([data, name]) => {
      const probe = document.createElement('span')
      probe.style.color = `var(${name})`
      document.body.append(probe)
      const [r, g, b] = getComputedStyle(probe).color.match(/\d+/g)!.map(Number)
      probe.remove()
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0)
      const { data: px, width, height } = context.getImageData(0, 0, canvas.width, canvas.height)
      const hit = (x: number, y: number) => {
        if (x < 0 || y < 0 || x >= width || y >= height) return false
        const i = (y * width + x) * 4
        return Math.abs(px[i] - r) + Math.abs(px[i + 1] - g) + Math.abs(px[i + 2] - b) < 40
      }
      const ratio = image.width / (document.querySelector('.kc-an-plot') as HTMLElement).clientWidth
      let count = 0
      let center: { x: number; y: number } | null = null
      const step = Math.max(2, Math.round(2 * ratio))
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++)
          if (hit(x, y)) {
            count++
            if (!center && hit(x - step, y) && hit(x + step, y) && hit(x, y - step) && hit(x, y + step))
              center = { x: x / ratio, y: y / ratio }
          }
      return { count, center }
    },
    [png, token] as const,
  )
}

const hasAdapter = (page: Page) =>
  page.evaluate(async () => {
    try {
      return !!navigator.gpu && (await navigator.gpu.requestAdapter()) !== null
    } catch {
      return false
    }
  })

test('analysis-scatter-gpu：WebGPU 可用时 ChartGPU 画出涨、跌两色的点，悬停出提示', async ({ page }) => {
  await page.goto('/panel.html')
  test.skip(!(await hasAdapter(page)), '这台机器的浏览器没有 WebGPU 适配器（本地用 E2E_WEBGPU=1 跑）')
  await open(page)
  // ChartGPU 叠几层画布（图、叠加层……），不数个数
  await expect(page.locator('.kc-an-plot-gpu canvas').first()).toBeVisible()
  // Vega 的 canvas 不该出现
  await expect(page.locator('.kc-an-plot:not(.kc-an-plot-gpu) canvas')).toHaveCount(0)
  await expect.poll(async () => (await near(page, '--div-pos')).count).toBeGreaterThan(20)
  await expect.poll(async () => (await near(page, '--div-neg')).count).toBeGreaterThan(20)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
  // 悬停一个涨色的点：出现提示，写着这个品种
  const up = (await near(page, '--div-pos')).center!
  const box = (await page.locator('.kc-an-plot-gpu').boundingBox())!
  await page.mouse.move(box.x + up.x, box.y + up.y)
  await expect(page.locator('.kc-an-tip')).toBeVisible()
  await expect(page.locator('.kc-an-tip')).toContainText('Change')
  await expect(page.locator('.kc-an-tip')).toContainText('SIM')
  await page.mouse.move(box.x + 1, box.y + 1)
  await expect(page.locator('.kc-an-tip')).toHaveCount(0)
  expect(box.width).toBeGreaterThan(300)
  expect(box.height).toBeGreaterThan(200)
})

test('analysis-scatter-gpu：没有 navigator.gpu 时回落到 Vega，图照样画出来', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true })
  })
  await open(page)
  await expect(page.locator('.kc-an-plot canvas')).toHaveCount(1)
  await expect(page.locator('.kc-an-plot-gpu')).toHaveCount(0)
  // 画布上有涨、跌两色的点（Vega 的 canvas 是 2d，直接读像素）
  const count = (token: string) =>
    page.evaluate((name) => {
      const probe = document.createElement('span')
      probe.style.color = `var(${name})`
      document.body.append(probe)
      const [r, g, b] = getComputedStyle(probe).color.match(/\d+/g)!.map(Number)
      probe.remove()
      const canvas = document.querySelector<HTMLCanvasElement>('.kc-an-plot canvas')!
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
      let n = 0
      for (let i = 0; i < data.length; i += 4)
        if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) < 24) n++
      return n
    }, token)
  await expect.poll(() => count('--div-pos')).toBeGreaterThan(20)
  await expect.poll(() => count('--div-neg')).toBeGreaterThan(20)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('analysis-scatter-gpu：WebGPU 下超过 50_000 行的散点全量画出，点铺满图', async ({ page }) => {
  await page.goto('/panel.html')
  test.skip(!(await hasAdapter(page)), '这台机器的浏览器没有 WebGPU 适配器（本地用 E2E_WEBGPU=1 跑）')
  await open(page, bigTool)
  await expect(page.locator('.kc-an-plot-gpu canvas').first()).toBeVisible()
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
  // 6 万个点铺成两大块：每个色的像素远多于几个点能画出的（9px 点约 64 个像素）
  // 没有色字段时点是强调色；6 万个点铺满图、叠在一起，叠出来的半透明色多不再接近纯强调色，实测 dpr-1 约 950 个像素：
  // 门槛取 500，多于 4 个点（9px 点约 64 个像素，dpr-1 下）画得出的，也就是不是只画了一点点。
  await expect.poll(async () => (await near(page, '--signal-orange')).count, { timeout: 30_000 }).toBeGreaterThan(500)
})

test('analysis-scatter-gpu：没有 WebGPU 时超过 50_000 行照旧不画，写出原因', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true })
  })
  await open(page, bigTool)
  await expect(page.locator('.kc-an-plot-empty')).toContainText('50000')
  await expect(page.locator('.kc-an-plot canvas')).toHaveCount(0)
})
