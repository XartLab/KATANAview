// SPDX-License-Identifier: AGPL-3.0-only
import { expect as baseExpect, test, type Locator, type Page } from '@playwright/test'
import { fearGreedSeries, type FearGreedInputRow } from '../packages/market/src/cn-fear-greed.ts'
import { querySimCnHistory, querySimCnPool, simAbnormalRows } from '../packages/market/src/sim/index.ts'
import { querySimCnDigest as simDigest } from '../packages/service/src/dev/sim-ashare-digest.ts'
import { querySimCnEmotion, withSimEmotion } from '../packages/service/src/dev/sim-ashare-emotion.ts'
import { openPanel } from './support'

// 每格要等自己的首次取数，几条测试一起跑、机器忙时常超过默认的 5 秒：整份文件统一等到 30 秒，不逐行补。
const expect = baseExpect.configure({ timeout: 30_000 })
// 整条测试的总时限也跟着放宽（默认 30 秒，等一次首次取数就用完了）；自己写了 setTimeout 的照自己的。
test.describe.configure({ timeout: 90_000 })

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
  // 市场全景条（#2194，KatanaUI 的 MarketPulse）：五个大数（上涨、下跌、涨停、跌停、平盘）带千分位与「家」；
  // 小字读数里没有来源的（预估成交、主力净流入）写「—」不写 0；十一档分布柱顶是家数。
  const pulse = page.locator('[data-slot="market-pulse"]')
  const bigCounts = pulse.locator('[data-slot="pulse-count"]')
  await expect(bigCounts).toHaveCount(5)
  for (const text of await bigCounts.allInnerTexts())
    expect(text).toMatch(/^(上涨|下跌|涨停|跌停|平盘)\n\d{1,3}(,\d{3})*家$/)
  // 昨日那一格：没有昨天的存档写「—」；同一个服务里别的用例存过昨天时是三个数，哪种都不写 0 / 0 / 0。
  await expect(pulse.locator('[data-slot="pulse-reading"]').filter({ hasText: '昨日涨停' })).toContainText(
    /—|[1-9]\d* \/ \d+ \/ \d+/,
  )
  await expect(pulse.locator('[data-slot="pulse-reading"]').filter({ hasText: /涨停板上成交额/ })).toContainText(
    /\d亿|\d万/,
  )
  // 分布柱是 KatanaUI 的 DistributionBars（#2192）：柱顶的家数带千分位。
  const counts = page.locator('[data-slot="distribution-bin"] .k-dist-count')
  await expect(counts).toHaveCount(11)
  for (const text of await counts.allTextContents()) expect(text).toMatch(/^\d{1,3}(,\d{3})*$/)
  // 情绪雷达（#2670，KatanaUI 的 RadarChart）：六根轴各写一个 0–100 的读数，中心是总分与档位，口径写「TSP 出厂口径」。
  const emo = page.locator('.kc-emo')
  const values = emo.locator('.k-radar-label-value')
  await expect(values).toHaveCount(6)
  for (const text of await values.allTextContents()) expect(text).toMatch(/^\d{1,3}$/)
  await expect(emo.locator('[data-slot="emotion-score"]')).toHaveText(/^\d{1,3}$/)
  await expect(emo.locator('[data-slot="emotion-level"]')).toHaveText(/^(强势|偏强|震荡|偏弱|弱势)$/)
  await expect(emo).toContainText('TSP 出厂口径')
  await expect(emo.locator('.k-radar-area')).toBeVisible()
  // 悬停一维：读数行写这一维的分与权重。
  await emo.locator('g.k-radar-axis[data-key="speculation"] .k-radar-hit').hover()
  await expect(emo.locator('[data-slot="radar-readout"]')).toHaveText(/^投机 \d{1,3} 分 · 权重 1$/)
  // 调口径：只留「投机」一维的权重，总分就等于投机分，格子标「自定义口径」；恢复出厂后回到原来的分。
  const before = await emo.locator('[data-slot="emotion-score"]').textContent()
  const speculation = await emo.locator('g.k-radar-axis[data-key="speculation"] .k-radar-label-value').textContent()
  await emo.getByRole('button', { name: '调口径' }).click()
  for (const name of ['指数', '赚钱', '资金', '抗跌', '主线']) {
    const input = emo.getByLabel(`${name}权重`)
    await input.fill('0')
    await input.press('Enter')
  }
  await expect(emo.locator('[data-slot="emotion-score"]')).toHaveText(speculation!)
  await expect(emo.locator('[data-slot="emotion-custom"]')).toHaveText('自定义口径')
  await expect(emo.locator('[data-slot="radar-readout"]')).toHaveText('总分按自定义权重算')
  await emo.getByRole('button', { name: '恢复 TSP 出厂口径' }).click()
  await expect(emo.locator('[data-slot="emotion-score"]')).toHaveText(before!)
  await expect(emo.locator('[data-slot="emotion-custom"]')).toHaveCount(0)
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
  // 状态是 KatanaUI 的涨停状态胶囊（#2194），写成界面上的字，不是编号；昨天在这一档今天没涨停的写「没涨停」淡字。
  const badges = list.locator('[data-slot="limit-status"]')
  const states = await badges.allTextContents()
  expect(states.length).toBeGreaterThan(0)
  for (const state of states) expect(['封板', '炸板', '跌停']).toContain(state)
  expect(new Set(states).size).toBeGreaterThan(1)
  await expect(list.locator('.kc-an-cell-muted').filter({ hasText: '没涨停' }).first()).toBeVisible()
  // 板块标（20cm、30cm）是 KatanaUI 的 BoardMark。
  await expect(
    list
      .locator('[data-slot="board-mark"]')
      .filter({ hasText: /20cm|30cm/ })
      .first(),
  ).toBeVisible()
  // 点「封板」：只剩封板的行；再点回到全部。
  const rows = list.locator('[data-row]')
  const before = await rows.count()
  const sealed = page.getByRole('button', { name: '封板' })
  await sealed.click()
  await expect(sealed).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => rows.count()).toBeLessThan(before)
  for (const state of await badges.allTextContents()) expect(state).toBe('封板')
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
  // 涨停池每行有涨跌幅和连板数；连板是 KatanaUI 的连板徽标、状态是涨停状态胶囊（#2194），封单额大于 1 亿的按规则标涨色。
  await expect(rows.first()).toContainText(/\+\d+\.\d\d%/)
  await expect(rows.first().locator('[data-slot="streak-badge"]')).toHaveText(/^(首板|\d+板)$/)
  await expect(rows.first().locator('[data-slot="limit-status"]')).toHaveText(/^(封板|回封)$/)
  await expect(rows.locator('[data-col="sealAmount"].is-up').first()).toContainText(/亿/)
  // 换成炸板池：表里换了一批票。
  await choose(page, '池子', '炸板')
  await expect
    .poll(async () => (await rows.locator('[data-col]:first-child').allTextContents()).join())
    .not.toBe(limitUp.join())
  await expect(rows.first()).toBeVisible()
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-theme-pool', async ({ page }) => {
  // 最强题材的池子明细（#3004）：默认按题材分组，组头写题材名与家数；几天几板与连板并列、有值；点表头按几天几板排，组里的顺序跟着变；
  // 点「按题材分组」切成平铺，组头没了。模拟源：605990 当天 3 连板（模拟题材 A+B），309790 今天首板、前天也涨停（3 天 2 板，模拟题材 A），
  // 昨天首板今天没接上的两只（没有题材，2 天 1 板）。
  await open(page, 'cn-theme-pool', { width: 980, height: 820 })
  const heads = page.locator('.kc-an-pool-head')
  await expect(heads.first()).toBeVisible()
  await expect(heads.locator('.kc-an-group-title')).toHaveText(['模拟题材 A', '模拟题材 B', '没有题材'])
  await expect(heads.first()).toContainText('2 只')
  // 模拟题材 B 组只有 605990 一只，它主归模拟题材 A：小标题写「这 1 只都主归其他题材，淡显」；A 组没有跨题材的票，不出这一行。
  await expect(page.locator('.kc-an-subgroup')).toHaveText(['这 1 只都主归其他题材，淡显'])
  // 跨题材的那一行（605990 在模拟题材 B 组里）是淡的：字退成辅助色，跟主组里同一只的字色不一样。
  const muted = page.locator('.k-grid-row.is-muted')
  await expect(muted).toHaveCount(1)
  const symbol = await muted.getAttribute('aria-label')
  const colorOf = (row: Locator) =>
    row.locator('[data-col="changePercent"]').evaluate((cell) => getComputedStyle(cell).color)
  const main = page.locator(`.k-grid-row:not(.is-muted)[aria-label="${symbol}"]`).first()
  expect(await colorOf(muted)).not.toBe(await colorOf(main))
  const window = page.locator('[data-col="window"]')
  await expect(window.filter({ hasText: '3天2板' }).first()).toBeVisible()
  await expect(window.filter({ hasText: '2天1板' }).first()).toBeVisible()
  // 连板的票（605990 当天 3 连板）几天几板跟连板列一样，格子留空（悬停写「3连板」），不再重复画药丸。
  await expect(window.locator('[title="3连板"]').first()).toBeAttached()
  await expect(window.filter({ hasText: /^\d+连板$/ })).toHaveCount(0)
  // 几天几板在连板右边。
  const streak = page.getByRole('columnheader', { name: '连板', exact: true })
  const header = page.getByRole('columnheader', { name: '几天几板', exact: true })
  await expect(streak).toBeVisible()
  await expect(header).toBeVisible()
  await expect(header).toHaveAttribute('data-col', 'window')
  await expect.poll(() => streak.evaluate((cell) => cell.nextElementSibling?.getAttribute('data-col'))).toBe('window')
  // 第一组（模拟题材 A）里的顺序：默认照梯队（3 连板在前，几天几板格留空）；按几天几板从少到多排，3 天 2 板换到前面。
  const firstGroup = page.locator('.kc-an-grid').first().locator('[data-row]')
  const order = () => firstGroup.locator('[data-col="window"]').allTextContents()
  await expect.poll(order).toEqual(['', '3天2板'])
  await header.click()
  if ((await header.getAttribute('aria-sort')) === 'descending') await header.click()
  await expect(header).toHaveAttribute('aria-sort', 'ascending')
  await expect.poll(order).toEqual(['3天2板', ''])
  // 切成平铺：组头没了，行还在。
  await page.getByRole('button', { name: '按题材分组' }).click()
  await expect(heads).toHaveCount(0)
  await expect(dataRows(page).first()).toBeVisible()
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

// 盘中异动、涨速、行情明细（#2689）：信号聚合的芯片多选筛、点一行联动图表，切到时间流按四组筛；
// 涨速表头写样本时长、按 5 分钟涨幅从高到低；行情明细全部列出、点表头排序。
test('ashare-tools-intraday', async ({ page }) => {
  await open(page, 'cn-market-changes', {
    // 这一刻的模拟行情里有新高、新低、放量三种。
    time: Date.parse('2026-10-15T13:30:00+08:00'),
    group: 'A',
    peer: { kind: 'chart', symbol: 'SIM1USDT-PERP.SIM', settings: {} },
  })
  const board = page.locator('#pane')
  const rows = dataRows(board)
  await expect(rows.first()).toBeVisible()
  const count = board.locator('.kc-im-count')
  const chips = board.getByRole('group', { name: '按信号筛' }).locator('.k-chip')
  await expect(chips).toHaveCount(7)
  const all = await rows.count()
  await expect(count).toHaveText(`${all} 只`)
  for (const badge of await rows.locator('.kc-an-badge').allTextContents())
    expect(['涨停', '炸板', '翘板', '跌停', '新高', '新低', '放量']).toContain(badge)
  // 点一个有数的芯片：只剩命中它的行；再点一个是「或」，行数只多不少。
  const live = chips.filter({ hasNot: page.locator('.k-chip-count', { hasText: /^0$/ }) })
  const names = (await live.locator('span:first-child').allTextContents()).map((name) => name.replace('60日', ''))
  await live.first().click()
  await expect(count).toHaveText(new RegExp(`^\\d+ / ${all} 只$`))
  for (const text of await rows.locator('[data-col="signals"]').allTextContents()) expect(text).toContain(names[0])
  const one = await rows.count()
  await live.nth(1).click()
  await expect(live.nth(1)).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(one)
  for (const text of await rows.locator('[data-col="signals"]').allTextContents())
    expect(text.includes(names[0]!) || text.includes(names[1]!)).toBe(true)
  // 点一行联动：旁边同组的图表换成这只票。
  await rows.first().click()
  await expect(page.locator('#pane2').getByRole('group', { name: /^\d{6} 图表$/ })).toBeVisible()
  // 切到时间流：类型写名字；只看「涨跌停」，剩下封板、开板四类。
  await board.getByRole('button', { name: '时间流', exact: true }).click()
  const types = board.locator('[data-slot="move-type"]')
  await expect(types.first()).toBeVisible()
  const kinds = await types.allTextContents()
  for (const type of kinds) expect(type).toMatch(/^[一-鿿0-9 ]+$/)
  await board
    .getByRole('group', { name: '按类筛' })
    .getByRole('button', { name: /^涨跌停/ })
    .click()
  await expect.poll(async () => (await types.count()) > 0 && (await types.count()) < kinds.length).toBe(true)
  for (const type of await types.allTextContents())
    expect(['封涨停板', '打开涨停板', '封跌停板', '打开跌停板']).toContain(type)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-intraday-feed-sequence', async ({ page }) => {
  await open(page, 'cn-market-changes', {
    time: Date.parse('2026-10-15T13:30:00+08:00'),
    group: 'A',
    peer: { kind: 'symbolDetails', symbol: 'SIM1USDT-PERP.SIM', settings: {} },
  })
  const board = page.locator('#pane')
  await board.getByRole('button', { name: '时间流', exact: true }).click()
  await board.locator('[data-slot="move-type"]').first().click()
  // 时间流也报顺序：详情写工具名与第几只，能接着往下切。
  const nav = page.locator('#pane2').getByRole('navigation', { name: /里切换品种$/ })
  await expect(nav).toContainText(/盘中异动.*第 1 \/ \d+ 只/)
  await expect(nav.getByRole('button', { name: '下一只' })).toBeEnabled()
})

test('ashare-tools-speed-quotes', async ({ page }) => {
  await open(page, 'cn-speed-up', { width: 760, height: 420, peer: { settings: { tool: 'cn-quotes' } } })
  const speed = page.locator('#pane')
  // 表头写样本时长；涨速从高到低。
  await expect(speed.getByRole('columnheader', { name: /^涨速 · \d+(–\d+)?分/ })).toBeVisible()
  const values = await dataRows(speed).locator('[data-col="speed"]').allTextContents()
  expect(values.length).toBeGreaterThan(0)
  const numbers = values.map((text) => Number(text.replace('−', '-').replace(/[+%]/g, '')))
  expect(numbers).toEqual([...numbers].sort((a, b) => b - a))
  // 行情明细：全部列出（模拟 6 只），点「成交额」表头按它从高到低，再点从低到高。
  const quotes = page.locator('#pane2')
  const rows = dataRows(quotes)
  await expect(rows).toHaveCount(6)
  await expect(quotes.locator('.kc-im-count')).toHaveText('6 只')
  const amounts = async () =>
    (await rows.locator('[data-col="amount"]').allTextContents()).map(
      (text) => parseFloat(text.replaceAll(',', '')) * (text.includes('亿') ? 1e8 : text.includes('万') ? 1e4 : 1),
    )
  await quotes.getByRole('button', { name: '成交额', exact: true }).click()
  await expect
    .poll(async () => {
      const got = await amounts()
      return got.join() === [...got].sort((a, b) => b - a).join()
    })
    .toBe(true)
  await quotes.getByRole('button', { name: '成交额', exact: true }).click()
  await expect
    .poll(async () => {
      const got = await amounts()
      return got.join() === [...got].sort((a, b) => a - b).join()
    })
    .toBe(true)
  // 再点「涨跌幅」按它排：负数、小数照数值排，不按字排。
  const changes = async () =>
    (await rows.locator('[data-col="changePercent"]').allTextContents()).map((text) =>
      Number(text.replace('−', '-').replace(/[+%]/g, '')),
    )
  await quotes.getByRole('button', { name: '涨跌幅', exact: true }).click()
  await expect
    .poll(async () => {
      const got = await changes()
      return (
        got.join() === [...got].sort((a, b) => b - a).join() || got.join() === [...got].sort((a, b) => a - b).join()
      )
    })
    .toBe(true)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-dragon-tiger', async ({ page }) => {
  // 龙虎榜不用先选品种就有榜；同一个联动组里的「龙虎榜席位」没有品种时停在空态，点榜上一行才有席位。
  await open(page, 'cn-dragon-tiger', {
    width: 960,
    height: 520,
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
  // 榜上每一行后面有一排席位（#2463）：机构、北向按类别写，营业部写简称（#2663 起小块只写名字，净额在悬停与弹层里）。
  await expect(rows.first().locator('.kc-an-seats .kc-an-badge').first()).toBeVisible()
  await expect(board.locator('.kc-an-seats').first()).toContainText('机构')
  // 席位按上榜原因分组（#2663）：组头写原因与那份榜买入前五、卖出前五的合计。
  await expect(seats.locator('.kc-an-group-title').first()).toContainText('买入前五')
  await expect(seats.locator('.kc-an-group-title').first()).toContainText('卖出前五')
  // 「方向」一列只有买入榜、卖出榜；「类别」一列（机构、北向、营业部）用的是同一种标签，按列定位分开读。
  const sides = dataRows(seats).locator('[data-col="side"] .kc-an-badge')
  await expect(sides.first()).toBeVisible()
  const shown = new Set(await sides.allTextContents())
  expect(shown).toEqual(new Set(['买入榜', '卖出榜']))
  // 点一行的那一排席位，就地弹出这只票的买入前五、卖出前五（#2663）；点的是席位，不是整行（行的联动不触发第二次）。
  await rows.first().locator('.kc-an-seats-trigger').click()
  const pop = page.locator('.kc-an-seat-pop')
  await expect(pop).toBeVisible()
  await expect(pop).toContainText('买入前五')
  await expect(pop).toContainText('卖出前五')
  await page.keyboard.press('Escape')
  await expect(pop).toHaveCount(0)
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
  // 模拟源 09-30 15:00 到 20:00 披露了 145 条（packages/market/src/sim/cn-announcements.ts），表只列最新的 90 条，总数写在读数里。
  await expect(rows).toHaveCount(90)
  await expect(page.locator('[data-slot="metric-value"]')).toHaveText('145')
  // 新的在上面：时间列从晚到早。
  const times = await rows.locator('[data-col]:first-child').allTextContents()
  expect(times).toEqual([...times].sort().reverse())
  await choose(page, '范围', '增减持')
  await expect(rows).toHaveCount(4)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

// 今日重要提醒（#2745，复盘吧 Z98）：模拟源 2026-12-04（周五）10:00，上一个交易日 15:00 以来 19 件（清单见 packages/market/src/sim/cn-announcements.ts），
// 自选里放 004997（*ST模拟主板），它有 3 件。断言用户看得见的：头一行的答案、自己的票置顶、配套文件收起来、搜索只剩对得上的、药丸筛类别、
// 换次序与分组、点一行旁边的图表换品种而搜索与筛选还在（参数在 /params，决策记录 0039）。
test('ashare-tools-reminders', async ({ page }) => {
  await open(page, 'cn-reminders', {
    time: Date.parse('2026-12-04T10:00:00+08:00'),
    displayZone: 'Asia/Shanghai',
    width: 900,
    height: 760,
    group: 'A',
    peer: { kind: 'chart', settings: {} },
    watchlists: [{ id: 'w-default', name: '自选', items: [{ type: 'symbol', ref: '004997.XSHE' }], sort: null }],
  })
  const board = page.locator('#pane')
  const items = board.locator('.k-news-item')
  const heads = board.locator('.k-news-group')
  const times = () => items.locator('.k-news-time').allTextContents()
  await expect(board.locator('.kc-rm-answer')).toHaveText('8条需留意我的个股3条共19条', { timeout: 30_000 })
  await expect(board.getByText('12-03 15:00 以来')).toBeVisible()
  await expect(board.getByText(/没有查完/)).toHaveCount(0)
  await expect(heads).toHaveText([
    '我的个股3',
    '监管3',
    '严重异动1',
    '减持2',
    '异常波动3',
    '停牌1',
    '复牌2',
    '风险解除1',
    '增持与不减持3',
  ])
  // 我的票在最上面，写着类别；问询函回复的会计师、律师文件收进公司那一条。
  await expect(items.first()).toContainText('*ST模拟主板')
  await expect(items.first().locator('.k-news-tag').last()).toHaveText('自选')
  await expect(items.filter({ hasText: '监管问询函的回复公告' })).toContainText('共 3 份')

  // 不分类：按天分，新的在前；换成早的在前整列反过来。
  await board.getByRole('switch', { name: '按类别分组' }).click()
  await expect(heads).toHaveText(['今天 12-047', '12-0312'])
  const newest = await times()
  expect(newest.slice(7)).toEqual(newest.slice(7).sort().reverse())
  await board.getByRole('button', { name: '最早' }).click()
  await expect(heads).toHaveText(['12-0312', '今天 12-047'])
  await expect(items.first().locator('.k-news-time')).toHaveText('15:30')
  await board.getByRole('switch', { name: '按类别分组' }).click()

  // 搜索：代码、简称、标题都搜；搜不到给「清除筛选」。
  const search = board.getByRole('searchbox', { name: '搜代码、简称、标题' })
  await search.fill('004998')
  await expect(items).toHaveCount(3)
  for (const text of await items.allTextContents()) expect(text).toContain('模拟深主板')
  await search.fill('不存在的公司')
  await expect(board.getByText('没有符合筛选的提醒')).toBeVisible()
  await board.locator('.kc-rm-empty').getByRole('button', { name: '清除筛选' }).click()
  await expect(items).toHaveCount(19)

  // 药丸：只看我的票；再加一类是「且」。
  const chips = board.getByRole('group', { name: '类别' })
  await chips.getByRole('button', { name: /^我的个股/ }).click()
  await expect(heads).toHaveText(['我的个股3'])
  await chips.getByRole('button', { name: /^增持/ }).click()
  await expect(items).toHaveCount(1)
  await chips.getByRole('button', { name: /^我的个股/ }).click()
  await expect(heads).toHaveText(['我的个股1', '增持与不减持3'])
  await expect(board.getByText('筛出 4 / 19 条')).toBeVisible()

  // 点一行：同组的图表换到这只票；搜索与药丸都还在，头一行的答案不跟着筛选变。
  const chart = page.locator('#pane2')
  await expect(chart.getByRole('group', { name: '图表', exact: true })).toBeVisible()
  await search.fill('模拟沪主板')
  await expect(items).toHaveCount(1)
  await items.first().click({ position: { x: 12, y: 8 } })
  await expect(chart.getByRole('group', { name: '605990 图表' })).toBeVisible()
  await expect(search).toHaveValue('模拟沪主板')
  await expect(heads).toHaveText(['增持与不减持1'])
  await expect(board.locator('.kc-rm-answer')).toHaveText('8条需留意我的个股3条共19条')
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

// 模拟的披露高峰（当月最后一个交易日）一天超过 3000 条，翻到上游的页数上限也没到起点。
test('ashare-tools-reminders-incomplete', async ({ page }) => {
  await open(page, 'cn-reminders', { time: Date.parse('2026-11-30T10:00:00+08:00'), displayZone: 'Asia/Shanghai' })
  const board = page.locator('#pane')
  await expect(board.getByRole('status').filter({ hasText: '没有查完' })).toHaveText(
    '没有查完：只查到 11-30 00:00，更早的（到 11-27 15:00）还不能确认有没有。',
    { timeout: 30_000 },
  )
  await expect(board.locator('.kc-rm-answer')).toHaveText(/^\d+\+条需留意共\d+\+条$/)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

// 竞价（#2666，TSP A01 / R08、复盘吧 Z35 / Z91）：2026-12-18 那天、12-22 晚上看（收益与次日都有）。数是模拟源跑真实源的同一份算法
// （packages/market/src/sim/cn-premarket.ts → cn-auction.ts）。断言用户看得见的：对照卡的命中率与「点开看是哪几只」、药丸筛出的行数等于药丸上的家数、
// 自选的票置顶带星、点小台阶线展开大图（缺的 09:21 写明没存）、次日停牌写原因不写 0、点一行联动到品种。
test('ashare-tools-auction', async ({ page }) => {
  await open(page, 'cn-auction', {
    width: 1180,
    height: 760,
    time: Date.parse('2026-12-22T20:00:00+08:00'),
    group: 'A',
    peer: { settings: { tool: 'cn-dragon-tiger-seats' } },
    watchlists: [{ id: 'w-auc', name: '竞价', items: [{ type: 'symbol', ref: '605985.XSHG' }], sort: null }],
    settings: { tool: 'cn-auction', list: 'w-auc', tradeDate: '2026-12-18' },
  })
  const board = page.locator('#pane')
  const rows = dataRows(board)
  await expect(rows.first()).toBeVisible()
  // 对照卡：风向标 10 只，命中率是「收红 / 能买进」算出来的百分数；点开列出收红的那几只。
  const card = board.locator('.kc-auc-recap')
  await expect(card).toContainText('12-18 · 风向标 10 只')
  const hit = card.getByRole('button', { name: /开盘买入收红/ })
  const [hits, buyable] = ((await hit.textContent()) ?? '')
    .match(/(\d+) \/ (\d+) 只/)!
    .slice(1)
    .map(Number)
  await expect(hit).toContainText(`${Math.round((hits! / buyable!) * 100)}%`)
  await hit.click()
  const pop = page.locator('.kc-auc-pop')
  await expect(pop.getByText(`收红 · ${hits} 只`, { exact: true })).toBeVisible()
  // 名单十只都在：收红、没收红、竞价封涨停买不进分组列出。
  await expect(pop.locator('.kc-auc-member')).toHaveCount(10)
  await page.keyboard.press('Escape')
  // 自选置顶：自选里的模拟银行（竞价金额排第 9）在第一行，带星。
  await expect(rows.first()).toContainText('模拟银行')
  await expect(rows.first().getByLabel('自选')).toBeVisible()
  // 药丸：点「竞价涨停」只剩那几行，个数就是药丸上的数，每行都带涨停标。
  const limitPill = board.getByRole('button', { name: /^竞价涨停/ })
  const count = Number(((await limitPill.textContent()) ?? '').replace(/\D/g, ''))
  expect(count).toBeGreaterThanOrEqual(2)
  await limitPill.click()
  await expect(rows).toHaveCount(count)
  await expect(rows.locator('.kc-auc-limit.is-up')).toHaveCount(count)
  await board.getByRole('button', { name: '清除筛选' }).click()
  // 次日停牌的票写「停牌」，不写 0。
  const halted = rows.filter({ hasText: '模拟固态电池' })
  await expect(halted.locator('[data-col]').last()).toHaveText('—停牌')
  // 点小台阶线：这一行下面展开大图；09:21 那份快照整份缺，悬停那一格写明没存。
  await rows
    .filter({ hasText: '模拟机器人' })
    .getByRole('button', { name: /模拟机器人 竞价走势/ })
    .click()
  const chart = board.locator('.kc-auc-chart')
  await expect(chart).toContainText('缺 1 分钟，断开不补')
  const plot = chart.locator('.kc-auc-chart-plot')
  const box = (await plot.boundingBox())!
  await plot.hover({ position: { x: box.width * (6.5 / 11), y: box.height / 3 } })
  await expect(chart).toContainText('09:21')
  await expect(chart).toContainText('这一分钟没存快照')
  // 走势是两段（缺的那一分钟断开）。
  await expect(chart.locator('path.kc-auc-step')).toHaveCount(2)
  // 点一行：同一联动组里的龙虎榜席位换成这只票。
  await expect(page.locator('#pane2 .kc-an-grid')).toHaveCount(0)
  await rows.filter({ hasText: '模拟沪主板' }).locator('[data-col]').first().click()
  await expect(page.locator('#pane2 .kc-an-badge').first()).toBeVisible()
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-auction-live', async ({ page }) => {
  // 竞价进行中（09:19:30）：给已存的几份，最上面写「竞价进行中 · 已存到 09:18」，对照卡等 09:25；09:15 刚开始还一份都没有时写原因。
  await open(page, 'cn-auction', { width: 760, height: 520, time: Date.parse('2026-12-22T09:19:30+08:00') })
  const board = page.locator('#pane')
  await expect(board.locator('.kc-auc-strip')).toContainText('竞价进行中 · 已存到 09:18')
  await expect(board.locator('.kc-auc-recap')).toContainText('竞价还在进行，09:25 出结果后才有对照。')
  await expect(dataRows(board).first()).toBeVisible()
  // 09:30 开盘之前没有开盘到收盘：写「—未开盘」，不是 0。
  await expect(dataRows(board).first().locator('.kc-auc-na').first()).toHaveText('—未开盘')
})

// 盘面补齐（#2167）：情绪走势、区间涨跌、RPS、百日新高、新浪板块与板块成分。数取模拟行情（packages/market/src/sim/cn-history.ts），
// 期望值用同一份夹具函数算（querySimCnHistory），不手抄数。断言的是用户看得见的：表里的行与次序、缺存档那天写「—」与原因、下拉换了榜单跟着换、点板块成分跟着换。
// 夹具与页面同源，夹具空了两边一起空、测试照样过（#2181 独立审）：所以每个测试另有一条不从夹具来的断言（行数、柱数写死，或要求非空），
// 存档不写时会红。

const sim = { now: () => EVENING }
const simRows = async (dataset: string, params: Record<string, unknown> = {}) => {
  // 情绪曲线的压力高度、大面大肉及最新连板高度取自模拟全市场，明细同源。
  if (dataset === 'cn.emotionStocks') return (await querySimCnEmotion(sim, params)).rows
  const table = await querySimCnHistory(sim, dataset, params)
  return (dataset === 'cn.sentimentHistory' ? withSimEmotion(table) : table).rows
}

/** 情绪走势（#2703，EmotionCurves 件）里一条曲线的折线段数：缺档那天断开，所以有缺口的曲线是两段以上。 */
const curveRuns = (page: Page, curve: string) => page.locator(`.kc-ec-line[data-curve="${curve}"] polyline`).count()

test('ashare-tools-sentiment-history', async ({ page }) => {
  // 十几列都要读到：格子开宽，不让窄格收列。
  await open(page, 'cn-sentiment-history', { width: 1200, height: 900 })
  const table = page.locator('.kc-ec-table')
  const rows = table.locator('tbody > tr:not(.kc-ec-detail-row)')
  // 不从夹具来的几条：默认近 30 个交易日，30 行；默认画四条曲线（最新高度、压力高度、大面、大肉），分两栏（板数、家数）；
  // 模拟源只有倒数第二天没存档，每条曲线在那天断开，画成两段。存档一天都没写时没有行、没有线，这里红。
  await expect(rows).toHaveCount(30)
  await expect(page.locator('.kc-ec-pane')).toHaveCount(2)
  for (const curve of ['maxStreak', 'pressureHeight', 'bigLoss', 'bigGain'])
    await expect.poll(() => curveRuns(page, curve)).toBe(2)
  const expected = await simRows('cn.sentimentHistory', { days: 30 })
  await expect(rows).toHaveCount(expected.length)
  // 新的在上面：日期从晚到早。
  expect(await rows.locator('th').allTextContents()).toEqual(expected.map((row) => String(row.date)).reverse())
  // 缺存档的那一天：行在（横轴不少一天），四项是「—」不是 0，原因写在最后一格。是新的往下第二行。
  const gap = expected.find((row) => row.bigLoss === null)!
  const gapRow = rows.nth(1)
  await expect(gapRow.locator('th')).toHaveText(String(gap.date))
  for (const key of ['maxStreak', 'pressureHeight', 'bigLoss', 'bigGain'])
    await expect(gapRow.locator(`td[data-key="${key}"]`)).toHaveText('—')
  await expect(gapRow.locator('td.is-missing')).toContainText('No archive')
  // 最近一天：四项就是夹具里的数（最新高度是 maxStreak）。
  const full = expected.at(-1)!
  const fullRow = rows.first()
  await expect(fullRow.locator('td[data-key="maxStreak"]')).toHaveText(String(full.maxStreak))
  await expect(fullRow.locator('td[data-key="pressureHeight"]')).toHaveText(String(full.pressureHeight))
  await expect(fullRow.locator('td[data-key="bigLoss"]')).toHaveText(String(full.bigLoss))
  await expect(fullRow.locator('td[data-key="bigGain"]')).toHaveText(String(full.bigGain))
  // 点开最近一天的大面：就地展开那天是哪几只票，只数等于表里的数；点名字联动品种。
  expect(Number(full.bigLoss)).toBeGreaterThan(0)
  await fullRow.getByRole('button', { name: new RegExp(`${String(full.date)} 大面`) }).click()
  const detail = page.locator('.kc-ec-detail')
  await expect(detail).toContainText('大面')
  const stocks = (await simRows('cn.emotionStocks', { date: full.date })).filter((row) => row.bigLoss === true)
  expect(stocks).toHaveLength(Number(full.bigLoss))
  await expect(detail.locator('tbody tr')).toHaveCount(stocks.length)
  // 大面按高点回撤从高到低，回撤相同按代码排。核对所有行，不能只看首行前几个字。
  stocks.sort(
    (a, b) => Number(b.drawdownPercent) - Number(a.drawdownPercent) || String(a.symbol).localeCompare(String(b.symbol)),
  )
  await expect(detail.locator('tbody th button')).toHaveText(
    stocks.map((row) => String(row.name) + String(row.symbol).split('.')[0]),
  )
  await detail.getByRole('button', { name: '收起' }).click()
  await expect(detail).toHaveCount(0)
  // 换成 90 日：行数跟着换。
  await page.getByRole('group', { name: '区间' }).getByRole('button', { name: '90 日' }).click()
  await expect(rows).toHaveCount(90)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

// 恐贪指数（#2679）：读数、五档、对照、成分拆解都由模拟情绪走势现算，期望值用同一个纯函数从夹具算（不是从界面抄）；
// 悬停走势出那天的小卡，点一下交易日翻到那天，读数换成那天的；窄格读数还在、原始值一列收掉。
test('ashare-tools-fear-greed', async ({ page }) => {
  await open(page, 'cn-fear-greed', { width: 1100, height: 900 })
  const series = fearGreedSeries((await simRows('cn.sentimentHistory', { days: 400 })) as FearGreedInputRow[])
  const today = series.at(-1)!
  expect(today.score).not.toBeNull()
  const score = page.locator('.kc-an-fg-score')
  await expect(score).toHaveText(String(Math.round(today.score!)))
  await expect(page.locator('.kc-an-fg-band-name')).toHaveText(
    ['极度恐慌', '恐慌', '中性', '贪婪', '极度贪婪'][today.band!]!,
  )
  await expect(page.locator('.kc-an-fg-date')).toHaveText(today.date)
  // 对照：一周前 = 往回 5 个交易日；昨天模拟源没存档，写那天没有读数，不写 0。
  const week = series.at(-6)!
  await expect(page.locator('[data-ago="week"] b')).toHaveText(String(Math.round(week.score!)))
  await expect(page.locator('[data-ago="day"]')).toContainText('没有读数')
  // 成分拆解七行，分位与贡献是夹具算出来的数；贡献按正负着色。
  const parts = page.locator('.kc-an-fg-parts tbody tr')
  await expect(parts).toHaveCount(7)
  for (const part of today.parts) {
    const row = page.locator(`.kc-an-fg-parts tr[data-key="${part.key}"]`)
    await expect(row.locator('.kc-an-fg-pct-value')).toHaveText(String(Math.round(part.percentile!)))
    const sign = part.contribution! > 0 ? '+' : ''
    await expect(row.locator('td').last()).toHaveText(`${sign}${part.contribution!.toFixed(1)}`)
  }
  // 走势：停在图的中间出小卡（那天的日期与读数），点一下交易日翻到那天。
  const svg = page.locator('.kc-an-fg-trend svg')
  await svg.scrollIntoViewIfNeeded()
  const box = (await svg.boundingBox())!
  const middle = { x: Math.round(box.width * 0.5), y: Math.round(box.height / 2) }
  await svg.hover({ position: middle })
  const tip = page.locator('.kc-an-fg-tip')
  await expect(tip).toBeVisible()
  const picked = (await tip.locator('.kc-an-fg-tip-head span').first().textContent())!
  expect(picked).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  await svg.click({ position: middle })
  await expect(page.locator('.kc-an-fg-date')).toHaveText(picked)
  // 翻到往日只用那天及以前的行（PIT）：读数等于把夹具截到那天再算。
  const past = fearGreedSeries(
    (await simRows('cn.sentimentHistory', { days: 400, date: picked })) as FearGreedInputRow[],
  ).at(-1)!
  await expect(score).toHaveText(past.score === null ? '—' : String(Math.round(past.score)))
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-fear-greed-narrow', async ({ page }) => {
  await open(page, 'cn-fear-greed', { width: 520, height: 900 })
  await expect(page.locator('.kc-an-fg-score')).toHaveText(/^\d{1,3}$/)
  const box = (await page.locator('.kc-an-fg-score').boundingBox())!
  expect(box.width).toBeGreaterThan(0)
  await expect(page.locator('.kc-an-fg-parts thead .is-raw')).toBeHidden()
  await expect(page.locator('.kc-an-fg-trend svg')).toBeVisible()
})

test('ashare-tools-period-rank', async ({ page }) => {
  await open(page, 'cn-period-rank', { height: 520 })
  const names = async () =>
    (await dataRows(page).locator('.kc-an-symbol-name').allTextContents()).map((text) => text.trim())
  const rankOf = async (days: string, side: 'up' | 'down') => {
    const rows = await simRows('cn.periodRank', { days })
    return (side === 'up' ? rows : [...rows].reverse()).map((row) => String(row.name))
  }
  await expect(dataRows(page).first()).toBeVisible()
  expect(await names()).toEqual(await rankOf('5', 'up'))
  // 区间涨幅从高到低：第一行最高、最后一行最低。
  // browser-practice-allow brittle-locator: 列次序就是表头次序（名称、最新、区间涨幅），按列读整列的值
  const changes = await dataRows(page).locator('[data-col]:nth-child(4)').allTextContents()
  const numeric = changes.map((text) => Number(text.replace('−', '-').replace('%', '')))
  expect(numeric).toEqual([...numeric].sort((a, b) => b - a))
  // 换成 20 日、跌幅榜：次序按夹具重排，不是原来那一份。
  await choose(page, '区间', '20 日')
  await choose(page, '榜单', '跌幅榜')
  await expect.poll(names).toEqual(await rankOf('20', 'down'))
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-rps', async ({ page }) => {
  await open(page, 'cn-rps', { height: 640, width: 1100 })
  const rows = dataRows(page)
  // 经典 87 的一线红、范围全部：在池 = 当天红线数（redHistory 最后一个字）≥ 1。夹具按阈值套给的串，取一次同样的参数。
  await choose(page, '阈值', '经典 87/87/87')
  await choose(page, '红线', '一线红')
  await choose(page, '范围', '全部')
  const all = await simRows('cn.rps', { preset: 'classic' })
  const reds = (row: (typeof all)[number]) => String(row.redHistory)
  const today = (row: (typeof all)[number]) => Number(reds(row).at(-1))
  // 不从夹具来的：一线红里有票（夹具空了也会红）。
  await expect(rows.first()).toBeVisible()
  await expect(rows).toHaveCount(all.filter((row) => today(row) >= 1).length)
  // 汇总条写在池只数，跟表的行数对得上。
  await expect(page.locator('.kc-an-rps-sum')).toContainText(`在池 ${all.filter((row) => today(row) >= 1).length}`)
  // 池回溯：每行一排 30 个小格；夹具里整天缺档的那一天画成虚格，不画成「不在池」。
  const strip = rows.first().locator('.kc-an-daystrip-day')
  await expect(strip).toHaveCount(30)
  await expect(rows.first().locator('.kc-an-daystrip-day.is-missing').first()).toBeVisible()
  // 换成近 10 日：一排 10 格。
  await choose(page, '池回溯', '近 10 日')
  await expect(rows.first().locator('.kc-an-daystrip-day')).toHaveCount(10)
  // 上市满 365 日：「不可判定」单列，只留夹具里判不了的那几只。
  await choose(page, '上市满 365 日', '不可判定')
  await expect(rows).toHaveCount(all.filter((row) => today(row) >= 1 && row.listed365 === 'unknown').length)
  await choose(page, '上市满 365 日', '不筛')
  // 今日新入池：前一天判得了且红线数不到 1、今天到了。
  await choose(page, '显示', '今日新入池')
  const enters = all.filter((row) => {
    const before = reds(row).at(-2)
    return today(row) >= 1 && before !== undefined && before !== '-' && Number(before) < 1
  })
  await expect(rows).toHaveCount(enters.length)
  await choose(page, '显示', '在池')
  // 停在一行出悬停卡（日 K 与分时，取不到写中性的一句），离开就收。
  await rows.first().hover()
  const card = page.locator('.kc-an-rps-card')
  await expect(card).toBeVisible()
  await expect(card).toContainText(/日 K|K 线没取到|没有连接/)
  await page.mouse.move(2, 2)
  await expect(card).toHaveCount(0)
  // 情绪视图：一天一行，行数跟着池回溯（上面换成了近 10 日）；整天缺档的那一天（夹具里是 7 个交易日前）各列写「—」并写原因，不写 0。
  await choose(page, '视图', '情绪')
  await expect(rows).toHaveCount(10)
  // 「显示」「价格位置」只管个股视图：情绪视图里不出。
  await expect(page.getByRole('combobox', { name: '显示' })).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: '价格位置' })).toHaveCount(0)
  await expect(rows.filter({ hasText: '这一天没有存档' })).toHaveCount(1)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-new-high', async ({ page }) => {
  await open(page, 'cn-new-high')
  const expected = await simRows('cn.newHigh')
  const rows = dataRows(page)
  // 不从夹具来的：这一天有创新高的票（夹具空了也会红）。
  await expect(rows.first()).toBeVisible()
  await expect(rows).toHaveCount(expected.length)
  expect((await rows.locator('.kc-an-symbol-name').allTextContents()).map((text) => text.trim())).toEqual(
    expected.map((row) => String(row.name)),
  )
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-board-members', async ({ page }) => {
  // 新浪板块表里点一行，同一联动组里的「板块成分」换成那个板块的票；没点之前是空表与提示。
  await open(page, 'cn-sina-boards', {
    width: 760,
    height: 380,
    group: 'A',
    peer: { settings: { tool: 'cn-board-members' } },
    sync: { sector: true },
  })
  const boards = page.locator('#pane')
  const members = page.locator('#pane2')
  await expect(dataRows(boards).first()).toBeVisible()
  await expect(members.getByText('先在「新浪板块」里点一个板块')).toBeVisible()
  const first = await simRows('cn.boardMembers', { board: '机器人' })
  await dataRows(boards).filter({ hasText: '机器人' }).click()
  // 不从夹具来的：点了板块，成分表有票（夹具空了也会红）。
  await expect(dataRows(members).first()).toBeVisible()
  await expect(dataRows(members)).toHaveCount(first.length)
  expect((await dataRows(members).locator('.kc-an-symbol-name').allTextContents()).map((text) => text.trim())).toEqual(
    first.map((row) => String(row.name)),
  )
  // 换另一个板块：成分换成另一半票。
  const second = await simRows('cn.boardMembers', { board: '半导体' })
  await dataRows(boards).filter({ hasText: '半导体' }).click()
  await expect(dataRows(members)).toHaveCount(second.length)
  expect((await dataRows(members).locator('.kc-an-symbol-name').allTextContents()).map((text) => text.trim())).toEqual(
    second.map((row) => String(row.name)),
  )
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

// 每日数据汇总与今昨对比（#2681，复盘吧 Z104 / Z41）：数取模拟的 cn.dailyDigest（packages/market/src/sim/cn-digest.ts），期望值用同一个夹具函数算。
// 不从夹具来的断言：行数写死 20 / 60、最新一行在上、复盘往日时最上面一行就是那天、导出的 .blk 每行是 7 位码。
test('ashare-tools-daily-digest', async ({ page }) => {
  await open(page, 'cn-daily-digest', {
    width: 1280,
    height: 900,
    group: 'A',
    peer: { settings: { tool: 'cn-dragon-tiger-seats' } },
  })
  const rows = dataRows(page.locator('#pane'))
  await expect(rows).toHaveCount(20)
  const expected = (await simDigest(sim, 'cn.dailyDigest', { days: 20 })).rows
  const latest = expected.at(-1)!
  // 最新的在上；日期格是「月-日」加周几。
  await expect(rows.first().locator('[data-col="date"]')).toContainText(String(latest.date).slice(5))
  await expect(rows.first().locator('[data-col="limitUp"]')).toHaveText(String(latest.limitUp))
  // 列头点了排序：按涨停排，这一列的数从上到下单调（缺档那天的「—」排在最后）。
  await page.getByRole('columnheader', { name: '涨停', exact: true }).click()
  await expect
    .poll(async () => {
      const values = (await rows.locator('[data-col="limitUp"]').allTextContents()).filter((text) => text !== '—')
      const numbers = values.map(Number)
      const up = numbers.every((n, i) => i === 0 || n >= numbers[i - 1]!)
      const down = numbers.every((n, i) => i === 0 || n <= numbers[i - 1]!)
      return numbers.length > 1 && (up || down)
    })
    .toBe(true)

  // 点最新一天的第一个题材标签：表下展开那天这个题材的涨停个股，点一只，同一联动组的另一个面板换成它。
  const theme = String(latest.theme1)
  const dateRow = rows.filter({ has: page.locator('[data-col="date"]', { hasText: String(latest.date).slice(5) }) })
  const tag = dateRow.locator('.kc-an-digest-tag', { hasText: theme })
  await tag.click()
  await expect(tag).toHaveAttribute('aria-pressed', 'true')
  const drawer = page.locator('.kc-an-digest-drawer')
  await expect(drawer).toContainText(theme)
  const reasons = (await querySimCnPool(sim, 'cn.limitUpReasons', { date: latest.date })).rows
  const member = reasons.find((row) => String(row.reasons).split('+').includes(theme))!
  const memberButton = drawer.locator('.kc-an-digest-member', { hasText: String(member.name) })
  await expect(memberButton).toBeVisible()
  // 导出通达信板块：每行 7 位（市场位 + 代码），Windows 换行。
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    drawer.getByRole('button', { name: '导出通达信板块' }).click(),
  ])
  const text = await (await file.createReadStream()).toArray().then((chunks) => Buffer.concat(chunks).toString('utf8'))
  expect(text).toMatch(/^(\d{7}\r\n)+$/)
  expect(text).toContain(String(member.symbol).slice(0, 6))
  // 点之前同组的「龙虎榜席位」没有品种、是空态；点了换成这只票的席位。
  await expect(page.locator('#pane2 .kc-an-grid')).toHaveCount(0)
  await memberButton.click()
  await expect(page.locator('#pane2 .kc-an-badge').first()).toBeVisible()

  // 换成近 60 日：60 行。
  await choose(page, '区间', '近 60 日')
  await expect(rows).toHaveCount(60)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-daily-digest-replay', async ({ page }) => {
  // 复盘往日（PIT）：选 09-28（09-25 是中秋休市），最上面一行就是 09-28，没有它之后的日子。
  await open(page, 'cn-daily-digest', {
    width: 1280,
    height: 900,
    settings: { tool: 'cn-daily-digest', tradeDate: '2026-09-28' },
  })
  const rows = dataRows(page)
  await expect(rows).toHaveCount(20)
  await expect(rows.first().locator('[data-col="date"]')).toContainText('09-28')
  await expect(rows.filter({ has: page.locator('[data-col="date"]', { hasText: /09-(29|30)/ }) })).toHaveCount(0)
})

test('ashare-tools-sentiment-compare', async ({ page }) => {
  // 情绪温度的今昨四项（#3115）：今列取 cn.sentiment 分数那天那一行（与分数同源），昨列取每日汇总里按 A 股日历的前一个交易日那一行；
  // 档名与色带切点照数据的 emotionLabel（30 / 45 / 55 / 70）。
  await open(page, 'cn-desk-pulse', { height: 900 })
  const gauge = page.locator('[data-slot="sentiment-gauge"]')
  const compare = gauge.locator('[data-slot="sentiment-compare"]')
  const cell = (key: string, col: 'today' | 'yesterday') =>
    compare.locator(`tr[data-key="${key}"] td[data-col="${col}"]`)
  const [live] = (await querySimCnPool(sim, 'cn.sentiment', {})).rows
  expect(live!.date).toBe('2026-09-30')
  const before = (await simDigest(sim, 'cn.dailyDigest', { days: 2 })).rows.find((row) => row.date === '2026-09-29')!
  await expect(cell('limitUp', 'today')).toHaveText(String(live!.limitUp))
  await expect(cell('broken', 'today')).toHaveText(String(live!.broken))
  await expect(cell('sealRate', 'today')).toHaveText(`${Number(live!.sealRate).toFixed(1)}%`)
  await expect(cell('limitUp', 'yesterday')).toHaveText(String(before.limitUp))
  await expect(cell('sealRate', 'yesterday')).toHaveText(`${Number(before.sealRate).toFixed(1)}%`)
  // 档名只有一套：头上的字是五档之一，色带下的名字也是这五个，亮着的那一段跟头上的字是同一档。
  const names = ['弱势', '偏弱', '震荡', '偏强', '强势']
  await expect(gauge.locator('.k-sentiment-names span')).toHaveText(names)
  const level = await gauge
    .locator('[data-slot="sentiment-level"]')
    .evaluate((el) => getComputedStyle(el, '::after').content.replace(/"/g, ''))
  expect(names).toContain(level)
  const lit = await gauge
    .locator('.k-sentiment-seg')
    .evaluateAll((segs) => segs.findIndex((seg) => getComputedStyle(seg).opacity === '1'))
  expect(names[lit]).toBe(level)
  // 色带按出厂切点分段：最窄的「震荡」那段是两头的三分之一（10 分对 30 分）。
  const widths = await gauge
    .locator('.k-sentiment-seg')
    .evaluateAll((segs) => segs.map((seg) => seg.getBoundingClientRect().width))
  expect(widths[2]! / widths[0]!).toBeGreaterThan(0.3)
  expect(widths[2]! / widths[0]!).toBeLessThan(0.37)

  // 复盘往日跟回放日走：选 09-28，今列是 09-28 的 cn.sentiment，昨列是 09-24（09-25 中秋休市），不是表里位置上的上一行。
  await open(page, 'cn-desk-pulse', {
    height: 900,
    settings: { tool: 'cn-desk-pulse', tradeDate: '2026-09-28' },
  })
  const [past] = (await querySimCnPool(sim, 'cn.sentiment', { date: '2026-09-28' })).rows
  const replay = (await simDigest(sim, 'cn.dailyDigest', { days: 2, date: '2026-09-28' })).rows
  expect(replay.map((row) => row.date)).toEqual(['2026-09-24', '2026-09-28'])
  await expect(cell('limitUp', 'today')).toHaveText(String(past!.limitUp))
  await expect(cell('limitUp', 'yesterday')).toHaveText(String(replay[0]!.limitUp))
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-close-compare', async ({ page }) => {
  await open(page, 'cn-close-compare', { width: 520, height: 620 })
  const [before, today] = (await simDigest(sim, 'cn.dailyDigest', { days: 2 })).rows
  const head = page.locator('.kc-an-compare-head')
  await expect(head).toContainText(`${String(today!.date).slice(5)}`)
  await expect(head).toContainText(`${String(before!.date).slice(5)}`)
  await expect(head).toContainText(/变好 \d+ 项/)
  const rows = dataRows(page)
  await expect(rows).toHaveCount(12)
  // 涨停一行的差值是今天减昨天，带箭头；颜色是好坏（变多是变好）。
  const limitUp = rows.filter({ has: page.getByText('涨停', { exact: true }) })
  const delta = Number(today!.limitUp) - Number(before!.limitUp)
  const shown = delta > 0 ? `▲+${delta}` : delta < 0 ? `▼−${-delta}` : '±0'
  await expect(limitUp.locator('.kc-an-compare-delta')).toHaveText(new RegExp(shown.replace('+', '\\+')))
  if (delta !== 0)
    await expect(limitUp.locator('.kc-an-compare-delta')).toHaveClass(delta > 0 ? /is-better/ : /is-worse/)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

// 板块盘中轮动（#2675，TSP L16、复盘吧 Z103）：车道拨到 2026-10-22（周四）13:45，模拟源给到这一分钟的板块快照。
// 断言用户看得见的：20 条线与右端名字、切换后线变了、点榜单一行把板块写进联动组后它的线变成点名色并在榜单里标出来、缺快照的板块曲线断开、休市日写原因。
test('ashare-tools-board-rotation', async ({ page }) => {
  await open(page, 'cn-board-rotation', { width: 1100, height: 620, time: Date.parse('2026-10-22T13:45:00+08:00') })
  const chart = page.locator('.kc-br-svg')
  await expect(chart).toHaveAttribute('aria-label', '板块盘中净流入曲线，20 条')
  await expect(page.locator('.kc-br-clock')).toHaveText('10-22 截至 13:45')
  // 分钟数据画直线段（#2677 评审）：线是 polyline、一分钟一个点，不是带样条指令的 path。09:30–13:45 共 167 份快照
  // （上午 09:30–11:30 是 121 点、下午 13:00–13:45 是 46 点），没断开的板块一条线正好 167 个点，没有插出来的点。
  await expect(page.locator('.kc-br-svg path')).toHaveCount(0)
  const counts = await page
    .locator('.kc-br-line')
    .evaluateAll((nodes) => nodes.map((node) => (node.getAttribute('points') ?? '').trim().split(/\s+/).length))
  expect(Math.max(...counts)).toBe(121 + 46)
  // 午休不占宽度：11:30 与 13:00 落在同一个横坐标，正好在 09:30 与 15:00 的正中。
  const ticks = await page
    .locator('.kc-br-xtick line')
    .evaluateAll((nodes) => nodes.map((node) => Number(node.getAttribute('x1'))))
  expect(Math.abs(ticks[2]! - (ticks[0]! + ticks[4]!) / 2)).toBeLessThan(0.5)
  // 右端名字只给每组前 5，其余合成「+N 条」。
  await expect(page.locator('.kc-br-label')).toHaveCount(10)
  await expect(page.locator('.kc-br-more').filter({ hasText: /^\+5 条$/ })).toHaveCount(2)
  // 右端名字带读数（亿 / 万），彼此不重叠：相邻两个的纵坐标至少隔一行。
  const labels = page.locator('.kc-br-label text')
  await expect(labels.first()).toContainText(/[+−-][\d,.]+(亿|万)/)
  const ys = (await labels.evaluateAll((nodes) => nodes.map((node) => Number(node.getAttribute('y'))))).sort(
    (a, b) => a - b,
  )
  for (let i = 1; i < ys.length; i += 1) expect(ys[i]! - ys[i - 1]!).toBeGreaterThanOrEqual(12.9)
  // 按住拖动游标：按下钉在那一分钟，拖着走游标跟着走，松开留在最后的位置；松开后只是悬停不再挪它（#2677 Codex P2）。
  const clock = page.locator('.kc-br-clock')
  const box = (await chart.boundingBox())!
  await page.mouse.move(box.x + 120, box.y + box.height / 2)
  await page.mouse.down()
  const pressed = (await clock.innerText()).trim()
  await page.mouse.move(box.x + 260, box.y + box.height / 2, { steps: 5 })
  await expect(clock).not.toHaveText(pressed)
  const dragged = (await clock.innerText()).trim()
  await page.mouse.up()
  await page.mouse.move(box.x + 180, box.y + box.height / 3)
  await expect(clock).toHaveText(dragged)
  // 重放停下后同样能拖。
  await page.getByRole('button', { name: '重放当天走势' }).click()
  await page.mouse.move(box.x + 140, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 300, box.y + box.height / 2, { steps: 5 })
  await page.mouse.up()
  await expect(page.getByRole('button', { name: '重放当天走势' })).toBeVisible()
  const afterReplay = (await clock.innerText()).trim()
  await page.mouse.move(box.x + 100, box.y + box.height / 3)
  await expect(clock).toHaveText(afterReplay)
  await chart.dblclick({ position: { x: 100, y: 40 } })
  await page.mouse.move(box.x + 5, box.y + box.height + 40)
  await expect(clock).toHaveText('10-22 截至 13:45')
  // 只看流入：线只剩流入那一组。
  await page.getByRole('button', { name: '流入', exact: true }).click()
  await expect(chart).toHaveAttribute('aria-label', '板块盘中净流入曲线，10 条')
  await page.getByRole('button', { name: '全部', exact: true }).click()
  // 点榜单里一个不在线里的板块：写进联动组，它作为点名的线画出来（琥珀色），榜单那一行标出来。
  const offRow = page
    .locator('.kc-br-rank tbody tr')
    .filter({ has: page.locator('i.is-off') })
    .first()
  const name = (await offRow.locator('.kc-br-rank-name').innerText()).trim()
  await offRow.click()
  await expect(chart).toHaveAttribute('aria-label', '板块盘中净流入曲线，21 条')
  await expect(page.locator('.kc-br-rank tr.is-picked .kc-br-rank-name')).toHaveText(name)
  await expect(page.locator('.kc-br-line.is-hot').first()).toHaveCSS('stroke-width', '2.25px')
  // 概念里放了最坏情况：超长名字截短加省略号，10:40–11:05 缺快照的「鸿蒙」曲线断成两段。
  await page.getByRole('button', { name: '概念', exact: true }).click()
  await expect(labels.filter({ hasText: '超长名称模拟' }).first()).toContainText('…')
  await expect(page.locator('.kc-br-line[data-name="鸿蒙"]')).toHaveCount(2)
  // 涨跌幅曲线：纵轴是百分数。
  await page.getByRole('button', { name: '涨跌幅', exact: true }).click()
  await expect(chart).toHaveAttribute('aria-label', /板块盘中涨跌幅曲线/)
  await expect(page.locator('.kc-br-grid text').first()).toHaveText(/%$/)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-board-rotation-closed-day', async ({ page }) => {
  await open(page, 'cn-board-rotation', {
    width: 900,
    height: 460,
    time: Date.parse('2026-10-22T13:45:00+08:00'),
    settings: { tool: 'cn-board-rotation', tradeDate: '2026-10-18' },
  })
  await expect(page.locator('.kc-br-empty')).toContainText('2026-10-18 不是交易日')
  await expect(page.locator('.kc-br-line')).toHaveCount(0)
})

// 轮到谁（#3124，板块盘中轮动的另一种画法）：换过去看得到棒子和答案，门槛拖大棒数变少，时间拖回上午只剩那时传过的棒，点一行写出这个板块今天的涨停。
test('ashare-tools-board-relay', async ({ page }) => {
  await open(page, 'cn-board-rotation', { width: 1100, height: 620, time: Date.parse('2026-10-22T15:30:00+08:00') })
  await page.getByRole('button', { name: '轮到谁', exact: true }).click()
  const relay = page.getByTestId('board-relay')
  const led = relay.locator('li[data-led]')
  await expect(led.first()).toBeVisible()
  const all = await led.count()
  expect(all).toBeGreaterThan(3)
  await expect(page.getByTestId('relay-now')).toContainText(/传了 \d+ 棒/)
  await expect(page.getByTestId('relay-next')).toContainText(/\d+ 回 \d+ 回涨/)
  await relay.getByRole('slider', { name: '连着领够几分钟算接棒' }).press('End')
  await expect.poll(() => led.count()).toBeLessThan(all)
  await relay.getByRole('slider', { name: '连着领够几分钟算接棒' }).press('Home')
  const time = relay.getByRole('slider', { name: '看哪一刻领到谁' })
  await time.press('Home')
  for (let step = 0; step < 4; step += 1) await time.press('Shift+ArrowRight')
  await expect(time).toHaveAttribute('aria-valuetext', '10:10')
  await expect.poll(() => led.count()).toBeLessThan(all)
  await relay.getByRole('button', { name: '回到现在' }).click()
  const row = relay.locator('li').filter({ hasText: '软件开发' })
  await row.getByRole('button').click()
  await expect(page.getByTestId('relay-limit-up')).toContainText(/软件开发 涨停 \d+ 只/)
  // 在曲线画法里换板块类型，点中的行业也一起清掉。
  await page.getByRole('button', { name: '曲线', exact: true }).click()
  await page.getByRole('button', { name: '概念', exact: true }).click()
  await page.getByRole('button', { name: '轮到谁', exact: true }).click()
  await expect(relay.locator('li').first()).toBeVisible()
  await expect(relay).not.toContainText('软件开发')
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

// 封得牢吗（#3124，封板盘口的默认画法）：拖门槛，不稳的只数跟着变；拖时间轴回到上午，列表换成那一刻封着的票并标出后来炸的，按「回到现在」复原。
test('ashare-tools-money-shift', async ({ page }) => {
  // 「资金轮动」（#3124）：框一段时间，两边的板块与答案一起变；点板块看里面谁在吸钱；概念剔掉不是题材的；重放走到头回到现在。
  await page.setViewportSize({ width: 1040, height: 600 })
  await open(page, 'cn-money-shift', { width: 1000, height: 560 })
  const shift = page.getByTestId('money-shift')
  const say = page.getByTestId('money-say')
  await expect(say).toContainText('14:30–15:00', { timeout: 20_000 })
  await expect(say).toContainText('流出最多')
  await expect(say).toContainText('流入最多')
  await expect(shift.getByText(/30 个行业合计流[入出]/)).toBeVisible()

  // 拖框的中间：整段往回挪，长短不变。
  const track = (await page.getByTestId('money-span').boundingBox())!
  const x = (m: number) => track.x + (track.width * m) / 240
  await page.mouse.move(x(225), track.y + 20)
  await page.mouse.down()
  await page.mouse.move(x(105), track.y + 20, { steps: 6 })
  await page.mouse.up()
  await expect(say).toContainText('11:00–13:00')
  // 拖左边那一头：只改长短。重放完停在最新，长短还是自己拖的。
  await page.getByRole('slider', { name: '从几点' }).press('Shift+ArrowLeft')
  await expect(say).toContainText('10:50–13:00')
  await page.getByRole('button', { name: '重放当天走势' }).click()
  await expect(page.getByRole('button', { name: '停止重放' })).toBeVisible()
  await expect(say).toContainText('14:20–15:00', { timeout: 16_000 })
  await expect(page.getByRole('button', { name: '重放当天走势' })).toBeVisible()
  await expect(page.getByRole('button', { name: '回到现在' })).toHaveCount(0)
  await page.getByRole('button', { name: '30 分', exact: true }).click()
  await expect(say).toContainText('14:30–15:00')
  await page.getByRole('slider', { name: '到几点' }).press('Shift+ArrowLeft')
  await expect(say).toContainText('14:30–14:50')
  await page.getByRole('button', { name: '回到现在' }).click()
  await expect(say).toContainText('14:30–15:00')

  // 点流进最多的板块：下面列里面的票，再点一次收起。
  const first = shift.locator('.kc-ms-row[data-side="into"]').first()
  const name = (await first.getAttribute('title'))!
  await first.click()
  await expect(page.getByTestId('money-stocks')).toContainText(name)
  await expect(first).toHaveAttribute('aria-pressed', 'true')
  await first.click()
  await expect(page.getByTestId('money-stocks')).toContainText('点板块')

  // 概念：不合计；属性类板块默认藏着，点一下都看。
  await page.getByRole('button', { name: '概念', exact: true }).click()
  await expect(shift.getByText('同一只个股会计入多个概念，所以不连线、不合计')).toBeVisible()
  await page.getByRole('button', { name: /只看题材，已隐藏 \d+ 个/ }).click()
  await expect(page.getByRole('button', { name: '只看题材', exact: true })).toHaveAttribute('aria-pressed', 'false')
})

test('ashare-tools-ladder-replay', async ({ page }) => {
  // 「连板回放」（#3124）：模拟里 605990 十点一刻封上、十点半炸、十点三刻回封，拖时间看它在左右两边来回；按行业筛；重放走到头回到现在。
  await page.setViewportSize({ width: 1040, height: 600 })
  await open(page, 'cn-ladder-replay', { width: 1000, height: 560 })
  const ladder = page.getByTestId('ladder-replay')
  const say = page.getByTestId('ladder-say')
  const time = page.getByRole('slider', { name: '选择时刻' })
  const sealed = ladder.locator('.kc-lr-side[data-side="sealed"]')
  const trying = ladder.locator('.kc-lr-side[data-side="try"]')
  await expect(sealed.getByText('回封 10:45')).toBeVisible({ timeout: 20_000 })
  await expect(sealed.getByText('竞价')).toBeVisible()
  await expect(say).toContainText('封板率')
  const name = (await sealed.locator('.kc-lr-cell', { hasText: '回封 10:45' }).locator('b').innerText()).trim()

  // 拖到 10:35：它炸着，在左边；黄字写这时封住的到最后还封着几只。
  const box = (await time.boundingBox())!
  await page.mouse.move(box.x + box.width * (200 / 240), box.y + 20)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * (65 / 240), box.y + 20, { steps: 6 })
  await page.mouse.up()
  await expect(say).toContainText('10:35')
  await expect(trying.locator('.kc-lr-cell', { hasText: name })).toContainText('炸 10:30')
  await expect(say).toContainText('此刻封住的')
  // 再往前到 10:20：封着，还没炸过。
  await time.press('Shift+ArrowLeft')
  await time.press('ArrowLeft')
  await expect(sealed.locator('.kc-lr-cell', { hasText: name })).toContainText('10:15')
  await page.getByRole('button', { name: '回到现在' }).click()
  await expect(sealed.getByText('回封 10:45')).toBeVisible()

  // 按行业筛：点一个只剩它的票，再点一次全回来。
  const cells = ladder.locator('.kc-lr-cell')
  const all = await cells.count()
  await page.getByRole('button', { name: '行业', exact: true }).click()
  const chip = page.getByTestId('ladder-groups').getByRole('button').first()
  await chip.click()
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  await expect(cells).not.toHaveCount(all)
  await chip.click()
  await expect(cells).toHaveCount(all)

  await page.getByRole('button', { name: '重放当天走势' }).click()
  await expect(page.getByRole('button', { name: '停止重放' })).toBeVisible()
  await expect(sealed.getByText('回封 10:45')).toBeVisible({ timeout: 16_000 })
  await expect(page.getByRole('button', { name: '重放当天走势' })).toBeVisible({ timeout: 16_000 })
})

test('ashare-tools-board-quadrant', async ({ page }) => {
  // 「板块强弱图」（#3124）：拖日期点跟着走、松手停在整天；点一个板块列里面的票，再点一次收起；行业没有「只看题材」。
  await page.setViewportSize({ width: 1040, height: 600 })
  await open(page, 'cn-board-quadrant', { width: 1000, height: 560 })
  const map = page.getByTestId('board-quadrant')
  const days = page.getByRole('slider', { name: '看哪一天' })
  await expect(map.locator('.kc-bq-name').first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('quadrant-say')).toContainText('领涨')
  const latest = await days.getAttribute('aria-valuetext')
  const spots = () => map.locator('svg circle').evaluateAll((dots) => dots.map((dot) => dot.getAttribute('cx')).join())
  const before = await spots()

  const box = (await days.boundingBox())!
  await page.mouse.move(box.x + box.width * 0.9, box.y + 14)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.4, box.y + 14, { steps: 6 })
  await page.mouse.up()
  await expect(days).not.toHaveAttribute('aria-valuetext', latest!)
  await expect.poll(spots).not.toBe(before)
  // 选中的就是指着的那一格（头几天没画格，格子从第一个能看的日子铺起）。
  const on = (await map.locator('.kc-bq-days > [data-on]').boundingBox())!
  expect(on.x).toBeLessThanOrEqual(box.x + box.width * 0.4 + 1)
  expect(on.x + on.width).toBeGreaterThanOrEqual(box.x + box.width * 0.4 - 1)
  await page.getByRole('button', { name: '回到最新' }).click()
  await expect(days).toHaveAttribute('aria-valuetext', latest!)

  const first = map.locator('.kc-bq-item').first()
  const name = (await first.getAttribute('title'))!
  await first.click()
  const members = page.getByTestId('quadrant-members')
  await expect(members).toContainText(name)
  await expect(members.getByRole('button').first()).toBeVisible()
  await first.click()
  await expect(members).toContainText('点一个板块')

  await page.getByRole('button', { name: '行业', exact: true }).click()
  await expect(page.getByRole('button', { name: /只看题材/ })).toHaveCount(0)
  await page.getByRole('button', { name: '用 12 秒重放这些天' }).click()
  await expect(page.getByRole('button', { name: '停止重放' })).toBeVisible()
  await expect(page.getByRole('button', { name: '用 12 秒重放这些天' })).toBeVisible({ timeout: 16_000 })
  await expect(days).toHaveAttribute('aria-valuetext', latest!)
})

test('ashare-tools-next-seal', async ({ page }) => {
  // 「明日连板概率」（#3124）：拖框的角，过去一年的次数跟着变；键盘一格一格地动；回头看上一天写接上几只。
  await page.setViewportSize({ width: 1040, height: 600 })
  await open(page, 'cn-next-seal', { width: 1000, height: 560 })
  const say = page.getByTestId('next-seal-say')
  const plot = page.locator('.kc-ns-plot')
  await expect(plot).toBeVisible({ timeout: 20_000 })
  await expect(say).toContainText('10:00 前封板、封单占流通盘 1% 以上的有')
  const before = await say.textContent()
  const gain = page.getByTestId('next-seal-gain')
  const gainBefore = await gain.textContent()

  const box = (await plot.boundingBox())!
  const grip = (await page.locator('.kc-ns-grip[data-axis="both"]').boundingBox())!
  await page.mouse.move(grip.x + 6, grip.y + 6)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * (11 / 13), box.y + box.height * (10 / 11), { steps: 6 })
  await page.mouse.up()
  await expect(say).toContainText('14:00 前封板、封单占流通盘 0.1% 以上的有')
  await expect(say).not.toHaveText(before!)
  await expect(gain).not.toHaveText(gainBefore!)

  const until = page.getByRole('slider', { name: '最晚封板时刻' })
  await until.press('ArrowLeft')
  await expect(until).toHaveAttribute('aria-valuetext', '13:30')
  await page.getByRole('button', { name: '3 板以上' }).click()
  await page.getByRole('button', { name: '全部', exact: true }).click()

  await page.getByRole('button', { name: /验证 .+ 的预估/ }).click()
  await expect(say).toContainText(/(实际|目前已)再涨停/)
  await page.getByRole('button', { name: /验证 .+ 的预估/ }).click()
  await expect(say).not.toContainText(/(实际|目前已)再涨停/)
})

test('ashare-tools-auction-hold', async ({ page }) => {
  // 「涨停留存」（#3124）：拖到 9:15 全都挂着，拖回 9:25 有掉的；只看掉了的；重放走完停在最后。
  await page.setViewportSize({ width: 1040, height: 600 })
  await open(page, 'cn-auction-hold', { width: 1000, height: 560 })
  const hold = page.getByTestId('auction-hold')
  const bars = page.getByRole('slider', { name: '选择竞价时刻' })
  await expect(bars).toHaveAttribute('aria-valuetext', '9:25', { timeout: 20_000 })
  await expect(page.getByTestId('auction-hold-say')).toContainText('未撮合买单')
  await expect(hold.locator('.kc-ah-cell[data-gone]').first()).toContainText('掉')

  const box = (await bars.boundingBox())!
  await page.mouse.move(box.x + box.width * 0.95, box.y + 50)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.03, box.y + 50, { steps: 8 })
  await page.mouse.up()
  await expect(bars).toHaveAttribute('aria-valuetext', '9:15')
  await expect(hold.locator('.kc-ah-cell[data-gone]')).toHaveCount(0)
  await bars.press('End')
  await expect(bars).toHaveAttribute('aria-valuetext', '9:25')

  await page.getByRole('button', { name: '已掉下', exact: true }).click()
  await expect(hold.locator('.kc-ah-cell:not([data-gone])')).toHaveCount(0)
  await page.getByRole('button', { name: '用 12 秒重放竞价' }).click()
  await expect(bars).toHaveAttribute('aria-valuetext', '9:15')
  await expect(page.getByRole('button', { name: '用 12 秒重放竞价' })).toBeVisible({ timeout: 16_000 })
  await expect(bars).toHaveAttribute('aria-valuetext', '9:25')
})

test('ashare-tools-near-limit', async ({ page }) => {
  // 「临近涨停」（#2453）：门槛往右拖，在里面的变少；时间往回拖，每行写后来碰没碰到板；重放走完回到最后。
  await page.setViewportSize({ width: 1040, height: 700 })
  await open(page, 'cn-near-limit', { width: 1000, height: 640 })
  const near = page.getByTestId('near-limit')
  const within = near.getByRole('slider', { name: '距涨停的范围' })
  const time = near.getByRole('slider', { name: '选择时刻' })
  await expect(within).toHaveAttribute('aria-valuetext', '1.5%', { timeout: 20_000 })
  await expect(page.getByTestId('near-limit-say')).toContainText('进过这个范围')

  // 「20%」关掉，数要跟着变（单位换算错过一次，按了没反应）。
  const say = page.getByTestId('near-limit-say')
  const all = (await say.textContent())!
  await near.getByRole('button', { name: '20%' }).click()
  await expect(say).not.toHaveText(all)
  await near.getByRole('button', { name: '20%' }).click()
  await expect(say).toHaveText(all)

  await time.press('Home')
  for (let i = 0; i < 6; i++) await time.press('Shift+ArrowRight')
  await expect(page.getByTestId('near-limit-say')).toContainText('此刻封住')
  await expect(near.locator('.kc-nl-later').first()).toHaveText(/封板|触板/)

  const grip = (await within.boundingBox())!
  await expect(near.locator('.kc-nl-row[data-on]')).not.toHaveCount(0)
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 60)
  await page.mouse.down()
  await page.mouse.move(grip.x + 5000, grip.y + 60, { steps: 6 })
  await page.mouse.up()
  await expect(within).toHaveAttribute('aria-valuetext', '0.2%')
  await expect(near.locator('.kc-nl-row:not([data-on])')).not.toHaveCount(0)

  await near.getByRole('button', { name: /重放/ }).click()
  await expect(near.locator('.kc-nl-later').first()).toBeAttached()
  await expect(near.locator('.kc-nl-later')).toHaveCount(0, { timeout: 16_000 })
})

test('ashare-tools-seal-hold', async ({ page }) => {
  await open(page, 'cn-seal-book', { width: 980, height: 620, time: Date.parse('2026-10-22T15:30:00+08:00') })
  const hold = page.getByTestId('seal-hold')
  await expect(hold.locator('li')).toHaveCount(114)
  const shaky = async () => hold.locator('li[data-group="shaky"]').count()
  const before = await shaky()
  expect(before).toBeGreaterThan(0)
  await expect(hold.locator('li').first()).toHaveAttribute('data-group', 'shaky')
  // 门槛降到最低：不稳的变少。
  await hold.getByRole('slider', { name: '封单剩不到几成算不稳' }).press('Home')
  await expect.poll(shaky).toBeLessThan(before)
  // 时间拖回 10:20：13:45 炸的那些那时还封着，标「后来炸」。
  const time = hold.getByRole('slider', { name: '看哪一刻的封单' })
  await expect(hold.getByText('后来炸', { exact: true })).toHaveCount(0)
  await time.press('Home')
  for (let step = 0; step < 5; step += 1) await time.press('Shift+ArrowRight')
  await expect(time).toHaveAttribute('aria-valuetext', '10:20')
  await expect(hold.getByText('后来炸', { exact: true }).first()).toBeAttached()
  await hold.getByRole('button', { name: '回到现在' }).click()
  await expect(time).toHaveAttribute('aria-valuetext', '现在')
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

// 封板盘口的明细（#2768，TSP L06 / L07 / L08）：车道拨到 2026-10-22（周四）15:30，模拟源给全天的五档判定（一百多只涨停、几只跌停）。
// 断言用户看得见的：计数一行跟列表对得上、真封排在假封前面并按封单额从大到小、切到封单量读数写股、跌停池的翘板带时刻且用跌停色、
// 按异动排时最新的事在最前、往日整块写原因且不逐行重复。
test('ashare-tools-seal-book', async ({ page }) => {
  await open(page, 'cn-seal-book', { width: 980, height: 620, time: Date.parse('2026-10-22T15:30:00+08:00') })
  const book = page.getByTestId('seal-book')
  await book.getByRole('button', { name: '明细', exact: true }).click()
  const rows = book.locator('tbody tr')
  await expect(rows).toHaveCount(114)
  const counts = page.getByTestId('seal-counts')
  const real = await book.locator('tbody tr[data-status="real"]').count()
  expect(real).toBeGreaterThan(0)
  await expect(counts).toContainText(`真封 ${real}`)
  await expect(counts).toContainText(/假封 \d+/)
  await expect(counts).toContainText(/待定 \d+/)
  await expect(book.locator('.kc-sb-asof')).toHaveText('盘口 14:56')
  // 默认按封单额：真封在前，第一行的封单额不小于第二行（亿 / 万照写）。
  await expect(rows.first()).toHaveAttribute('data-status', 'real')
  await expect(rows.first().locator('.kc-sb-seal-text')).toHaveText(/^[\d,.]+(亿|万)$/)
  // 假封写对面的挂单量，琥珀色的「卖 …股」。
  await expect(
    book
      .locator('.kc-sb-against')
      .filter({ hasText: /^卖 [\d,.]+万?股$/ })
      .first(),
  ).toBeVisible()
  // 切到封单量：表头与读数都写股。
  await page.getByRole('button', { name: '封单量', exact: true }).click()
  await expect(book.locator('th.kc-sb-c-seal')).toHaveText('封单量')
  await expect(rows.first().locator('.kc-sb-seal-text')).toHaveText(/股$/)
  // 按异动排：最新的事（13:45 炸板）在最前。
  await page.getByRole('button', { name: '异动', exact: true }).click()
  await expect(rows.first().locator('.kc-sb-event')).toHaveText('炸板13:45')
  // 跌停池：翘板 14:10，真封用跌停一侧的颜色。
  await page.getByRole('button', { name: /^跌停 \d+$/ }).click()
  await expect(rows).toHaveCount(9)
  await expect(book.locator('.kc-sb-event').filter({ hasText: '翘板' }).first()).toHaveText('翘板14:10')
  await expect(book.locator('.kc-sb-chip.is-down').first()).toHaveText('真封')
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-seal-book-past-day', async ({ page }) => {
  await open(page, 'cn-seal-book', {
    width: 760,
    height: 460,
    time: Date.parse('2026-10-22T15:30:00+08:00'),
    settings: { tool: 'cn-seal-book', tradeDate: '2026-10-21' },
  })
  await expect(page.getByTestId('seal-block')).toContainText('往日补不回来')
  await expect(page.getByTestId('seal-counts')).toContainText('真封 0')
  await expect(page.locator('.kc-sb-reason').filter({ hasText: '历史日期' })).toHaveCount(0)
})
// 概念强度（#2856，TSP L13 / L14）：模拟源每种板块 3 个，全取到；龙头分缺量比（数据源没有）。同一联动组里开两个「概念强度」（左 #pane、右 #pane2）。
// 断言用户看得见的：领涨榜只有上涨的板块、领跌榜只有下跌的（没有就是空态）、强度是 0–100 的数、矩阵换「跌幅」排序后均涨幅从低到高、
// 没点过板块时不自己挑一个（详情写提示）、在左边点板块后两边的详情都换成它（写进了联动组）、
// 在右边换一个板块后左边点过的作废、跟着联动组换（#2857 审阅）、左边换到行业后详情不自己挑行业板块，再点行业板块两边一起换、
// 悬停拆解条出小卡写按几项算与缺量比。
test('ashare-tools-board-strength', async ({ page }) => {
  await open(page, 'cn-board-strength', {
    width: 900,
    height: 1100,
    group: 'A',
    peer: { settings: { tool: 'cn-board-strength' } },
    sync: { sector: true },
  })
  const tool = page.locator('#pane')
  const other = page.locator('#pane2')
  await expect(tool.getByTestId('bs-progress')).toHaveText('3 个板块')
  await expect(other.getByTestId('bs-progress')).toHaveText('3 个板块')
  const leading = tool.getByTestId('bs-leading').locator('li[data-board]')
  const falling = tool.getByTestId('bs-falling').locator('li[data-board]')
  const percent = (text: string) => Number((/([+−-]?\d+\.\d\d)%/.exec(text)?.[1] ?? 'NaN').replace('−', '-'))
  const changesOf = async (rows: Locator) =>
    (await rows.locator('.kc-bs-change').allTextContents()).map((text) => percent(text))
  await expect(leading.first()).toBeVisible()
  for (const value of await changesOf(leading)) expect(value).toBeGreaterThan(0)
  for (const value of await changesOf(falling)) expect(value).toBeLessThan(0)
  if ((await falling.count()) === 0) await expect(tool.getByTestId('bs-falling')).toContainText('没有下跌的板块')
  for (const text of await tool.locator('[data-slot="strength"]').allTextContents()) {
    expect(Number(text)).toBeGreaterThanOrEqual(0)
    expect(Number(text)).toBeLessThanOrEqual(100)
  }
  await expect(tool.getByTestId('bs-notes')).toContainText('龙头分缺量比')
  // 没点过板块、联动组也没有板块：不自己挑一个，写提示。
  await expect(tool.getByTestId('bs-members-empty')).toBeVisible()
  await expect(tool.getByTestId('bs-members')).toHaveCount(0)

  // 跌幅排序：矩阵的均涨幅从低到高。
  const matrix = tool.getByTestId('bs-matrix')
  await matrix.getByRole('button', { name: '跌幅', exact: true }).click()
  const changes = async () =>
    (await matrix.locator('[data-board]').evaluateAll((rows) => rows.map((row) => row.textContent ?? ''))).map(percent)
  await expect
    .poll(async () => {
      const list = await changes()
      return list.length === 3 && list.every((value, i) => i === 0 || value >= list[i - 1]!)
    })
    .toBe(true)

  // 在左边点领涨主线的第一个板块：左边详情换成它；右边没点过，跟着联动组也换成它（写进了联动组）。
  const first = (await leading.first().getAttribute('data-board'))!
  await leading.first().locator('.kc-bs-item-main').click()
  await expect(tool.getByTestId('bs-members')).toHaveAttribute('data-board', first)
  await expect(other.getByTestId('bs-members')).toHaveAttribute('data-board', first)

  // 在右边换一个板块：左边点过的作废，跟着联动组换（#2857 审阅：本地点过的不能一直盖过联动）。
  const second = (await other.getByTestId('bs-leading').locator('li[data-board]').nth(1).getAttribute('data-board'))!
  expect(second).not.toBe(first)
  await other.getByTestId('bs-leading').locator('li[data-board]').nth(1).locator('.kc-bs-item-main').click()
  await expect(other.getByTestId('bs-members')).toHaveAttribute('data-board', second)
  await expect(tool.getByTestId('bs-members')).toHaveAttribute('data-board', second)

  // 左边换到行业：联动组还是那个概念板块，详情不自己挑一个行业板块，写明联动组的板块不在这一页。
  await tool.getByTestId('board-strength').getByRole('button', { name: '行业', exact: true }).click()
  await expect(tool.getByTestId('bs-progress')).toHaveText('3 个板块')
  await expect(tool.getByTestId('bs-members-empty')).toContainText(second)
  // 点一个行业板块：左边详情换成它；右边还在概念页，写明联动组的板块（这个行业板块）不在它那一页。
  const industry = (await matrix.locator('[data-board]').first().getAttribute('data-board'))!
  await matrix.locator('[data-board]').first().click()
  await expect(tool.getByTestId('bs-members')).toHaveAttribute('data-board', industry)
  await expect(other.getByTestId('bs-members-empty')).toContainText(industry)

  // 悬停第一只的拆解条：小卡写按几项算（缺量比；模拟成分的涨停标记按涨幅判，跟模拟涨停池对不上，涨停的票连板数也缺，所以是 4 或 5 项）。
  const bar = tool.getByTestId('bs-members').locator('.kc-cb').first()
  await bar.locator('.kc-cb-seg').first().hover()
  const card = page.getByTestId('bs-card')
  await expect(card).toContainText(/按 [45]\/6 项算/)
  await expect(card.locator('tr[data-factor="volume"]')).toContainText('数据源没有量比')
})

// 重点资讯（#2712，复盘吧 Z33）：车道拨到 2026-10-22（周四）15:30，模拟快讯全天 14 条（两对重复各合成一条）加 8 条模拟公告，共 20 件事；
// 自选里放模拟深主板（004998）：它的三条公告、一条快讯与那条超长快讯都算「涉及自选」。重点 9 件：「重点」组是最新的 6 件，其余 14 件在「更多」组。
test('ashare-tools-key-news', async ({ page }) => {
  await open(page, 'cn-key-news', {
    width: 1000,
    height: 720,
    time: Date.parse('2026-10-22T15:30:00+08:00'),
    displayZone: 'Asia/Shanghai',
    watchlists: [{ id: 'w-default', name: '自选', items: [{ type: 'symbol', ref: '004998.XSHE' }], sort: null }],
  })
  const pane = page.locator('#pane')
  const items = pane.locator('.k-news-item')
  const groups = pane.locator('.k-news-group')
  const count = pane.locator('.kc-kn-count')
  const search = pane.getByRole('searchbox', { name: '搜索标题、正文、品种' })
  await expect(count).toHaveText('重点 9 · 共 20 条', { timeout: 30_000 })
  await expect(groups).toHaveText(['重点6', '更多14'])
  await expect(items).toHaveCount(20)
  await expect(pane.locator('.k-news-item[data-important]')).toHaveCount(9)
  // 新的在前：15:00 的异常波动公告（涉及自选）打头，写钟点、来源、原因标签。
  const first = items.first()
  await expect(first.locator('.k-news-title')).toContainText('异常波动')
  await expect(first.locator('.k-news-time')).toHaveText('15:00')
  await expect(first.locator('.k-news-source')).toHaveText('模拟公告')
  await expect(first.locator('.k-news-tag')).toHaveText(['自选'])
  // 降准那条：来源标红加政策关键字，两个标签。
  await expect(items.filter({ hasText: '存款准备金率' }).locator('.k-news-tag')).toHaveText(['来源重点', '政策'])
  // 重复的合成一条：证监会那条重发、机器人板块换写法再报，各写「合并 2 条」。
  await expect(pane.locator('.k-news-sources')).toHaveText(['合并 2 条', '合并 2 条'])
  await expect(items.filter({ hasText: '证监会' })).toHaveCount(1)

  // 只看自选相关（类别芯片）：只剩涉及模拟深主板的 5 件，都是重点。
  const mine = pane.getByRole('button', { name: '自选相关', exact: true })
  await mine.click()
  await expect(count).toHaveText('5 / 20 条')
  await expect(groups).toHaveText(['重点5'])
  await mine.click()

  // 只看重点（频道）：9 件，「重点」组 6 件、「更多」组 3 件。
  const tiers = pane.getByRole('group', { name: '分层' })
  await tiers.getByRole('button', { name: '重点', exact: true }).click()
  await expect(count).toHaveText('9 / 20 条')
  await expect(groups).toHaveText(['重点6', '更多3'])
  await tiers.getByRole('button', { name: '全部', exact: true }).click()

  // 来源只选公告：8 件，其中 3 件重点。
  await pane.getByRole('button', { name: '模拟公告', exact: true }).click()
  await expect(count).toHaveText('8 / 20 条')
  await expect(groups).toHaveText(['重点3', '更多5'])
  for (const source of await pane.locator('.k-news-source').allTextContents()) expect(source).toBe('模拟公告')

  // 加上关键字：公告里没有「证监会」，筛空了给「清除筛选」，点了回到全部。
  await search.fill('证监会')
  await expect(pane.getByText('没有符合筛选的资讯')).toBeVisible()
  await pane.getByRole('button', { name: '清除筛选' }).click()
  await expect(count).toHaveText('重点 9 · 共 20 条')
  await expect(search).toHaveValue('')
  await search.fill('证监会')
  await expect(items).toHaveCount(1)
  await expect(items.first().locator('.k-news-tag')).toHaveText(['监管'])
  await search.fill('')

  // 口径收在 ⓘ 里。
  await pane.getByRole('button', { name: '口径' }).click()
  await expect(page.getByText(/重点按规则判：来源标了重点、标题含监管或政策关键字.*涉及自选或持仓/)).toBeVisible()
  await page.keyboard.press('Escape')

  // 点条目上的品种：面板发出换品种（联动组跟着换）。
  await first.getByRole('button', { name: '模拟深主板 004998' }).click()
  await expect
    .poll(() => page.evaluate(() => window.panelHarness.actions.filter((action) => action.type === 'symbol')))
    .toEqual([{ type: 'symbol', symbol: '004998.XSHE' }])
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

// A 股事件日历（#2699）：模拟的事件按锚定日那两周排（market sim/cn-events.ts）。2026-12-08（周二）20:00：本周 12-07..12-11，下周 12-14..12-18，
// 本周六（12-12）的解禁与业绩预约顺延到下周一，下周三一天 30 条解禁。断言用户看得见的：读数、周视图的格与计数、点格看当天明细、
// 自选的票置顶带★、切列表、点类别药丸只剩那一类、顺延写明、点一行同组的龙虎榜席位换成这只票。
test('ashare-tools-events', async ({ page }) => {
  await open(page, 'cn-events', {
    width: 900,
    height: 720,
    time: Date.parse('2026-12-08T20:00:00+08:00'),
    group: 'A',
    peer: { settings: { tool: 'cn-dragon-tiger-seats' } },
    watchlists: [{ id: 'w-ev', name: '事件', items: [{ type: 'symbol', ref: '309790.XSHE' }], sort: null }],
    settings: { tool: 'cn-events', list: 'w-ev' },
  })
  const board = page.locator('#pane')
  const stat = (label: RegExp) =>
    board.locator('.kc-an-readout').filter({ hasText: label }).locator('[data-slot="metric-value"]')
  await expect(stat(/明日 12-09 事件/)).toHaveText(/^\d+ 件$/)
  await expect(stat(/本周解禁市值/)).toHaveText(/^\d+(\.\d+)?(亿|万)$/)
  await expect(stat(/本周新股申购/)).toHaveText('1 只')
  // 周视图：两周各五格；今天那格默认选中，下面是当天明细，自选的票排第一、带★；科创板那只同一天两件事（解禁、业绩预约）。
  const cells = board.locator('.kc-ev-cell')
  await expect(cells).toHaveCount(10)
  const today = board.getByRole('button', { name: /^2026-12-08 周二，\d+ 件$/ })
  await expect(today).toHaveAttribute('aria-pressed', 'true')
  await expect(today.locator('.kc-ev-cell-line.is-unlock .kc-ev-num')).toHaveText('2')
  const detail = board.locator('.kc-ev-list .kc-ev-row')
  // 自选的创业板那只解禁市值小，本来排在科创板那只后面，置顶后排第一。
  await expect(detail.first()).toContainText('★')
  await expect(detail.first()).toContainText('模拟创业板')
  await expect(detail.filter({ hasText: '模拟科创板' })).toHaveCount(2)
  // 点下周三：30 条解禁。
  await board.getByRole('button', { name: /^2026-12-16 周三，30 件$/ }).click()
  await expect(detail).toHaveCount(30)
  // 切列表、只看解禁：每一行都是解禁；本周六的解禁写「顺延自 12-12 周六」，排在下周一那组。
  await board
    .getByRole('radio', { name: '列表' })
    .or(board.getByRole('button', { name: '列表', exact: true }))
    .click()
  await board.getByRole('button', { name: /^解禁/ }).first().click()
  const rows = board.locator('.kc-ev-row')
  await expect(rows.first()).toBeVisible()
  await expect(board.locator('.kc-ev-row:not(.is-unlock)')).toHaveCount(0)
  const monday = board.locator('.kc-ev-day').filter({ hasText: '12-14 周一' })
  await expect(monday.locator('.kc-ev-shifted')).toHaveText('顺延自 12-12 周六')
  // 点一行：同一联动组里的龙虎榜席位换成这只票。
  await expect(page.locator('#pane2 .kc-an-badge')).toHaveCount(0)
  await monday.locator('.kc-ev-row').filter({ hasText: '模拟沪主板' }).click()
  await expect(page.locator('#pane2 .kc-an-badge').first()).toBeVisible()
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

// 大盘指标与趋势强度（#2654，TSP D04 / D05 / D07）：数取模拟的 cn.marketStats / cn.marketTrend（packages/market/src/sim/cn-market-stats.ts，
// 2026-09-30 有 4,980 只有成交，09-29 什么都没存）。断言的是用户看得见的：两根比例条的家数加起来是有成交的只数、涨的那段是涨色（语义 token）、
// 读数是带号的百分数、没存档那天原因只写一次；趋势强度的逐日表一天一行、缺日那行写原因、换区间行数跟着换。
test('ashare-tools-market-stats-trend', async ({ page }) => {
  await open(page, 'cn-market-stats', { width: 1200, height: 420 })
  await expect(page.locator('.kc-an-headline')).toHaveText('2026-09-30 · 全市场快照 · 有成交 4,980')
  const legends = page.locator('.kc-an-segbar-legend')
  await expect(legends).toHaveCount(2)
  for (const legend of await legends.all()) {
    const counts = (await legend.locator('li').allInnerTexts()).map((text) =>
      Number(/ ([\d,]+) · /.exec(text)![1]!.replaceAll(',', '')),
    )
    expect(counts.reduce((sum, value) => sum + value, 0)).toBe(4980)
  }
  // 涨的那段读语义 token（跟着涨跌颜色的约定走），跌的那段是另一种颜色。token 在格子里读：A 股格子自己定红涨绿跌（#3466），外面是另一套。
  const color = (tone: string) =>
    page
      .locator(`.kc-an-segbar-track .k-gauge-seg[data-tone="${tone}"]`)
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor)
  const upToken = await legends.first().evaluate((legend) => {
    const probe = document.createElement('i')
    probe.style.color = 'var(--pnl-up)'
    legend.append(probe)
    const value = getComputedStyle(probe).color
    probe.remove()
    return value
  })
  expect(await color('up')).toBe(upToken)
  expect(await color('down')).not.toBe(upToken)
  await expect(page.locator('.kc-an-readout').filter({ hasText: '中位涨跌幅' })).toContainText(/[+−]\d+\.\d\d%/)
  await expect(page.locator('.kc-an-readout').filter({ hasText: '高换手' })).toContainText(/\d{1,3}(,\d{3})*/)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)

  // 没存档的那天：各格「—」，原因整格只写一次（不是每根条、每格读数各写一遍）。
  await open(page, 'cn-market-stats', {
    width: 1200,
    height: 420,
    settings: { tool: 'cn-market-stats', tradeDate: '2026-09-29' },
  })
  await expect(page.getByText(/2026-09-29 没有存档/)).toHaveCount(1)

  await open(page, 'cn-market-trend', { width: 1200, height: 1000 })
  const rows = dataRows(page)
  await expect(rows).toHaveCount(60)
  const gap = rows.filter({ has: page.locator('[data-col]:first-child', { hasText: '2026-09-29' }) })
  await expect(gap.locator('[data-col]').nth(1)).toHaveText('—')
  await expect(gap.locator('[data-col]').last()).toHaveText('没有日线存档')
  await expect(page.locator('.kc-an-readout').filter({ hasText: '站上 MA5' })).toContainText(/^\D*\d{1,3}\.\d%/)
  await expect(page.locator('.kc-an-plot canvas')).toHaveCount(2)
  await choose(page, '区间', '近 20 个交易日')
  await expect(rows).toHaveCount(20)
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

test('ashare-tools-abnormal-edge', async ({ page }) => {
  await open(page, 'cn-abnormal-edge', { width: 1400 })
  // 冷启动时面板代码现加载、服务首次现算，用时不定：等表里出行或面板报错，不按固定时长判（总时长仍受用例超时限制）。
  await dataRows(page).first().or(page.locator('.kc-an-errors li').first()).first().waitFor()
  await expect(dataRows(page).first()).toBeVisible()
  const rows = simAbnormalRows('2026-09-30')
  // 表里的第一行就是接近度最高的那只；明日触发、基准指数两列都有。
  await expect(dataRows(page).first().locator('.kc-an-symbol-name')).toHaveText(String(rows[0].name))
  for (const header of ['下一收盘触发', '触发交易日', '判不了的原因', '基准指数'])
    await expect(page.locator('.kc-an-grid').getByText(header, { exact: true }).first()).toBeAttached()
  await expect(page.locator('.kc-an-errors')).toHaveCount(0)
})

async function openLinkedInsight(page: Page, peerGroup: string) {
  const query = (dataset: string) => ({ '@call': 'query', args: { dataset } })
  const definition = {
    title: '指数分时',
    components: [
      { id: 'root', component: 'Column', children: ['indices', 'detail'] },
      {
        id: 'indices',
        component: 'Table',
        rows: query('cn.indices'),
        columns: [
          { key: 'symbol', label: '品种' },
          { key: 'last', label: '最新价' },
        ],
      },
      { id: 'detail', component: 'AiInsightCard', label: '指数分时', rows: query('cn.intraday') },
    ],
  }
  await open(page, '', {
    symbol: '000001.XSHG',
    width: 825,
    height: 920,
    settings: { definition: JSON.stringify(definition) },
    group: 'A',
    peer: { kind: 'chart', symbol: '000001.XSHG', settings: {}, group: peerGroup },
  })
  const panel = page.locator('#pane')
  const rows = dataRows(panel)
  await expect(rows).toHaveCount(9)
  const card = panel.locator('[data-slot="ai-insight-card"]')
  const quote = card.locator('.k-insight-value b')
  const figure = async () => Number((await quote.innerText()).replaceAll(',', ''))
  await expect.poll(figure).toBeGreaterThan(3000)
  await expect.poll(figure).toBeLessThan(5000)
  return { panel, rows, card, figure }
}
test('分析表、洞察与图表自动联动，定义只给数据集和标题', async ({ page }) => {
  const { panel, rows, card, figure } = await openLinkedInsight(page, 'A')
  const path = card.locator('path[data-series=value]')
  const before = await path.getAttribute('d')
  await rows.filter({ hasText: '399001' }).click()
  await expect(panel.locator('.k-grid-row.is-opened')).toContainText('399001')
  await expect.poll(figure).toBeGreaterThan(9000)
  await expect(path).not.toHaveAttribute('d', before!)
  await expect(page.locator('#pane2').getByRole('group', { name: /399001 图表/ })).toBeVisible()
  await expect(rows).toHaveCount(9)
  await rows.filter({ hasText: '000001' }).click()
  await expect.poll(figure).toBeLessThan(5000)
  await expect(path).toHaveAttribute('d', before!)
  await expect(card.locator('li button')).toHaveCount(3)
  await card.locator('li button').first().click()
  await expect(page.locator('#pane2').getByRole('group', { name: /000001 图表/ })).toBeVisible()
  const focuses = await page.evaluate(() => window.panelHarness.actions.filter((a) => a.type === 'showRange'))
  expect(focuses).toHaveLength(1)
  expect(focuses[0]).toMatchObject({ symbol: '000001.XSHG', from: expect.any(Number), to: focuses[0].from })
})

test('分析表、洞察在本面板更新，保留别组当前品种', async ({ page }) => {
  const { rows, figure } = await openLinkedInsight(page, 'B')
  await rows.filter({ hasText: '399001' }).click()
  await expect.poll(figure).toBeGreaterThan(9000)
  await expect(page.locator('#pane2').getByRole('group', { name: /000001 图表/ })).toBeVisible()
})
