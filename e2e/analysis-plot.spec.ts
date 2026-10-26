// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 分析组件的图与输入控件（决策记录 0039，#1026）：三个示例工具接服务测试车道里的模拟行情。
// 断言用户看到的：画布上有画出来的像素（不是元素在不在）、切下拉后画面变了、改输入后读数变了、改动写回面板设置。
// 不做截图对比：基线要在 Playwright 官方镜像里生成，交给 CI（见 docs/contributing/testing.md）。

const SIMS = ['SIM1USDT.P@sim', 'SIM2USDT.P@sim', 'SIM3USDT@sim', 'SIM4USDT@sim']
const lists = [{ id: 'w-main', name: '主力', items: SIMS.map((ref) => ({ type: 'symbol', ref })), sort: null }]

/** 画布上跟背景色不同的像素数、强调色（橙）的像素数、整张画布的指纹。 */
const pixels = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.kc-an-plot canvas')
    if (!canvas) return null
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    let other = 0
    let accent = 0
    let hash = 0
    for (let i = 0; i < data.length; i += 4) {
      if (Math.abs(data[i] - data[0]) + Math.abs(data[i + 1] - data[1]) + Math.abs(data[i + 2] - data[2]) > 30) other++
      if (data[i] > 200 && data[i + 1] < 140 && data[i + 2] < 80) accent++
      hash = (hash * 31 + data[i] + data[i + 1] * 3 + data[i + 2] * 7) | 0
    }
    return { other, accent, hash, width: canvas.width, height: canvas.height }
  })

/** 画布上接近某个主题色（CSS 变量）的像素数，和这些像素的中心（画布坐标）。 */
const near = (page: Page, token: string) =>
  page.evaluate((name) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${name})`
    document.body.append(probe)
    const [r, g, b] = getComputedStyle(probe).color.match(/\d+/g)!.map(Number)
    probe.remove()
    const canvas = document.querySelector<HTMLCanvasElement>('.kc-an-plot canvas')
    if (!canvas) return null
    const { data, width } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    let count = 0
    let sx = 0
    let sy = 0
    for (let i = 0; i < data.length; i += 4)
      if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) < 24) {
        count++
        sx += (i / 4) % width
        sy += Math.floor(i / 4 / width)
      }
    return { count, x: count ? sx / count : 0, y: count ? sy / count : 0, ratio: canvas.width / canvas.clientWidth }
  }, token)

/** 画布上接近某个主题色的像素，横向铺开多宽（CSS 像素）：全饱和的极值只在一根柱上，所以窄。 */
const spread = (page: Page, token: string) =>
  page.evaluate((name) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${name})`
    document.body.append(probe)
    const [r, g, b] = getComputedStyle(probe).color.match(/\d+/g)!.map(Number)
    probe.remove()
    const canvas = document.querySelector<HTMLCanvasElement>('.kc-an-plot canvas')!
    const { data, width } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    let min = Infinity
    let max = -Infinity
    for (let i = 0; i < data.length; i += 4)
      if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) < 24) {
        const x = (i / 4) % width
        min = Math.min(min, x)
        max = Math.max(max, x)
      }
    return max < min ? 0 : (max - min + 1) / (canvas.width / canvas.clientWidth)
  }, token)

const headline = (page: Page) => page.locator('.kc-an-headline').innerText()
const readouts = (page: Page) => page.locator('.kc-an-readout-value').allTextContents()
const saved = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness.actions.flatMap((action) =>
      action.type === 'set' && action.key === 'params' ? [String(action.value)] : [],
    ),
  )

test('analysis-scatter：自选里每个品种一个点，画布上有橙色的点', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: SIM1,
    group: 'A',
    width: 560,
    height: 420,
    watchlists: lists,
    settings: { tool: 'watchlist-scatter' },
  })
  await expect(page.locator('.kc-an-plot canvas')).toHaveCount(1)
  // 结论句：写了谁领涨、谁波动最大，数不是「—」
  await expect.poll(() => headline(page)).toMatch(/领涨 [+−]\d+\.\d{2}%，(波动也最大|.+ 波动最大) \d+\.\d{2}%/)
  // 画布上有涨、跌两种语义色的点，联动组当前品种的橙色描边
  await expect.poll(async () => (await near(page, '--div-pos'))?.count ?? 0).toBeGreaterThan(20)
  await expect.poll(async () => (await near(page, '--div-neg'))?.count ?? 0).toBeGreaterThan(20)
  await expect.poll(async () => (await pixels(page))?.accent ?? 0).toBeGreaterThan(20)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
  // 悬停一个涨色的点：出现提示，写着这个品种的字段
  const up = (await near(page, '--div-pos'))!
  const canvasBox = (await page.locator('.kc-an-plot canvas').boundingBox())!
  await page.mouse.move(canvasBox.x + up.x / up.ratio, canvasBox.y + up.y / up.ratio)
  await expect(page.locator('.kc-an-tip')).toBeVisible()
  await expect(page.locator('.kc-an-tip')).toContainText('区间涨跌')
  await expect(page.locator('.kc-an-tip')).toContainText('SIM')
  await page.mouse.move(canvasBox.x + 2, canvasBox.y + 2)
  await expect(page.locator('.kc-an-tip')).toHaveCount(0)
  await page.screenshot({ path: '.scratchpad/style-scatter.png' })
  const box = await page.locator('.kc-an-plot canvas').boundingBox()
  expect(box!.width).toBeGreaterThan(300)
  expect(box!.height).toBeGreaterThan(200)
})

test('analysis-histogram：切周期后直方图变了；选的周期写回面板设置', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: SIM1,
    group: 'A',
    width: 560,
    height: 460,
    settings: { tool: 'return-histogram' },
  })
  await expect.poll(() => headline(page)).toMatch(/^最近收盘一根 [+−]?\d+\.\d{2}%，高于近 \d+ 根里的 \d+%$/)
  // 柱子按正负分成涨、跌两色，大面积是低饱和的点阵（200 档）；全饱和的涨跌色只给最近收盘那一根柱：
  // 它的像素有、但只铺在一根柱那么宽（< 40px）的地方，其余几十根柱全是低饱和
  await expect.poll(async () => (await near(page, '--div-pos-200'))?.count ?? 0).toBeGreaterThan(300)
  await expect.poll(async () => (await near(page, '--div-neg-200'))?.count ?? 0).toBeGreaterThan(300)
  await expect
    .poll(async () => ((await near(page, '--div-pos'))?.count ?? 0) + ((await near(page, '--div-neg'))?.count ?? 0))
    .toBeGreaterThan(60)
  expect(Math.max(await spread(page, '--div-pos'), await spread(page, '--div-neg'))).toBeLessThan(40)
  await expect.poll(async () => (await pixels(page))?.accent ?? 0).toBeGreaterThan(20)
  await expect(page.locator('.kc-an-readout-value')).toHaveCount(3)
  expect(await readouts(page)).not.toContain('—')
  await page.screenshot({ path: '.scratchpad/style-histogram.png' })
  const before = await pixels(page)
  await page.getByRole('combobox', { name: '周期' }).click()
  await page.getByRole('option', { name: '日线' }).click()
  await expect.poll(async () => (await pixels(page))?.hash).not.toBe(before!.hash)
  expect((await near(page, '--div-pos-200'))!.count).toBeGreaterThan(300)
  await expect.poll(async () => (await saved(page)).at(-1)).toContain('"interval":"D"')
})

test('analysis-position：改输入后读数变；存下的值盖在默认值上', async ({ page }) => {
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    connect: false,
    width: 560,
    height: 520,
    settings: { tool: 'position-calculator', params: JSON.stringify({ stop: 90 }) },
  })
  // 没有连接也能用：不需要行情。权益 10000、风险 1%、入场 100、止损 90（存下的）：风险 100，每份亏 10，10 份。
  await expect.poll(() => headline(page)).toBe('可开 10.0000，名义 1000.00，占权益 10.0%')
  expect(await readouts(page)).toEqual(['10.0000', '100.00', '1000.00', '10.00%', '110', '120', '130'])
  // 价位条：五个价位同一根轴，亏的一段、赚的一段是低饱和的点阵条（200 档），价位点是全饱和的涨跌色
  await expect.poll(async () => (await near(page, '--div-pos-200'))?.count ?? 0).toBeGreaterThan(40)
  await expect.poll(async () => (await near(page, '--div-neg-200'))?.count ?? 0).toBeGreaterThan(20)
  await expect.poll(async () => (await near(page, '--div-pos'))?.count ?? 0).toBeGreaterThan(40)
  await expect.poll(async () => (await near(page, '--div-neg'))?.count ?? 0).toBeGreaterThan(20)
  await expect(page.locator('.kc-an-badge')).toHaveCount(0)
  await page.screenshot({ path: '.scratchpad/style-position.png' })
  const equity = page.getByRole('spinbutton', { name: '账户权益' })
  await equity.fill('20000')
  await expect.poll(() => headline(page)).toBe('可开 20.0000，名义 2000.00，占权益 10.0%')
  expect(await readouts(page)).toEqual(['20.0000', '200.00', '2000.00', '10.00%', '110', '120', '130'])
  // 写回设置：整份 /params（含没改的），刷新后从这里读。
  await expect
    .poll(async () => JSON.parse((await saved(page)).at(-1) ?? '{}'))
    .toEqual({ equity: 20000, risk: 1, entry: 100, stop: 90 })
  // 做空：止损在入场价上方，目标价在下方
  await page.getByRole('spinbutton', { name: '止损价' }).fill('110')
  await expect.poll(async () => (await readouts(page)).slice(4)).toEqual(['90', '80', '70'])
  // 名义价值超过权益：出杠杆警示
  await page.getByRole('spinbutton', { name: '止损价' }).fill('99.5')
  await expect(page.locator('.kc-an-badge')).toHaveText('杠杆 2×')
  // 入场价等于止损价：算不出，读数写「—」。
  await page.getByRole('spinbutton', { name: '入场价' }).fill('99.5')
  await expect(page.locator('.kc-an-readout-value').first()).toHaveText('—')
  await expect(page.locator('.kc-an-badge')).toHaveCount(0)
})
