/// <reference lib="es2024.promise" />
// 上面一行：读字时等一帧用 Promise.withResolvers（ES2024，只在 page.evaluate 里、浏览器中跑），仓库的 lib 是 ES2022。
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 价格轴补齐（#211）：以 100 为基准、价格轴放左 / 右、锁定价格与 K 线比例、只按主图缩放、合并所有价格轴、价格轴上的右键菜单。
// 不拍截图：断言用户看到的东西——价格轴上画出来的字（给 fillText 装个记录，读重画一遍时画的字与位置）、价格与坐标的换算、
// 真实右键点开的菜单。模拟行情下固定在 2026-10-08 03:00 UTC。

const SIM2 = 'SIM2USDT.P@sim'
const compare = (params: Record<string, unknown> = {}) => ({
  id: 'c1',
  ref: 'compare',
  hidden: false,
  params: { symbol: SIM2, color: '#3c86d8', ...params },
})
const rsi = { id: 'rsi', ref: 'rsi', hidden: false }
type Layers = (ReturnType<typeof compare> | typeof rsi)[]

async function openChart(page: Page, settings: Record<string, unknown> = {}, layers?: Layers) {
  await openPanel(page, { kind: 'chart', symbol: SIM1, settings, layers, width: 640, height: 360 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  const compares = layers?.filter((layer) => layer.ref === 'compare').length ?? 0
  if (compares > 0) await expect(page.locator('.kc-legend-row.is-compare')).toHaveCount(compares, { timeout: 20_000 })
  await page.evaluate(() => window.panelHarness.settle())
}

type Painted = { text: string; x: number; y: number }

/**
 * 重画一遍，读这一次渲染里画在画布上的字：给 fillText 装个记录（装一次）；x、y 换成 CSS 像素，是平移到绘图区之后的坐标
 * （绘图区右边之外是右价格轴，负数是左价格轴）。
 *
 * 只取一次渲染：图在动时（负载高时动得更久）几帧里引擎会画好几次，最高最低价的标注每处一个字，重画三次就凑成三条，
 * 被 columns 当成一列假价格轴（#245）。所以给引擎挂个可画层（也装一次）：引擎每画完一帧都问它 animating()，
 * 在那里记下这一帧画完时记到了第几个字；只交回清空之后画完的第一帧。scrollBars(0) 让主层重画，所以这一帧刻度画全；
 * 后面的帧可能只重画上层画布（顶层的可画层在动），没有刻度，不能取最后一帧。
 */
function painted(page: Page): Promise<Painted[]> {
  return page.evaluate(async () => {
    const host = window as unknown as { painted?: Painted[]; ends?: number[]; marked?: unknown }
    const chart = window.panelHarness.chart()!
    if (!host.painted) {
      const proto = CanvasRenderingContext2D.prototype
      const original = proto.fillText
      proto.fillText = function (text: string, x: number, y: number, maxWidth?: number) {
        host.painted?.push({ text: String(text), x: x / devicePixelRatio, y: y / devicePixelRatio })
        if (maxWidth === undefined) original.call(this, text, x, y)
        else original.call(this, text, x, y, maxWidth)
      }
    }
    if (host.marked !== chart) {
      host.marked = chart
      chart.attachPrimitive({
        animating() {
          if (host.marked === chart) host.ends?.push(host.painted?.length ?? 0)
          return false
        },
      })
    }
    host.painted = []
    host.ends = []
    chart.scrollBars(0)
    const deadline = performance.now() + 10_000
    while (host.ends.length === 0) {
      if (performance.now() > deadline) throw new Error('10 秒内引擎没画完一帧')
      const { promise, resolve } = Promise.withResolvers<number>()
      requestAnimationFrame(resolve)
      await promise
    }
    return host.painted.slice(0, host.ends[0])
  })
}

/**
 * 价格轴各列上的数字：数字样的字按 x 分组，至少三个（刻度）的一组就是一列价格轴，从左到右排；每组里是刻度与最新价标签的字。
 * （图上还有最高最低价的标注，每处只有一个，一次渲染里不成列。）
 */
function columns(texts: readonly Painted[]) {
  const groups = new Map<number, string[]>()
  for (const item of texts)
    if (/^\d[\d,]*(\.\d+)?$/.test(item.text)) groups.set(item.x, [...(groups.get(item.x) ?? []), item.text])
  return [...groups]
    .filter(([, list]) => list.length >= 3)
    .sort(([a], [b]) => a - b)
    .map(([x, list]) => ({ x, texts: list }))
}

/**
 * 等刻度稳下来再读价格轴（照 bar-replay 的 settledPointOf）：刚开图、刚改设置时价格范围还在缓动、刻度在淡入淡出，
 * 一帧一个样，列宽也会变，读到半路的那一帧不是最后的样子。一次次读单次渲染的各列，每列的 x 与字连续两次一样才交回。
 */
async function axes(page: Page) {
  let last = columns(await painted(page))
  await expect
    .poll(
      async () => {
        const next = columns(await painted(page))
        const same = JSON.stringify(next) === JSON.stringify(last)
        last = next
        return same
      },
      { timeout: 10_000 },
    )
    .toBe(true)
  return last
}

/** 主图的几何：每根 K 线的宽、主图价格范围，以及「比例」（每像素的价格范围乘每根的宽）。 */
const geometry = (page: Page) =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const pane = chart.panes()[0]
    const spacing = chart.logicalToCoordinate(1) - chart.logicalToCoordinate(0)
    const top = chart.coordinateToPrice(0)!
    const bottom = chart.coordinateToPrice(pane.height)!
    return { spacing, span: top - bottom, ratio: ((top - bottom) / pane.height) * spacing }
  })

/** 图（引擎画布）在页面里的位置与左价格轴的宽。 */
const plot = (page: Page) =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const box = chart.element.getBoundingClientRect()
    return { left: box.left, top: box.top, width: box.width, height: box.height, axisLeft: chart.panes()[0].left }
  })

/**
 * 画在右价格轴那一列里的数字（x 在绘图区右边，不含时间轴那一行）：副价格轴在右边时，刻度与最新价标签画在这里。
 * 跟 axes 一样只读一次渲染（见 painted）。
 */
async function rightColumn(page: Page, box: { width: number; height: number; axisLeft: number }) {
  const right = box.width - box.axisLeft - 120
  return (await painted(page)).filter(
    (item) => /^\d[\d,]*(\.\d+)?$/.test(item.text) && item.x > right && item.y < box.height - 40,
  )
}

const priceMenu = (page: Page) => page.getByRole('menu', { name: '价格轴菜单' })
const chartMenu = (page: Page) => page.getByRole('menu', { name: '图表菜单' })
const entry = (page: Page, name: string | RegExp) =>
  page.getByRole('menuitemcheckbox', { name }).or(page.getByRole('menuitem', { name }))

test('以 100 为基准：价格轴上是 100 上下的普通数，最新价标签是相对第一根可见收盘的涨跌', async ({ page }) => {
  await openChart(page, { priceScale: 'indexed' })
  const expected = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const first = bars.find((bar) => bar.time === chart.visibleTimeRange()!.from)!.close
    return (100 + ((bars.at(-1)!.close - first) / first) * 100).toFixed(2)
  })
  await expect.poll(async () => (await axes(page)).at(-1)?.texts).toContain(expected)
  const [axis] = await axes(page)
  expect(axis.texts.length).toBeGreaterThan(4)
  for (const text of axis.texts) {
    expect(text).toMatch(/^\d+\.\d{2}$/)
    expect(Math.abs(Number(text) - 100)).toBeLessThan(15)
  }
  // 常规坐标下同一根价格轴上是几万的价格，不是 100 上下的数。
  await page.evaluate(() => window.panelHarness.settings({ priceScale: 'normal' }))
  await expect.poll(async () => (await axes(page)).at(-1)?.texts.every((text) => Number(text) > 1000)).toBe(true)
})

test('价格轴放左 / 右：整列价格轴换到另一边，主图的左边让出一列的宽', async ({ page }) => {
  await openChart(page, { priceScaleSide: 'left' })
  await expect.poll(async () => (await plot(page)).axisLeft).toBeGreaterThan(40)
  let [axis, ...rest] = await axes(page)
  expect(rest).toHaveLength(0)
  expect(axis.x).toBeLessThan(0)
  expect(axis.texts.length).toBeGreaterThan(4)
  await page.evaluate(() => window.panelHarness.settings({ priceScaleSide: 'right' }))
  await expect.poll(async () => (await plot(page)).axisLeft).toBe(0)
  ;[axis, ...rest] = await axes(page)
  expect(rest).toHaveLength(0)
  expect(axis.x).toBeGreaterThan(0)
})

test('主价格轴在左边时，新价格坐标轴的比较品种在右边：两边各一列价格轴', async ({ page }) => {
  await openChart(page, { priceScaleSide: 'left' }, [compare({ axis: 'new' })])
  await expect.poll(async () => (await axes(page)).length).toBe(2)
  const [left, right] = await axes(page)
  expect(left.x).toBeLessThan(0)
  expect(right.x).toBeGreaterThan(0)
  // 主价格轴（SIM1，几万）在左，比较品种 SIM2（几千）在右。
  expect(Number(left.texts[0].replace(/,/g, ''))).toBeGreaterThan(10_000)
  expect(Number(right.texts[0].replace(/,/g, ''))).toBeLessThan(10_000)
})

test('锁定价格与 K 线比例：缩放时间轴时价格范围跟着伸缩，图形的纵横比不变；拖价格轴改的是被锁的比例', async ({
  page,
}) => {
  await openChart(page, { lockPriceRatio: true })
  const start = await geometry(page)
  const zoom = (factor: number) => page.evaluate((value) => window.panelHarness.chart()!.zoom(value), factor)

  await zoom(2)
  await expect.poll(async () => (await geometry(page)).spacing).toBeGreaterThan(start.spacing * 1.8)
  // 间距放大一倍，价格范围缩到一半：比例不变。
  await expect.poll(async () => (await geometry(page)).ratio / start.ratio).toBeCloseTo(1, 2)
  expect((await geometry(page)).span).toBeLessThan(start.span * 0.6)
  await zoom(0.25)
  await expect.poll(async () => (await geometry(page)).spacing).toBeLessThan(start.spacing * 0.7)
  await expect.poll(async () => (await geometry(page)).ratio / start.ratio).toBeCloseTo(1, 2)

  // 拖价格轴往下：拉伸的是被锁的比例，之后缩放时间轴照新的比例走。
  const box = await plot(page)
  const x = box.left + box.width - 30
  await page.mouse.move(x, box.top + 120)
  await page.mouse.down()
  await page.mouse.move(x, box.top + 220, { steps: 10 })
  await page.mouse.up()
  const dragged = await geometry(page)
  expect(Math.abs(dragged.ratio / start.ratio - 1)).toBeGreaterThan(0.1)
  await zoom(2)
  await expect.poll(async () => (await geometry(page)).spacing).toBeGreaterThan(dragged.spacing * 1.5)
  await expect.poll(async () => (await geometry(page)).ratio / dragged.ratio).toBeCloseTo(1, 2)
})

test('只按主图缩放：共用主价格轴的比较品种不再把价格范围撑开', async ({ page }) => {
  await openChart(page)
  const alone = (await geometry(page)).span
  await openChart(page, {}, [compare()])
  // SIM2 是几千、SIM1 是几万：放在同一条价格轴上，范围被撑开好几倍。
  await expect.poll(async () => (await geometry(page)).span).toBeGreaterThan(alone * 5)
  await page.evaluate(() => window.panelHarness.settings({ scalePriceOnly: true }))
  await expect.poll(async () => (await geometry(page)).span / alone).toBeCloseTo(1, 2)
  await page.evaluate(() => window.panelHarness.settings({ scalePriceOnly: false }))
  await expect.poll(async () => (await geometry(page)).span).toBeGreaterThan(alone * 5)
})

test('价格轴上右键弹价格轴的菜单；别处右键还是图表菜单', async ({ page }) => {
  await openChart(page)
  const box = await plot(page)
  const axisX = box.left + box.width - 30

  await page.mouse.click(axisX, box.top + 120, { button: 'right' })
  await expect(priceMenu(page)).toBeVisible()
  await expect(chartMenu(page)).toHaveCount(0)
  for (const name of [
    '自动缩放',
    '锁定价格与 K 线比例',
    '只按主图缩放',
    /^反转/,
    '常规',
    /^百分比/,
    '以 100 为基准',
    /^对数/,
    '移到左边',
    '合并所有价格轴',
    '标签',
    '线',
    '重置价格轴',
  ])
    await expect(entry(page, name).first()).toBeVisible()
  await expect(entry(page, '自动缩放').first()).toHaveAttribute('aria-checked', 'true')

  // 点「以 100 为基准」：价格轴上的字换成 100 上下的数。
  await entry(page, '以 100 为基准').click()
  await expect(priceMenu(page)).toHaveCount(0)
  await expect
    .poll(async () => (await axes(page)).at(-1)?.texts.every((text) => Math.abs(Number(text) - 100) < 15))
    .toBe(true)

  // 点「锁定价格与 K 线比例」：自动缩放跟着关。
  await page.mouse.click(axisX, box.top + 120, { button: 'right' })
  await entry(page, '锁定价格与 K 线比例').click()
  const sets = () =>
    page.evaluate(() =>
      window.panelHarness.actions
        .filter((action) => action.type === 'set')
        .map((action) => [action.key, action.value] as const),
    )
  await expect.poll(sets).toEqual(
    expect.arrayContaining([
      ['priceScale', 'indexed'],
      ['lockPriceRatio', true],
      ['autoScale', false],
    ]),
  )

  // 点「移到左边」：价格轴换到左边。
  await page.mouse.click(axisX, box.top + 120, { button: 'right' })
  await entry(page, '移到左边').click()
  await expect.poll(async () => (await plot(page)).axisLeft).toBeGreaterThan(40)
  // 左边的价格轴上右键也是价格轴菜单，写的是「移到右边」。
  await page.mouse.click(box.left + 20, box.top + 120, { button: 'right' })
  await expect(priceMenu(page)).toBeVisible()
  await expect(entry(page, '移到右边').first()).toBeVisible()
  await page.keyboard.press('Escape')

  // 绘图区里、时间轴上右键：图表菜单，没有价格轴菜单。
  const after = await plot(page)
  await page.mouse.click(after.left + after.axisLeft + 150, box.top + 120, { button: 'right' })
  await expect(chartMenu(page)).toBeVisible()
  await expect(priceMenu(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.mouse.click(after.left + after.axisLeft + 150, box.top + box.height - 8, { button: 'right' })
  await expect(chartMenu(page)).toBeVisible()
  await expect(priceMenu(page)).toHaveCount(0)
})

test('手动拖价格轴：设置里的「自动缩放」跟着取消、菜单里的勾去掉；再点一次回到自动缩放（#219）', async ({ page }) => {
  await openChart(page)
  const box = await plot(page)
  const axisX = box.left + box.width - 30
  const sets = () =>
    page.evaluate(() =>
      window.panelHarness.actions
        .filter((action) => action.type === 'set')
        .map((action) => [action.key, action.value] as const),
    )
  const fitted = (await geometry(page)).span
  // 在价格轴上往下拖：范围拉大，图转成手动。
  await page.mouse.move(axisX, box.top + 120)
  await page.mouse.down()
  await page.mouse.move(axisX, box.top + 200, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => (await geometry(page)).span).toBeGreaterThan(fitted * 1.2)
  await expect.poll(sets).toContainEqual(['autoScale', false])
  await page.mouse.click(axisX, box.top + 120, { button: 'right' })
  await expect(entry(page, '自动缩放').first()).toHaveAttribute('aria-checked', 'false')
  // 点「自动缩放」：勾上，图回到自动贴合的范围。
  await entry(page, '自动缩放').click()
  await expect.poll(sets).toContainEqual(['autoScale', true])
  await expect.poll(async () => Math.abs((await geometry(page)).span / fitted - 1)).toBeLessThan(0.02)
  await page.mouse.click(axisX, box.top + 120, { button: 'right' })
  await expect(entry(page, '自动缩放').first()).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  // 再拖一次、双击价格轴回自动：设置跟着回到开。
  await page.mouse.move(axisX, box.top + 120)
  await page.mouse.down()
  await page.mouse.move(axisX, box.top + 200, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => (await sets()).filter(([key]) => key === 'autoScale').length).toBe(3)
  await page.mouse.dblclick(axisX, box.top + 120)
  await expect
    .poll(async () => (await sets()).filter(([key]) => key === 'autoScale').at(-1))
    .toEqual(['autoScale', true])
})

test('合并所有价格轴：新价格坐标轴上的比较品种并回主价格轴，只剩一列价格轴', async ({ page }) => {
  await openChart(page, {}, [compare({ axis: 'new' })])
  await expect.poll(async () => (await axes(page)).length).toBe(2)
  const box = await plot(page)
  expect(box.axisLeft).toBeGreaterThan(40)

  // 在副价格轴（左边那列）上右键：菜单里只有合并。
  await page.mouse.click(box.left + 20, box.top + 120, { button: 'right' })
  await expect(priceMenu(page)).toBeVisible()
  await expect(priceMenu(page).getByRole('menuitem')).toHaveCount(1)
  await entry(page, '合并所有价格轴').click()
  await entry(page, '放在左边').click()

  await expect.poll(async () => (await axes(page)).length).toBe(1)
  const [axis] = await axes(page)
  expect(axis.x).toBeLessThan(0)
  expect((await plot(page)).axisLeft).toBeGreaterThan(40)
  // 比较图层的坐标轴参数回到默认（主图价格轴）、主价格轴放到了左边。
  const actions = await page.evaluate(() => window.panelHarness.actions)
  expect(actions).toEqual(
    expect.arrayContaining([
      { type: 'set', key: 'priceScaleSide', value: 'left' },
      { type: 'layer', id: 'c1', params: { symbol: SIM2, color: '#3c86d8' } },
    ]),
  )
  // 现在比较品种跟主品种共用一条价格轴：SIM2 的几千把范围撑到一万以下。
  expect(Math.min(...axis.texts.map((text) => Number(text.replace(/,/g, ''))))).toBeLessThan(10_000)
})

test('主图被别的格最大化收成细条：那一格两边都没有价格轴（点不出价格轴菜单），副价格轴只剩底色没有刻度', async ({
  page,
}) => {
  await openChart(page, { priceScaleSide: 'left', paneButtons: 'always' }, [compare({ axis: 'new' }), rsi])
  // 主价格轴在左（它的刻度管所有格，副图的也在这一列），副价格轴在右：两列。
  await expect.poll(async () => (await axes(page)).length).toBe(2)
  const box = await plot(page)
  const regionAt = (x: number, y: number) =>
    page.evaluate(([px, py]) => window.panelHarness.chart()!.regionAt(px, py), [x, y])
  expect((await rightColumn(page, box)).length).toBeGreaterThan(0)
  const mainBox = (await page.evaluate(() => window.panelHarness.chart()!.panes()))[0]
  expect(await regionAt(20, mainBox.top + 20)).toEqual({ kind: 'price', side: 'left', pane: 'main', secondary: false })
  expect(await regionAt(box.width - 20, mainBox.top + 20)).toEqual({
    kind: 'price',
    side: 'right',
    pane: 'main',
    secondary: true,
  })

  await page.locator('[data-pane="rsi"]').getByRole('button', { name: '最大化窗格' }).click()
  await page.evaluate(() => window.panelHarness.settle())
  const strip = (await page.evaluate(() => window.panelHarness.chart()!.panes()))[0]
  expect(strip.collapsed).toBe(true)
  expect(await regionAt(20, strip.top + 5)).toEqual({ kind: 'corner' })
  expect(await regionAt(box.width - 20, strip.top + 5)).toEqual({ kind: 'corner' })
  // 细条上右键弹的是图表菜单。
  await page.mouse.click(box.left + box.width - 20, box.top + strip.top + 5, { button: 'right' })
  await expect(chartMenu(page)).toBeVisible()
  await page.keyboard.press('Escape')
  // 右边副价格轴里主图那格的刻度与最新价标签不画了（只剩底色）；左边主价格轴那一列画的是最大化的副图的刻度。
  await expect.poll(async () => (await rightColumn(page, box)).length).toBe(0)
  expect((await axes(page)).map((axis) => axis.x < 0)).toEqual([true])
})
