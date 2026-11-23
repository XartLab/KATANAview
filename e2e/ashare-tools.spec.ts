// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openPanel } from './support'

// A 股的内置工具（#448）：市场宽度、涨停梯队、涨停池、热门板块、盘中异动、龙虎榜与龙虎榜席位。
// 数取服务测试车道里的模拟 A 股数据集，2026-09-30（周三，交易日）北京时间 20:00：当天的池子、行情、龙虎榜都有。
// 断言的都是用户看得见的：表里有行、读数是数、编号换成了界面上的字、换下拉后内容跟着换、点一行另一个面板跟着换。

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')

async function open(page: Page, tool: string, extra: Partial<Parameters<typeof openPanel>[1]> = {}) {
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 760,
    height: 620,
    time: EVENING,
    settings: { tool },
    ...extra,
  })
}

/** 表身的数据行（不算分组标题行）。 */
const dataRows = (scope: Page | Locator) => scope.locator('.kc-an-grid [data-row]')

async function choose(page: Page, select: string, option: string) {
  await page.getByRole('combobox', { name: select }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

test('ashare-tools-breadth', async ({ page }) => {
  await open(page, 'cn-market-breadth', { height: 900 })
  // 九只主要指数，涨跌幅带正负号。
  const indices = page.locator('.kc-an-grid').first().locator('[data-row]')
  await expect(indices).toHaveCount(9)
  await expect(indices.first()).toContainText(/[+−]\d+\.\d\d%/)
  // 涨跌家数三段、十一档分布，柱顶都是家数；家数带千分位（1,950）。
  await expect(page.locator('.kc-an-segbar-legend').first().locator('li')).toHaveText([
    /上涨\s*\d{1,3}(,\d{3})* · \d+\.\d%/,
    /平盘\s*\d{1,3}(,\d{3})* · \d+\.\d%/,
    /下跌\s*\d{1,3}(,\d{3})* · \d+\.\d%/,
  ])
  // 分布柱是 KatanaUI 的 DistributionBars（#2192）：柱顶的家数带千分位。
  const counts = page.locator('[data-slot="distribution-bin"] .k-dist-count')
  await expect(counts).toHaveCount(11)
  for (const text of await counts.allTextContents()) expect(text).toMatch(/^\d{1,3}(,\d{3})*$/)
  // 情绪分：总分是 0 到 100 的整数，档位写成界面上的字；六个维度各有一个数，没有哪个是「—」。
  const gauges = page.locator('.kc-an-gauge')
  await expect(gauges).toHaveCount(7)
  const total = gauges.filter({ hasText: '情绪分' })
  await expect(total.locator('.kc-an-gauge-value')).toHaveText(/^\d{1,3}$/)
  await expect(total.locator('.kc-an-badge')).toHaveText(/^(强势|偏强|震荡|偏弱|弱势)$/)
  for (const name of ['指数', '赚钱', '资金', '投机', '抗跌', '主线'])
    await expect(
      gauges.filter({ has: page.getByText(name, { exact: true }) }).locator('.kc-an-gauge-value'),
    ).toHaveText(/^\d{1,3}$/)
  await expect(page.locator('.kc-an-gauge-fill').first()).toBeVisible()
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-ladder', async ({ page }) => {
  await open(page, 'cn-limit-ladder')
  const list = page.locator('.kc-an-grouped')
  const titles = list.locator('.kc-an-group-title')
  // 组名带连板数（「3 板」），从高到低。
  await expect(titles.first()).toHaveText(/^\d+ 板/)
  const tiers = (await titles.allTextContents()).map((text) => parseInt(text, 10))
  expect(tiers.length).toBeGreaterThan(1)
  expect(tiers).toEqual([...tiers].sort((a, b) => b - a))
  // 最高板的读数就是最上面那一组。
  const height = page.locator('.kc-an-readout').filter({ hasText: '最高板' }).locator('[data-slot="metric-value"]')
  await expect(height).toHaveText(String(tiers[0]))
  await expect(
    page.locator('.kc-an-readout').filter({ hasText: '封板率' }).locator('[data-slot="metric-value"]'),
  ).toHaveText(/^\d+\.\d%$/)
  // 状态写成界面上的字，不是编号。
  const badges = list.locator('.kc-an-badge')
  const states = await badges.allTextContents()
  expect(states.length).toBeGreaterThan(0)
  for (const state of states) expect(['封住', '炸板', '跌停', '没涨停']).toContain(state)
  expect(new Set(states).size).toBeGreaterThan(1)
  // 点「封住」：只剩封住的行；再点回到全部。
  const rows = list.locator('[data-row]')
  const before = await rows.count()
  const sealed = page.getByRole('button', { name: '封住' })
  await sealed.click()
  await expect(sealed).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => rows.count()).toBeLessThan(before)
  for (const state of await badges.allTextContents()) expect(state).toBe('封住')
  await sealed.click()
  await expect.poll(() => rows.count()).toBe(before)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-pools', async ({ page }) => {
  await open(page, 'cn-limit-pools')
  const rows = dataRows(page)
  await expect(rows.first()).toBeVisible()
  const limitUp = await rows.locator('[data-col]:first-child').allTextContents()
  expect(limitUp.length).toBeGreaterThan(0)
  // 涨停池每行有涨跌幅和连板数。
  await expect(rows.first()).toContainText(/\+\d+\.\d\d%/)
  // 换成炸板池：表里换了一批票。
  await choose(page, '池子', '炸板')
  await expect
    .poll(async () => (await rows.locator('[data-col]:first-child').allTextContents()).join())
    .not.toBe(limitUp.join())
  await expect(rows.first()).toBeVisible()
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-boards', async ({ page }) => {
  await open(page, 'cn-hot-boards')
  const rows = dataRows(page)
  await expect(rows.first()).toBeVisible()
  // 按涨跌幅从高到低。列按表头的字找，不按位置。
  const headers = await page.getByRole('columnheader').allTextContents()
  const column = headers.findIndex((text) => text.includes('涨跌'))
  expect(column).toBeGreaterThanOrEqual(0)
  const changes = await rows.evaluateAll(
    (rows, index) =>
      rows.map((row) => parseFloat((row.querySelectorAll('[data-col]')[index]?.textContent ?? '').replace('−', '-'))),
    column,
  )
  expect(changes.length).toBeGreaterThan(1)
  expect(changes).toEqual([...changes].sort((a, b) => b - a))
  const concepts = await rows.locator('[data-col]:first-child').allTextContents()
  await choose(page, '板块类型', '行业')
  await expect
    .poll(async () => (await rows.locator('[data-col]:first-child').allTextContents()).join())
    .not.toBe(concepts.join())
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-changes', async ({ page }) => {
  await open(page, 'cn-market-changes')
  const types = page.locator('.kc-an-feed-type')
  await expect(types.first()).toBeVisible()
  // 类型写成名字：全是中文，没有 high_dive 这样的编号。
  const all = await types.allTextContents()
  expect(all.length).toBeGreaterThan(3)
  for (const type of all) expect(type).toMatch(/^[一-鿿0-9 ]+$/)
  // 新的在上面。
  const times = await page.locator('.kc-an-feed-time').allTextContents()
  expect(times).toEqual([...times].sort().reverse())
  // 只看涨跌停：只剩封板、开板四类，条数变少。
  await choose(page, '看哪一类', '涨跌停（封板、开板）')
  await expect.poll(() => types.count()).toBeLessThan(all.length)
  const limits = await types.allTextContents()
  expect(limits.length).toBeGreaterThan(0)
  for (const type of limits) expect(['封涨停板', '打开涨停板', '封跌停板', '打开跌停板']).toContain(type)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-dragon-tiger', async ({ page }) => {
  // 龙虎榜不用先选品种就有榜；同一个联动组里的「龙虎榜席位」没有品种时停在空态，点榜上一行才有席位。
  await open(page, 'cn-dragon-tiger', {
    width: 720,
    height: 300,
    group: 'A',
    peer: { settings: { tool: 'cn-dragon-tiger-seats' } },
  })
  const board = page.locator('#pane')
  const seats = page.locator('#pane2')
  const rows = dataRows(board)
  await expect(rows.first()).toBeVisible()
  await expect(seats.locator('.kc-an-grid')).toHaveCount(0)
  const name = (await rows.first().locator('[data-col]:first-child').textContent())!.trim()
  expect(name.length).toBeGreaterThan(0)
  await rows.first().click()
  const sides = seats.locator('.kc-an-badge')
  await expect(sides.first()).toBeVisible()
  const shown = new Set(await sides.allTextContents())
  expect(shown).toEqual(new Set(['买入榜', '卖出榜']))
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

// 盘前与场外（#2166）：隔夜外盘、全球指数、期货涨幅、期指持仓、公告、竞价。数取模拟行情里写死的数据（packages/market/src/sim/cn-premarket.ts）。
// 断言的是用户看得见的：每一项自己的报价时刻（月-日 时:分）、没有的格子是「—」不是 0、下拉换了排序与范围表跟着换、点竞价的一行联动到品种。

/** 表里某一行（按第一格的字找）的第 n 格文字。 */
const cell = (page: Page, name: string, column: number) =>
  dataRows(page)
    .filter({ has: page.locator('[data-col]:first-child', { hasText: name }) })
    .locator('[data-col]')
    .nth(column)

test('ashare-tools-overseas', async ({ page }) => {
  await open(page, 'cn-overseas', { height: 700 })
  const rows = dataRows(page)
  await expect(rows).toHaveCount(11)
  await expect(rows.first()).toContainText('Sim Dow Jones')
  await expect(rows.first()).toContainText('+0.65%')
  // 每一项有自己的报价时刻：月-日 时:分，最后一格。
  for (const time of await rows.locator('[data-col]:last-child').allTextContents())
    expect(time).toMatch(/^\d\d-\d\d \d\d:\d\d$/)
  await expect(cell(page, 'Sim VIX', 0)).toBeVisible()
  await expect(
    page
      .locator('.kc-an-badge')
      .filter({ hasText: /^美股$/ })
      .first(),
  ).toBeVisible()
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-global-indices', async ({ page }) => {
  await open(page, 'cn-global-indices', { height: 700 })
  // 没有报价时刻的指数、整行取不到的指数：写「—」，涨跌幅也不是 0。
  await expect(cell(page, 'Sim TAIEX', 4)).toHaveText('—')
  await expect(cell(page, 'Sim Hang Seng China Enterprises', 3)).toHaveText('—')
  await expect(cell(page, 'Sim Hang Seng China Enterprises', 4)).toHaveText('—')
  await expect(cell(page, 'Sim DAX 40', 3)).toContainText('%')
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-futures', async ({ page }) => {
  await open(page, 'cn-futures', { height: 600 })
  const rows = dataRows(page)
  await expect(rows.first()).toContainText('Sim crude oil')
  // 换成 3 日涨幅：日线取不到的品种这一列是「—」，排在最后。
  await choose(page, '排序', '3 日涨幅')
  await expect(rows.first()).toContainText('Sim rebar')
  await expect(rows.last()).toContainText('Sim lithium carbonate')
  await expect(rows.last().locator('[data-col]').nth(3)).toHaveText('—')
  await expect(rows.last().locator('[data-col]').nth(2)).toContainText('%')
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-futures-oi', async ({ page }) => {
  await open(page, 'cn-futures-oi', { height: 760 })
  const tables = page.locator('.kc-an-grid')
  const summary = tables.first().locator('[data-row]')
  await expect(summary).toHaveCount(2)
  await expect(summary.first().locator('[data-col]:first-child')).toHaveText('IF2611')
  await expect(summary.first().locator('[data-col]').nth(2)).toHaveText(/^[+−]\d/)
  await choose(page, '品种', '中证 500（IC）')
  await expect(summary.first().locator('[data-col]:first-child')).toHaveText('IC2611')
  await expect(tables.nth(1).locator('[data-row]').first()).toContainText('Sim Securities A')
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-announcements', async ({ page }) => {
  await open(page, 'cn-announcements')
  const rows = dataRows(page)
  await expect(rows).toHaveCount(4)
  // 新的在上面：时间列从晚到早。
  const times = await rows.locator('[data-col]:first-child').allTextContents()
  expect(times).toEqual([...times].sort().reverse())
  await choose(page, '范围', '增减持')
  await expect(rows).toHaveCount(2)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-auction', async ({ page }) => {
  // 竞价榜的一行点下去，同一联动组里的「龙虎榜席位」跟着换成这只票的席位。
  await open(page, 'cn-auction', {
    width: 760,
    height: 380,
    group: 'A',
    peer: { settings: { tool: 'cn-dragon-tiger-seats' } },
  })
  const board = page.locator('#pane')
  const seats = page.locator('#pane2')
  const rows = dataRows(board)
  await expect(rows.first()).toBeVisible()
  // 读数是算出来的：竞价总额是非零的数，高开家数加低开家数不超过明细行数。
  const readouts = board.locator('[data-slot="metric-value"]')
  await expect(readouts.first()).toHaveText(/^\d/)
  const [up, down] = (await readouts.allTextContents()).slice(1).map(Number)
  expect(up + down).toBeLessThanOrEqual(await rows.count())
  // 有的行没有「09:20 后新增」：是「—」，不是 0。
  await expect(board.locator('[data-col]').filter({ hasText: /^—$/ }).first()).toBeVisible()
  await expect(seats.locator('.kc-an-grid')).toHaveCount(0)
  await rows.filter({ hasText: '模拟沪主板' }).click()
  await expect(seats.locator('.kc-an-badge').first()).toBeVisible()
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})
