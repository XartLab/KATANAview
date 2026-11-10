// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { MAGENTA, change, count, frames, near, openChart, scan } from './chart-pixels'
import { FIXED_TIME, SIM1, openPanel, openSettingsTab } from './support'

// 图表设置补齐（#294）：状态栏（图例）、价格轴的昨收与最新价、时间轴的星期与日期格式与小时制、时段分隔线、双击开设置、换周期靠左。
// 断言的都是用户看得到的：图例里的字、画布上画出来的字（把 fillText 记下来）与像素、双击后设置栏真的打开并落在「样式」。
// 一天按 UTC 0 点切（页面时区也是 UTC）；模拟行情，时间固定在 2026-10-08 03:00 UTC（周四）。
// 期望值（昨天的收盘、涨跌）从引擎读出来的柱里用另一套写法算，不拿被测的函数当答案。

const DAY = 86_400_000
const pad = (value: number) => String(value).padStart(2, '0')

const bars = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness
      .chart()!
      .mainSeries()
      .bars()
      .map(({ time, open, high, low, close }) => ({ time, open, high, low, close })),
  )

/** 记下画布上画的每一段字：开页面前装好，之后 drawn 清空、做一件事、等几帧、读出画了什么。 */
async function spyText(page: Page) {
  await page.addInitScript(() => {
    const texts: string[] = []
    Object.assign(window, { drawnTexts: texts })
    const original = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text: string, ...rest: [number, number, number?]) {
      texts.push(String(text))
      return original.call(this, text, ...rest)
    }
  })
}
/**
 * 做一件事以后，画布上画出来的字。机器忙时，设置要过好几帧才到引擎手里，这之前排着的旧画面会晚到，混进这一次的几帧里
 * （实测：12 小时制那一轮里先来一帧 24 小时的刻度、再来 12 小时的，读下来是 10 个刻度而不是 5 个）。
 * 所以：做完事先等 applied（引擎里的选项已经是新的，由调用方给），把这之前记下的字丢掉，再让引擎按现在的选项重画一遍（applyOptions 空补丁会让图失效重画），
 * 之后的每一帧都是新选项画的；然后再等几帧，直到某一轮的字跟上一轮一模一样才算数（一轮里没重画就是已经稳了）。
 * ready 默认是「画出了字」，调用方可以收紧（例：刻度已经画出来了）。一直不稳就报错，不放宽断言。
 */
async function drawn(
  page: Page,
  action: () => Promise<void>,
  applied?: () => Promise<unknown>,
  ready: (texts: string[]) => boolean = (texts) => texts.length > 0,
): Promise<string[]> {
  const read = () =>
    page.evaluate(() => {
      const texts = (window as unknown as { drawnTexts: string[] }).drawnTexts
      const seen = [...new Set(texts)].sort()
      texts.length = 0
      return seen
    })
  await action()
  if (applied) await applied()
  await read()
  await page.evaluate(() => window.panelHarness.chart()!.applyOptions({}))
  await frames(page)
  let last = await read()
  for (let round = 0; round < 30; round++) {
    await frames(page)
    const next = await read()
    // 这一轮没重画（next 空）或跟上一轮一样：上一轮就是稳的；但它得是画出了东西的一轮（ready），机器太慢时可能还一帧都没画。
    if ((next.length === 0 || next.join('\n') === last.join('\n')) && ready(last)) return last
    if (next.length > 0) last = next
  }
  throw new Error('画布上的字一直在变，或一直没画出要的字：' + JSON.stringify(last))
}

/** 引擎里的小时制已经是 hours（设置到了引擎手里）。 */
const hoursApplied = (page: Page, hours: string) =>
  page.waitForFunction((want) => window.panelHarness.chart()!.options().timeFormat.hours === want, hours)

/** 图例品种行：标签 → 字（开、高、低、收、涨跌、日涨跌、量）。 */
const legendValues = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('.kc-legend-row.is-symbol .kc-legend-kv')].map((item) => [
        item.querySelector('i')!.textContent!,
        item.textContent!.slice(item.querySelector('i')!.textContent!.length),
      ]),
    ),
  )
const symbolTitle = (page: Page) => page.locator('.kc-legend-row.is-symbol > b').innerText()

// —— 状态栏 ——

test('chart-status-line-title-and-logo', async ({ page }) => {
  // 标题：代码（默认）、描述（交易对加品种类型）、代码加描述；交易所 logo 能关。
  await openChart(page)
  expect(await symbolTitle(page)).toBe('SIM1USDT.P')
  await expect(page.locator('.kc-legend-venue')).toHaveCount(1)
  await change(page, { legendTitle: 'description' })
  expect(await symbolTitle(page)).toBe('SIM1 / USDT 永续')
  await change(page, { legendTitle: 'both' })
  expect(await symbolTitle(page)).toBe('SIM1USDT.P · SIM1 / USDT 永续')
  await change(page, { legendLogo: false })
  await expect(page.locator('.kc-legend-venue')).toHaveCount(0)
  expect(await symbolTitle(page)).toBe('SIM1USDT.P · SIM1 / USDT 永续')
  await change(page, { legendTitle: 'ticker', legendLogo: true })
  expect(await symbolTitle(page)).toBe('SIM1USDT.P')
  await expect(page.locator('.kc-legend-venue')).toHaveCount(1)
})

test('chart-status-line-items', async ({ page }) => {
  // 逐项开关：开高低收、柱的涨跌、量各自能关；默认全开（比昨天收盘的涨跌除外）。
  await openChart(page)
  expect(Object.keys(await legendValues(page))).toEqual(['开', '高', '低', '收', '涨跌', '量'])
  await change(page, { legendOhlc: false })
  expect(Object.keys(await legendValues(page))).toEqual(['涨跌', '量'])
  await change(page, { legendBarChange: false })
  expect(Object.keys(await legendValues(page))).toEqual(['量'])
  await change(page, { legendVolume: false })
  expect(Object.keys(await legendValues(page))).toEqual([])
  await change(page, { legendOhlc: true, legendBarChange: true, legendVolume: true })
  expect(Object.keys(await legendValues(page))).toEqual(['开', '高', '低', '收', '涨跌', '量'])
})

test('chart-status-line-day-change', async ({ page }) => {
  // 比昨天收盘的涨跌：基准是昨天（UTC）最后一根的收盘，不是上一根；数字和百分比都对得上；3 日以上的周期没有昨天，写「—」。
  await openChart(page, { legendDayChange: true })
  const all = await bars(page)
  const last = all.at(-1)!
  const dayStart = Math.floor(last.time / DAY) * DAY
  const yesterday = all.filter((bar) => bar.time < dayStart).at(-1)!
  const closeText = (await legendValues(page))['收']
  const decimals = closeText.split('.')[1]?.length ?? 0
  const diff = last.close - yesterday.close
  const sign = diff >= 0 ? '+' : ''
  const expected = `${sign}${diff.toFixed(decimals)} (${sign}${((diff / yesterday.close) * 100).toFixed(2)}%)`
  const shown = await legendValues(page)
  expect(shown['日涨跌']).toBe(expected)
  // 柱的涨跌还在，而且基准不同（比上一根）。
  const previous = all.at(-2)!
  const barDiff = last.close - previous.close
  expect(shown['涨跌']).toContain(`${barDiff >= 0 ? '+' : ''}${barDiff.toFixed(decimals)}`)
  expect(shown['涨跌']).not.toBe(shown['日涨跌'])
  // 关掉柱的涨跌，只剩比昨天收盘的。
  await change(page, { legendBarChange: false })
  expect(Object.keys(await legendValues(page))).toEqual(['开', '高', '低', '收', '日涨跌', '量'])
  // 周线没有「昨天」。
  await change(page, { timeframe: 'W' })
  await page.waitForFunction(() => window.panelHarness.chart()!.options().intervalMs === 7 * 86_400_000)
  await expect.poll(async () => (await legendValues(page))['日涨跌']).toBe('—')
})

test('chart-status-line-indicator-parts', async ({ page }) => {
  // 指标：名字、参数、值各自能关（图例里一个指标一行：「RSI 14 收盘」加上各线的值）。
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    layers: [{ id: 'sma', ref: 'sma', hidden: false }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0)
  await frames(page)
  const row = page.locator('.kc-legend-row:not(.is-symbol):not(.is-compare)').first()
  const title = async () => (await row.locator('> span').first().innerText()).trim()
  const values = () => row.locator('.kc-legend-kv').count()
  const full = await title()
  expect(full).toMatch(/^SMA \S/)
  expect(await values()).toBeGreaterThan(0)
  const [name] = full.split(' ')
  await change(page, { legendIndicatorArgs: false })
  expect(await title()).toBe(name)
  await change(page, { legendIndicatorArgs: true, legendIndicatorTitle: false })
  expect(await title()).toBe(full.slice(name.length + 1))
  await change(page, { legendIndicatorValues: false })
  expect(await values()).toBe(0)
  expect(await title()).toBe(full.slice(name.length + 1))
  await change(page, { legendIndicatorTitle: true, legendIndicatorValues: true })
  expect(await title()).toBe(full)
  expect(await values()).toBeGreaterThan(0)
})

test('chart-status-line-market-status', async ({ page }) => {
  // 开市状态：默认不写；打开后，7×24 的品种（模拟市场）在数据源连着时写「开盘」，绿点加字（#700 起按交易所时段写开盘、集合竞价、午休等，A 股见 chart-market-status.spec.ts）；进回放（走的是历史）就不写。
  await openChart(page)
  await expect(page.locator('.kc-legend-market')).toHaveCount(0)
  await change(page, { legendMarketStatus: true })
  const market = page.locator('.kc-legend-market')
  await expect(market).toHaveText('开盘')
  const look = await market.evaluate((element) => {
    const box = element.getBoundingClientRect()
    return { width: box.width, height: box.height, color: getComputedStyle(element).color }
  })
  expect(look.width).toBeGreaterThan(0)
  expect(look.height).toBeGreaterThan(0)
  expect(look.color).not.toBe('rgba(0, 0, 0, 0)')
  // 在品种行里，且在周期后面（TradingView 的开市状态跟在品种名与周期后面）。
  const order = await page.evaluate(() => {
    const row = document.querySelector('.kc-legend-row.is-symbol')!
    return [...row.children].map((child) => child.className)
  })
  expect(order.findIndex((name) => name.includes('kc-legend-market'))).toBe(
    order.findIndex((name) => name.includes('kc-legend-interval')) + 1,
  )
  // 关掉开关就没了。
  await change(page, { legendMarketStatus: false })
  await expect(page.locator('.kc-legend-market')).toHaveCount(0)
  // 回放里不写：回放是历史，不是「现在开市」。
  await change(page, { legendMarketStatus: true })
  await expect(page.locator('.kc-legend-market')).toHaveCount(1)
  await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), FIXED_TIME - 3_600_000)
  await expect(page.locator('.kc-legend-market')).toHaveCount(0)
})

/** 元素算出来的背景色，画到 1×1 的画布上读出 rgba（color-mix 算出来的颜色字符串各浏览器写法不一，画一下最稳）。 */
const backgroundOf = (locator: Locator) =>
  locator.evaluate((element) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const g = canvas.getContext('2d')!
    g.clearRect(0, 0, 1, 1)
    g.fillStyle = getComputedStyle(element).backgroundColor
    g.fillRect(0, 0, 1, 1)
    const [r, g2, b, a] = g.getImageData(0, 0, 1, 1).data
    return { r, g: g2, b, a }
  })

test('chart-status-line-indicator-background', async ({ page }) => {
  // 指标背景：默认没有底；打开后指标图例行底下垫一层图表底色，不透明度跟滑条走（默认 50%）；底色跟画布设置的背景。
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    layers: [{ id: 'sma', ref: 'sma', hidden: false }],
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0)
  await frames(page)
  const row = page.locator('.kc-legend-row:not(.is-symbol):not(.is-compare)').first()
  expect((await backgroundOf(row)).a).toBe(0)
  await change(page, { legendIndicatorBg: true })
  const half = await backgroundOf(row)
  expect(half.a).toBeGreaterThan(120)
  expect(half.a).toBeLessThan(135)
  // 行收成内容那么宽，有宽有高。
  const box = (await row.boundingBox())!
  expect(box.width).toBeGreaterThan(20)
  expect(box.height).toBeGreaterThan(10)
  await change(page, { legendIndicatorBgOpacity: 100 })
  expect((await backgroundOf(row)).a).toBe(255)
  await change(page, { legendIndicatorBgOpacity: 20 })
  const faint = await backgroundOf(row)
  expect(faint.a).toBeGreaterThan(45)
  expect(faint.a).toBeLessThan(57)
  // 底色是图表的背景色。
  await change(page, { legendIndicatorBgOpacity: 100, background: '#ff0000' })
  expect(await backgroundOf(row)).toMatchObject({ r: 255, g: 0, b: 0, a: 255 })
  // 关掉又没了。
  await change(page, { legendIndicatorBg: false })
  expect((await backgroundOf(row)).a).toBe(0)
})

test('chart-status-line-settings-page', async ({ page }) => {
  // 走真实的设置栏：状态栏一页里关掉「交易所 logo」，图例上的 logo 就没了。
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1400,
    height: 700,
    toolbar: true,
    settingsWindow: true,
  })
  await page.setViewportSize({ width: 1500, height: 800 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0)
  await expect(page.locator('.kc-legend-venue')).toHaveCount(1)
  await page.locator('.kc-tool[aria-label="设置"]').click()
  await openSettingsTab(page, '状态栏')
  const section = page.locator('.kc-dock [data-section="statusLine"]')
  await expect(section).toBeVisible()
  await expect(page.getByRole('tab', { name: '状态栏', exact: true })).toHaveAttribute('aria-selected', 'true')
  await section.getByRole('switch', { name: '交易所 logo' }).click()
  await expect(page.locator('.kc-legend-venue')).toHaveCount(0)
  await section.getByRole('switch', { name: '交易所 logo' }).click()
  await expect(page.locator('.kc-legend-venue')).toHaveCount(1)
  // 照 TradingView 的名字：比昨天收盘的涨跌叫「最后一天变化值」；商品里有开市状态与买 / 卖按钮，指标里有背景。
  for (const name of ['最后一天变化值', '开市状态', '买 / 卖按钮', '指标背景'])
    await expect(section.getByRole('switch', { name })).toBeVisible()
  await expect(section.getByText('比昨天收盘的涨跌')).toHaveCount(0)
  await section.getByRole('switch', { name: '开市状态' }).click()
  await expect(page.locator('.kc-legend-market')).toHaveText('开盘')
})

test('chart-symbol-label-dropdown', async ({ page }) => {
  // 走真实的设置栏：价格轴页里「商品代码」是多选下拉，触发器写已选项（默认「值、线形图」），点一项只切这一项、列表不收，
  // 一个都没选写「隐藏」；图上的最新价标签和横线跟着变，「名称」让标签前面多一行品种名。
  await spyText(page)
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1400,
    height: 700,
    toolbar: true,
    settingsWindow: true,
  })
  await page.setViewportSize({ width: 1500, height: 800 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0)
  await page.locator('.kc-tool[aria-label="设置"]').click()
  await openSettingsTab(page, '价格轴')
  const section = page.locator('.kc-dock [data-section="priceAxis"]')
  const trigger = section.getByRole('combobox', { name: '商品代码' })
  await trigger.scrollIntoViewIfNeeded()
  await expect(trigger).toHaveText('值、线形图')
  const last = () => page.evaluate(() => window.panelHarness.chart()!.options().lastPrice)
  expect(await last()).toMatchObject({ line: true, label: 'both', name: null })
  await trigger.click()
  const item = (name: string) => page.getByRole('option', { name })
  await expect(item('名称')).toBeVisible()
  await expect(item('值')).toHaveAttribute('aria-selected', 'true')
  await expect(item('名称')).toHaveAttribute('aria-selected', 'false')
  // 点「名称」：列表不收，触发器多一项，标签前面带上品种名。
  await item('名称').click()
  await expect(item('线形图')).toBeVisible()
  await expect(trigger).toHaveText('名称、值、线形图')
  expect(await last()).toMatchObject({ line: true, label: 'both', name: 'SIM1USDT.P' })
  // 取消「值」和「线形图」，再取消「名称」：隐藏，图上不画。
  await item('值').click()
  await item('线形图').click()
  await item('名称').click()
  await expect(trigger).toHaveText('隐藏')
  expect(await last()).toMatchObject({ line: false, label: 'off', name: null })
  await page.keyboard.press('Escape')
  await expect(item('名称')).toHaveCount(0)
  // 恢复默认的小按钮把它放回「值、线形图」。
  await section.locator('.kc-field', { hasText: '商品代码' }).getByRole('button', { name: '恢复默认' }).click()
  await expect(trigger).toHaveText('值、线形图')
  expect(await last()).toMatchObject({ line: true, label: 'both', name: null })
})

test('chart-prev-close-dropdown', async ({ page }) => {
  // 走真实的设置栏：价格轴页里「前一天收盘」是「值 / 线形图」多选下拉，默认「隐藏」；勾「值」图上才有昨收标签，勾「线形图」才有横线；
  // 「最新价数字」下拉的两项叫「根据坐标值」「价格和百分比值」，选后者现价标签多一行百分比。
  await spyText(page)
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1400,
    height: 700,
    toolbar: true,
    settingsWindow: true,
  })
  await page.setViewportSize({ width: 1500, height: 800 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0)
  await page.locator('.kc-tool[aria-label="设置"]').click()
  await openSettingsTab(page, '价格轴')
  const section = page.locator('.kc-dock [data-section="priceAxis"]')
  const trigger = section.getByRole('combobox', { name: '前一天收盘' })
  await trigger.scrollIntoViewIfNeeded()
  await expect(section.getByText('昨收', { exact: true })).toHaveCount(0)
  await expect(trigger).toHaveText('隐藏')
  const shown = () => page.evaluate(() => window.panelHarness.chart()!.options().prevClose)
  expect(await shown()).toBe('off')
  await trigger.click()
  const item = (name: string) => page.getByRole('option', { name, exact: true })
  await expect(item('值')).toHaveAttribute('aria-selected', 'false')
  await expect(item('线形图')).toHaveAttribute('aria-selected', 'false')
  await item('值').click()
  await expect(item('线形图')).toBeVisible()
  await expect(trigger).toHaveText('值')
  expect(await shown()).toBe('label')
  await item('线形图').click()
  await expect(trigger).toHaveText('值、线形图')
  expect(await shown()).toBe('both')
  await item('值').click()
  expect(await shown()).toBe('line')
  await item('线形图').click()
  await expect(trigger).toHaveText('隐藏')
  expect(await shown()).toBe('off')
  await page.keyboard.press('Escape')
  await expect(item('值')).toHaveCount(0)
  // 颜色项跟着改名。
  await expect(section.getByText('前一天收盘颜色')).toBeVisible()
  // 最新价数字：两项，名字照 TradingView；选「价格和百分比值」，现价标签多一行百分比。
  const format = section.getByRole('combobox', { name: '最新价数字' })
  await format.scrollIntoViewIfNeeded()
  await expect(format).toHaveText('根据坐标值')
  const percent = /^[+-]?\d+\.\d\d%$/
  expect((await drawn(page, () => change(page, {}))).filter((text) => percent.test(text))).toHaveLength(0)
  await format.click()
  await expect(page.getByRole('option', { name: '价格和百分比值', exact: true })).toBeVisible()
  await expect(page.getByRole('option', { name: '价格', exact: true })).toHaveCount(0)
  await page.getByRole('option', { name: '价格和百分比值', exact: true }).click()
  await expect(format).toHaveText('价格和百分比值')
  expect(await page.evaluate(() => window.panelHarness.chart()!.options().lastPrice.format)).toBe('priceAndPercent')
})

// 价格轴页里「指标和财务数据」「高点和低点」「Bid 和 Ask」都是多选下拉。原来一条 chart-axis-values-dropdowns 里点了几十次设置
// （单 worker 安静跑 15.8 秒），按下拉拆成三条，各自开页（#1401）。每条的操作与断言不变，只是把共用的开页收进 openAxisValues。
// 指标和财务数据默认「值」，勾「名称」价格轴上的指标标签前多写指标名、只留名称是一块只写名字的标签、都不选没有指标标签；
// 高点和低点、Bid 和 Ask 默认「隐藏」，「值」是价格轴标签、「线形图」是横线；旧的「最高 / 最低」「买一 / 卖一」下拉不在了。
async function openAxisValues(page: Page) {
  await spyText(page)
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1400,
    height: 700,
    toolbar: true,
    settingsWindow: true,
    layers: [{ id: 'rsi', ref: 'rsi', hidden: false }],
  })
  await page.setViewportSize({ width: 1500, height: 800 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0)
  await page.locator('.kc-tool[aria-label="设置"]').click()
  await openSettingsTab(page, '价格轴')
  const section = page.locator('.kc-dock [data-section="priceAxis"]')
  const item = (name: string) => page.getByRole('option', { name, exact: true })
  const engine = () => page.evaluate(() => window.panelHarness.chart()!.options())
  return { section, item, engine }
}

test('chart-axis-values-dropdowns', async ({ page }) => {
  const { section, item, engine } = await openAxisValues(page)
  await expect(section.getByText('最高 / 最低', { exact: true })).toHaveCount(0)
  await expect(section.getByText('买一 / 卖一', { exact: true })).toHaveCount(0)
  const rsi = (await page.evaluate(() => window.panelHarness.chart()!.studyData())).find((study) => study.id === 'rsi')!
  const values = rsi.plots[0].values.filter((value): value is number => value !== null)
  const value = values.at(-1)!.toFixed(rsi.precision)
  const texts = () =>
    drawn(
      page,
      () => change(page, {}),
      undefined,
      (seen) => seen.includes(value) || seen.length > 3,
    )

  // 指标和财务数据：默认「值」，画布上有 RSI 的最新值、没有名字。
  const studies = section.getByRole('combobox', { name: '指标和财务数据' })
  await studies.scrollIntoViewIfNeeded()
  await expect(studies).toHaveText('值')
  expect((await engine()).studyLabels).toEqual({ name: false, value: true })
  expect(await texts()).toContain(value)
  expect(await texts()).not.toContain('RSI')
  await studies.click()
  await item('名称').click()
  await expect(studies).toHaveText('名称、值')
  expect((await engine()).studyLabels).toEqual({ name: true, value: true })
  const both = await drawn(
    page,
    () => change(page, {}),
    undefined,
    (seen) => seen.includes('RSI'),
  )
  expect(both).toEqual(expect.arrayContaining(['RSI', value]))
  await item('值').click()
  await expect(studies).toHaveText('名称')
  const nameOnly = await drawn(
    page,
    () => change(page, {}),
    undefined,
    (seen) => seen.includes('RSI'),
  )
  expect(nameOnly).toContain('RSI')
  expect(nameOnly).not.toContain(value)
  await item('名称').click()
  await expect(studies).toHaveText('隐藏')
  expect((await engine()).studyLabels).toEqual({ name: false, value: false })
  const none = await drawn(page, () => change(page, {}))
  expect(none).not.toContain('RSI')
  expect(none).not.toContain(value)
  await page.keyboard.press('Escape')
  await expect(item('名称')).toHaveCount(0)
})

// 高点和低点、Bid 和 Ask：默认隐藏，值 / 线形图各自能开。
for (const [name, key] of [
  ['高点和低点', 'highLow'],
  ['Bid 和 Ask', 'bidAsk'],
] as const) {
  test(`chart-axis-values-dropdowns：${name}`, async ({ page }) => {
    const { section, item, engine } = await openAxisValues(page)
    const trigger = section.getByRole('combobox', { name })
    await trigger.scrollIntoViewIfNeeded()
    await expect(trigger).toHaveText('隐藏')
    expect((await engine())[key]).toBe('off')
    await trigger.click()
    await item('值').click()
    await expect(trigger).toHaveText('值')
    expect((await engine())[key]).toBe('label')
    await item('线形图').click()
    await expect(trigger).toHaveText('值、线形图')
    expect((await engine())[key]).toBe('both')
    await item('值').click()
    expect((await engine())[key]).toBe('line')
    await item('线形图').click()
    await expect(trigger).toHaveText('隐藏')
    expect((await engine())[key]).toBe('off')
    await page.keyboard.press('Escape')
    await expect(item('值')).toHaveCount(0)
  })
}

test('chart-axis-values-dropdowns：高点和低点的标签与颜色项', async ({ page }) => {
  const { section, item } = await openAxisValues(page)
  // 高点和低点勾「值」：价格轴上有「最高」「最低」两块标签；颜色项改一个色，两块标签都换成它。
  await section.getByRole('combobox', { name: '高点和低点' }).click()
  await item('值').click()
  await page.keyboard.press('Escape')
  await expect(item('值')).toHaveCount(0)
  const labels = await drawn(
    page,
    () => change(page, {}),
    undefined,
    (seen) => seen.includes('最高'),
  )
  expect(labels).toEqual(expect.arrayContaining(['最高', '最低']))
  // 切到英文：价格轴上的名字当场换成 High / Low（画布上的字，不是 DOM），切回来又是中文。
  const named = async (locale: 'zh-CN' | 'en', want: string) =>
    drawn(
      page,
      () => page.evaluate((next) => window.panelHarness.setLanguage(next), locale),
      () =>
        page.waitForFunction(
          (tag) => window.panelHarness.chart()!.options().localization.locale === tag,
          locale === 'en' ? 'en-US' : 'zh-CN',
        ),
      (seen) => seen.includes(want),
    )
  const english = await named('en', 'High')
  expect(english).toEqual(expect.arrayContaining(['High', 'Low']))
  expect(english).not.toContain('最高')
  expect(await named('zh-CN', '最高')).toEqual(expect.arrayContaining(['最高', '最低']))
  await expect(section.getByText('高点和低点颜色')).toBeVisible()
  await expect(section.getByText('Bid 颜色')).toBeVisible()
  await expect(section.getByText('Ask 颜色')).toBeVisible()
})

// —— 价格轴 ——

test('chart-prev-close-line-and-label', async ({ page }) => {
  // 前一天收盘（设置里的多选「值 / 线形图」）：线画在昨天（UTC）最后一根的收盘价上，标签在价格轴上写「昨收」；线、标签各自能开，颜色能改。
  await spyText(page)
  await openChart(page, { prevCloseColor: '#ff00ff' })
  const all = await bars(page)
  const dayStart = Math.floor(all.at(-1)!.time / DAY) * DAY
  const yesterday = all.filter((bar) => bar.time < dayStart).at(-1)!
  const y = await page.evaluate((price) => window.panelHarness.chart()!.priceToCoordinate(price), yesterday.close)
  expect(y).not.toBeNull()
  const plot = await page.evaluate(() => window.panelHarness.chart()!.panes()[0])
  const inPlot = { x0: 0, y0: 0, x1: 400, y1: plot.top + plot.height }
  // 关着（默认）：画布上没有品红。
  expect(await count(page, 0, null, MAGENTA)).toBe(0)
  expect(await drawn(page, () => change(page, {}))).not.toContain('昨收')
  // 只开线：品红的横线正好在昨收的价上，价格轴上没有「昨收」字。
  const text = await drawn(page, () => change(page, { prevClose: ['line'] }))
  expect(text).not.toContain('昨收')
  const line = await scan(page, 0, inPlot, MAGENTA)
  expect(line.hits).toBeGreaterThan(20)
  expect(Math.abs(line.y0 - y!)).toBeLessThanOrEqual(1.5)
  expect(Math.abs(line.y1 - y!)).toBeLessThanOrEqual(1.5)
  // 只开标签：横线没了，价格轴上写着「昨收」和昨收的价。
  const label = await drawn(page, () => change(page, { prevClose: ['value'] }))
  expect(label).toContain('昨收')
  expect((await scan(page, 0, inPlot, MAGENTA)).hits).toBe(0)
  expect(await count(page, 0, null, MAGENTA)).toBeGreaterThan(50)
  const price = await page.evaluate(() => window.panelHarness.chart()!.options().precision)
  const digits = price ?? String(yesterday.close).split('.')[1]?.length ?? 0
  expect(label).toContain(yesterday.close.toFixed(digits))
  // 周线没有昨天：线和标签都不画。
  await change(page, { prevClose: ['value', 'line'], timeframe: 'W' })
  await page.waitForFunction(() => window.panelHarness.chart()!.options().intervalMs === 7 * 86_400_000)
  expect(await drawn(page, () => change(page, {}))).not.toContain('昨收')
  expect(await count(page, 0, null, MAGENTA)).toBe(0)
})

test('chart-high-low-color', async ({ page }) => {
  // 高点和低点的颜色：留空时最高涨色、最低跌色，画布上没有品红；给一个色，最高和最低的线与标签都用它（画布上有品红）；改回留空又没有。
  await openChart(page, { highLow: ['value', 'line'] })
  expect(await count(page, 0, null, MAGENTA)).toBe(0)
  await change(page, { highLowColor: '#ff00ff' })
  await expect.poll(() => count(page, 0, null, MAGENTA)).toBeGreaterThan(100)
  await change(page, { highLow: [] })
  await expect.poll(() => count(page, 0, null, MAGENTA)).toBe(0)
  await change(page, { highLow: ['value', 'line'], highLowColor: '' })
  await expect.poll(() => count(page, 0, null, MAGENTA)).toBe(0)
})

test('chart-last-price-name-and-format', async ({ page }) => {
  // 最新价标签：能写品种名（带在标签上，或只写名字的一块）；百分比坐标下，「根据坐标值」写百分比，「价格和百分比值」价格和百分比都写；
  // 常规坐标下，「价格和百分比值」多一行百分比。
  await spyText(page)
  await openChart(page)
  const last = (await bars(page)).at(-1)!
  const digits = (await page.evaluate(() => window.panelHarness.chart()!.options().precision)) ?? 1
  const price = last.close.toFixed(digits)
  expect(await drawn(page, () => change(page, {}))).toContain(price)
  expect(await drawn(page, () => change(page, {}))).not.toContain('SIM1USDT.P')
  // 商品代码里勾上「名称」：名称与值都勾，品种名带在最新价标签上；
  expect(await drawn(page, () => change(page, { symbolLabel: ['name', 'value', 'line'] }))).toEqual(
    expect.arrayContaining(['SIM1USDT.P', price]),
  )
  // 只勾名称（线形图开不开都一样）：最新价那一行画一块只写品种名的标签，价格不写；
  for (const parts of [['name', 'line'], ['name']]) {
    const nameOnly = await drawn(
      page,
      () => change(page, { symbolLabel: parts }),
      undefined,
      (texts) => texts.includes('SIM1USDT.P'),
    )
    expect(nameOnly).toContain('SIM1USDT.P')
    expect(nameOnly).not.toContain(price)
  }
  // 「现价线」关了，整行都不画，名字也不画。
  const hidden = await drawn(page, () => change(page, { symbolLabel: ['name'], priceLine: false }))
  expect(hidden).not.toContain('SIM1USDT.P')
  await change(page, { priceLine: true })
  await change(page, { symbolLabel: ['value', 'line'] })
  const percent = await drawn(page, () => change(page, { priceScale: 'percent' }))
  expect(percent).not.toContain(price)
  expect(percent.some((item) => /^[+-]?\d+\.\d\d%$/.test(item))).toBe(true)
  const both = await drawn(page, () => change(page, { lastPriceFormat: 'priceAndPercent' }))
  expect(both).toContain(price)
  expect(both.some((item) => /^[+-]?\d+\.\d\d%$/.test(item))).toBe(true)
  // 回到常规坐标：「根据坐标值」只有价格；「价格和百分比值」价格下面多一行百分比，数值是可见范围第一根收盘到现价的涨跌。
  const percentOf = (texts: string[]) => texts.filter((item) => /^[+-]?\d+\.\d\d%$/.test(item))
  const plain = await drawn(page, () => change(page, { priceScale: 'normal', lastPriceFormat: 'scale' }))
  expect(plain).toContain(price)
  expect(percentOf(plain)).toHaveLength(0)
  const withPercent = await drawn(page, () => change(page, { lastPriceFormat: 'priceAndPercent' }))
  expect(withPercent).toContain(price)
  const [shown] = percentOf(withPercent)
  expect(percentOf(withPercent)).toHaveLength(1)
  const visible = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const range = chart.visibleTimeRange()
    return {
      range,
      bars: chart
        .mainSeries()
        .bars()
        .map((bar) => ({ time: bar.time, close: bar.close })),
    }
  })
  expect(visible.range).not.toBeNull()
  const base = visible.bars.find((bar) => bar.time === visible.range!.from)!.close
  const expected = ((last.close - base) / base) * 100
  expect(Number.parseFloat(shown)).toBeCloseTo(expected, 1)
})

// —— 时间轴 ——

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

test('chart-time-format-crosshair-and-data-window', async ({ page }) => {
  // 日期格式、星期、小时制：十字线在时间轴上的标签（画布上的字）和数据窗口里的日期、时间（页面上的字）一起变。
  await spyText(page)
  await openChart(page, { showDataWindow: true })
  const all = await bars(page)
  const bar = all.at(-12)!
  const at = new Date(bar.time)
  const date = (year: number, month: number, day: number) => ({ y: year, m: pad(month), d: pad(day) })
  const day = date(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate())
  const weekday = WEEKDAYS[at.getUTCDay()]
  const yy = pad(day.y % 100)
  const quarter = Math.floor(at.getUTCMonth() / 3) + 1
  const hour24 = `${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}`
  const hour12 = `${at.getUTCHours() % 12 || 12}:${pad(at.getUTCMinutes())} ${at.getUTCHours() < 12 ? 'AM' : 'PM'}`
  const crosshair = async (patch: Record<string, unknown>) =>
    drawn(page, async () => {
      await change(page, patch)
      await page.evaluate((time) => window.panelHarness.chart()!.setCrosshair({ time, price: null }), bar.time)
    })
  const windowDate = () => page.locator('.kc-dw-row', { hasText: '日期' }).locator('dd').innerText()
  const windowClock = () => page.locator('.kc-dw-row', { hasText: '时间' }).locator('dd').innerText()
  // 数据窗口读十字线那一根：把鼠标放到那根柱上。
  const point = await page.evaluate((time) => {
    const chart = window.panelHarness.chart()!
    const box = chart.element.getBoundingClientRect()
    return { x: box.left + chart.timeToCoordinate(time)!, y: box.top + 100 }
  }, bar.time)
  await page.mouse.move(point.x, point.y)
  await frames(page)

  // 默认：周四 2026-10-08 03:00 的写法（星期在日期前面，照 TradingView）。
  expect(await crosshair({})).toContain(`${weekday} ${day.y}-${day.m}-${day.d} ${hour24}`)
  expect(await windowDate()).toBe(`${weekday} ${day.y}-${day.m}-${day.d}`)
  expect(await windowClock()).toBe(hour24)
  // 星期关掉。
  expect(await crosshair({ timeWeekday: false })).toContain(`${day.y}-${day.m}-${day.d} ${hour24}`)
  expect(await windowDate()).toBe(`${day.y}-${day.m}-${day.d}`)
  // 日期格式：日/月/年、月/日/年、带月份名、季度、只有月份（后两类不写几号，时刻照写）。
  expect(await crosshair({ dateFormat: 'dd/mm/yyyy' })).toContain(`${day.d}/${day.m}/${day.y} ${hour24}`)
  expect(await windowDate()).toBe(`${day.d}/${day.m}/${day.y}`)
  expect(await crosshair({ dateFormat: 'mm/dd/yy' })).toContain(`${day.m}/${day.d}/${yy} ${hour24}`)
  expect(await crosshair({ dateFormat: 'd-mon-yy', timeWeekday: true })).toContain(
    `${weekday} ${Number(day.d)} ${Number(day.m)}月 '${yy} ${hour24}`,
  )
  expect(await crosshair({ dateFormat: 'q-yy', timeWeekday: false })).toContain(`Q${quarter} '${yy} ${hour24}`)
  expect(await windowDate()).toBe(`Q${quarter} '${yy}`)
  expect(await crosshair({ dateFormat: 'q-yyyy' })).toContain(`Q${quarter} ${day.y} ${hour24}`)
  expect(await crosshair({ dateFormat: 'mon-yyyy' })).toContain(`${Number(day.m)}月 ${day.y} ${hour24}`)
  // 12 小时制。
  expect(await crosshair({ dateFormat: 'yyyy-mm-dd', timeWeekday: true, hourFormat: '12' })).toContain(
    `${weekday} ${day.y}-${day.m}-${day.d} ${hour12}`,
  )
  expect(await windowClock()).toBe(hour12)
})

test('chart-time-format-axis-ticks', async ({ page }) => {
  // 小时制也管时间轴上的时分刻度：24 小时是「02:00」，12 小时是「2:00 AM」；日、月、年的刻度不受影响。
  await spyText(page)
  // 倒计时（「04:12」）也是 时:分 的样子，会混进刻度里，先关掉。
  await openChart(page, { countdown: false })
  const hourTicks = (texts: string[]) => texts.filter((item) => /^\d{1,2}:\d{2}( [AP]M)?$/.test(item))
  const hasTicks = (texts: string[]) => hourTicks(texts).length > 0
  const h24 = hourTicks(
    await drawn(
      page,
      () => change(page, {}),
      () => hoursApplied(page, '24'),
      hasTicks,
    ),
  )
  expect(h24.length).toBeGreaterThan(1)
  expect(h24.every((item) => /^\d{2}:\d{2}$/.test(item))).toBe(true)
  const text12 = await drawn(
    page,
    () => change(page, { hourFormat: '12' }),
    () => hoursApplied(page, '12'),
    hasTicks,
  )
  const h12 = hourTicks(text12)
  expect(h12.length).toBe(h24.length)
  expect(h12.every((item) => /^\d{1,2}:\d{2} [AP]M$/.test(item))).toBe(true)
  // 同样的几个刻度，只是写法不同：02:00 ↔ 2:00 AM。
  const twelve = (item: string) => {
    const [hour, minute] = item.split(':').map(Number)
    return `${hour % 12 || 12}:${pad(minute)} ${hour < 12 ? 'AM' : 'PM'}`
  }
  expect([...h12].sort()).toEqual(h24.map(twelve).sort())
  // 日刻度（「8日」）两种小时制下都有。
  expect(text12.some((item) => /^\d+日$/.test(item))).toBe(true)
})

// —— 时段分隔线 ——

/** 时段分隔线的颜色压在背景上的样子：主题蓝 #4fa3ff 压 50% 在 #141311 上。 */
const BREAK = near('#335b88')

test('chart-session-breaks', async ({ page }) => {
  // 日内周期在每个 UTC 日界画一条竖线（K 线下面，主图和副图都有）：默认关，能开能关；日线不画；线正好在 0 点那根柱的左边。
  await openChart(page, {}, true)
  const all = await bars(page)
  const midnight = all.find((bar) => bar.time === Math.floor(all.at(-1)!.time / DAY) * DAY)!
  const geometry = await page.evaluate((time) => {
    const chart = window.panelHarness.chart()!
    return { x: chart.timeToCoordinate(time)!, spacing: chart.options().timeScale.barSpacing, panes: chart.panes() }
  }, midnight.time)
  const main = geometry.panes[0]
  const lower = geometry.panes[1]
  const lineBox = (pane: { top: number; height: number }) => ({
    x0: 0,
    y0: pane.top,
    x1: 400,
    y1: pane.top + pane.height,
  })
  // 默认关：一条蓝线也没有；打开后才有。
  // 设置经 React 重渲染再 applyOptions，几帧之内不一定画上（CI 上 4 个并发时偶尔超过 3 帧），所以开关之后轮询到画面变了再量。
  expect(await count(page, 0, null, BREAK)).toBe(0)
  await change(page, { sessionBreaks: true })
  await expect.poll(async () => (await scan(page, 0, lineBox(main), BREAK)).hits).toBeGreaterThan(main.height / 6)
  const mainLine = await scan(page, 0, lineBox(main), BREAK)
  // 一条竖线：横向只占一个像素宽，位置在 0 点那根柱的左边缘（柱中线往左半个间距）。
  expect(mainLine.x1 - mainLine.x0).toBeLessThanOrEqual(1)
  expect(Math.abs(mainLine.x0 - (geometry.x - geometry.spacing / 2))).toBeLessThanOrEqual(1.5)
  // 副图（RSI）里也有，而且是同一条竖线。
  const lowerLine = await scan(page, 0, lineBox(lower), BREAK)
  expect(lowerLine.hits).toBeGreaterThan(lower.height / 6)
  expect(Math.abs(lowerLine.x0 - mainLine.x0)).toBeLessThanOrEqual(1.5)
  // 关掉：竖线没了。
  await change(page, { sessionBreaks: false })
  await expect.poll(() => count(page, 0, null, BREAK)).toBe(0)
  // 打开，换成日线：日线及以上不画。
  await change(page, { sessionBreaks: true })
  await expect.poll(async () => (await scan(page, 0, lineBox(main), BREAK)).hits).toBeGreaterThan(0)
  await change(page, { timeframe: 'D' })
  await page.waitForFunction(() => window.panelHarness.chart()!.options().intervalMs === 86_400_000)
  await frames(page)
  await expect.poll(() => count(page, 0, null, BREAK)).toBe(0)
})

// —— 双击开设置 ——

async function openWithSettingsDock(page: Page) {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 900, height: 500, settingsWindow: true })
  await page.setViewportSize({ width: 1300, height: 800 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 30, undefined, {
    timeout: 20_000,
  })
  await frames(page)
}

/** 图上某根柱（距最新一根 back 根）的中点、和最新价那一行（图右侧留白里）的页面坐标。 */
const spots = (page: Page, back: number) =>
  page.evaluate((offset) => {
    const chart = window.panelHarness.chart()!
    const box = chart.element.getBoundingClientRect()
    const all = chart.mainSeries().bars()
    const bar = all[all.length - 1 - offset]
    const last = all[all.length - 1]
    const visible = chart.panes()[0]
    return {
      bodyX: box.left + chart.timeToCoordinate(bar.time)!,
      bodyY: box.top + chart.priceToCoordinate((bar.high + bar.low) / 2)!,
      emptyY: box.top + visible.top + 4,
      lastLineX: box.left + chart.timeToCoordinate(last.time)! + 40,
      lastLineY: box.top + chart.priceToCoordinate(last.close)!,
      lineY: box.top + chart.priceToCoordinate(bar.close)!,
    }
  }, back)

test('chart-double-click-opens-settings', async ({ page }) => {
  // 双击 K 线或现价线：设置栏打开，落在「样式」页签；双击空白处、副图以外的地方不开。
  await openWithSettingsDock(page)
  const dialog = page.locator('.kc-dock')
  const style = page.locator('.kc-dock [data-section="style"]')
  // 双击没开设置栏时，失败信息里带上可见范围和柱数：视口挪了（新柱、滚动）还是点歪了，一眼能分清。
  const why = (where: string, spot: unknown) =>
    page.evaluate(
      (info) => {
        const chart = window.panelHarness.chart()!
        return `${info.where}：双击 ${JSON.stringify(info.spot)}，可见范围 ${JSON.stringify(chart.visibleLogicalRange())}，柱数 ${chart.mainSeries().bars().length}`
      },
      { where, spot },
    )
  // 空白处（图顶上没有 K 线的地方）双击：不开。
  const spot = await spots(page, 10)
  await page.mouse.dblclick(spot.bodyX, spot.emptyY)
  await expect(dialog).toHaveCount(0)
  // 双击 K 线：开。
  await page.mouse.dblclick(spot.bodyX, spot.bodyY)
  await expect(dialog, await why('双击 K 线', spot)).toBeVisible()
  await expect(style).toBeVisible()
  await expect(page.getByRole('tab', { name: '样式', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.kc-dock [data-section="pane"]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  // 双击现价线（最新一根右边的留白里，线贯穿整张图）：开。
  const now = await spots(page, 0)
  await page.mouse.dblclick(now.lastLineX, now.lastLineY)
  await expect(dialog, await why('双击现价线', now)).toBeVisible()
  await expect(style).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  // 现价线关掉后，同一个位置双击不再开（线没画出来，那里是空白）。
  await change(page, { symbolLabel: ['value'] })
  await page.mouse.dblclick(now.lastLineX, now.lastLineY)
  await expect(dialog).toHaveCount(0)
})

// —— 换周期靠左 ——

test('chart-pin-left-on-interval-change', async ({ page }) => {
  // 换周期时图左边那一刻不动：M5 换到 H1，图左边缘的柱是原来那一刻所在的小时；不开的话换周期后图回到最新，左边缘早得多。
  const leftEdge = () => page.evaluate(() => window.panelHarness.chart()!.visibleTimeRange()?.from ?? null)
  const switchTo = async (timeframe: string, ms: number) => {
    await change(page, { timeframe })
    await page.waitForFunction((interval) => {
      const chart = window.panelHarness.chart()!
      const all = chart.mainSeries().bars()
      return chart.options().intervalMs === interval && all.length > 3 && all[1].time - all[0].time === interval
    }, ms)
    await frames(page)
  }
  await openChart(page, { pinLeftOnIntervalChange: true })
  const before = (await leftEdge())!
  await switchTo('H1', 3_600_000)
  const expected = before - (before % 3_600_000)
  await expect.poll(leftEdge).toBe(expected)
  // 再换回 M5：左边缘还在那一刻。
  await switchTo('M5', 300_000)
  await expect.poll(leftEdge).toBe(expected)
  // 不开：换周期后左边缘不是那一刻（H1 一屏装得下几十小时，回到最新后左边缘早出一天多）。
  await change(page, { pinLeftOnIntervalChange: false, timeframe: 'M5' })
  await page.evaluate(() => window.panelHarness.chart()!.resetView())
  await frames(page)
  const unpinned = (await leftEdge())!
  await switchTo('H1', 3_600_000)
  await expect.poll(async () => unpinned - (await leftEdge())!).toBeGreaterThan(DAY)
})
