// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { EXAMPLE_SCRIPTS } from '../src/analysis/script/examples'
import { FIXED_TIME, backtestSpan, openPanel } from './support'

// A 股脚本扫描与策略报告（#2170）。行情是测试车道里的模拟 A 股（5 只加 1 只北交所；ST 模拟主板 004997 涨跌幅 5%，
// 2026-02-24、02-25 连续两天收在涨停价，下一个交易日开盘就是涨停价；深主板 004998 在 2025-10-09 一字涨停）。
//
// 扫描：载入示例脚本「打板 · 涨停次日」，扫全市场的 2025-10-09，条件「Limit up 高于 0」命中 004998；去掉条件后表头排序改变次序，
// 勾选两行批量加到自选（自选多两行）。
// 回测：同一份脚本（涨跌幅参数 5%，ST 的幅度）在 004997 的日线上，02-24 收涨停、02-25 开盘买入被涨停价挡住（A 股约束开着不成交，
// 关掉就成交）；T+1 在日线上不会触发（信号在收盘、下一根开盘成交），T+1 的对照在分钟线上，由 strategy-sim 的单测覆盖；夏普与沪深 300 对照读数有值或写明原因。

const LIMIT_UP = EXAMPLE_SCRIPTS.find((example) => example.id === 'limit-up')!.script
const ST = '004997.XSHE'

test('research-ashare-scan', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1100, height: 760 })
  const lists = [
    { id: 'w-a', name: '来源', items: [], sort: null },
    { id: 'w-b', name: '结果', items: [], sort: null },
  ]
  await openPanel(page, {
    kind: 'scriptScreener',
    symbol: null,
    width: 1060,
    height: 700,
    watchlists: lists,
    settings: { list: 'w-a', script: 'example:limit-up', scope: 'all', asset: 'stock', asOf: '2025-10-09' },
  })
  // 条件：Limit up 高于 0（这一天脚本在这一根上有输出）。
  await page.getByRole('group', { name: '条件', exact: true }).getByRole('button', { name: 'Limit up' }).click()
  await page.getByRole('button', { name: '扫描', exact: true }).click()
  const table = page.getByRole('grid', { name: '扫描结果' })
  await expect(page.getByRole('status').filter({ hasText: '交易日 2025-10-09' })).toBeVisible({ timeout: 60_000 })
  const hits = table.getByRole('rowheader')
  await expect.poll(() => hits.count(), { message: '全市场扫描至少一个命中' }).toBeGreaterThanOrEqual(1)
  await expect(hits.filter({ hasText: '004998.XSHE' })).toHaveCount(1)

  // 去掉条件：全部品种都在表里；点「涨跌幅」表头排序，次序变了。
  await page.getByRole('button', { name: '删掉 Limit up 的条件' }).click()
  await expect(hits).toHaveCount(6)
  const order = () => hits.allTextContents()
  const before = await order()
  const header = table.getByRole('columnheader', { name: /涨跌幅/ })
  await header.getByRole('button').click()
  await expect.poll(order).not.toEqual(before)
  const ascending = await order()
  await header.getByRole('button').click()
  await expect.poll(order).not.toEqual(ascending)
  expect(await order()).toEqual([...ascending].reverse())

  // 勾选两行，加到「结果」自选：自选多两行。
  const picked = (await order()).slice(0, 2)
  for (const symbol of picked) await page.getByRole('checkbox', { name: `勾选 ${symbol}` }).click()
  await expect(page.getByRole('button', { name: '加入自选（2）' })).toBeEnabled()
  await page.getByRole('combobox', { name: '加到自选' }).click()
  await page.getByRole('option', { name: '结果' }).click()
  await page.getByRole('button', { name: '加入自选（2）' }).click()
  await expect(page.getByText('2 个品种送进了「结果」')).toBeVisible()
  const added = await page.evaluate(() => window.panelHarness.watchlists())
  expect(
    added
      .find((list) => list.id === 'w-b')!
      .items.flatMap((item) => (item.type === 'symbol' ? [item.ref] : []))
      .sort(),
  ).toEqual([...picked].sort())
})

// 基础过滤（#2846，TSP S08）：同一天（2025-10-09）全市场扫描，结果表的连板数、量比、RSI14 有数，换手率看历史日是「—」并写原因；
// 数值范围按新列过滤，命中数跟着变，「清空范围」回到全部。模拟 A 股那天的读数：004998 一字涨停（连板 1），
// 量比 ≥ 1.5 的只有 689990（1.85）与 920999（2.74），其中 RSI14 ≤ 35 的只有 689990（34.68）。
test('research-ashare-basic-filters', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1400, height: 800 })
  await openPanel(page, {
    kind: 'scriptScreener',
    symbol: null,
    width: 1360,
    height: 760,
    watchlists: [{ id: 'w-a', name: '来源', items: [], sort: null }],
    settings: { list: 'w-a', script: 'example:limit-up', scope: 'all', asset: 'stock', asOf: '2025-10-09' },
  })
  await page.getByRole('button', { name: '扫描', exact: true }).click()
  const table = page.getByRole('grid', { name: '扫描结果' })
  const hits = table.getByRole('rowheader')
  await expect(hits).toHaveCount(6, { timeout: 60_000 })
  const headers = await table.getByRole('columnheader').allTextContents()
  const column = (name: string) => headers.findIndex((text) => text.includes(name))
  const cell = (symbol: string, name: string) =>
    table
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: symbol }) })
      .locator('[role=gridcell],[role=rowheader]')
      .nth(column(name))
  await expect(cell('004998.XSHE', '连板数')).toHaveText('1')
  await expect(cell('689990.XSHG', '量比')).toHaveText('1.85')
  await expect(cell('689990.XSHG', 'RSI14')).toHaveText('34.68')
  await expect(cell('004998.XSHE', '5日涨幅')).toHaveText('+2.74%')
  // 换手率只对全市场快照那一天：看历史交易日是「—」，悬停写原因。
  await expect(cell('004998.XSHE', '换手率')).toHaveText('—')
  await expect(cell('004998.XSHE', '换手率')).toHaveAttribute('title', /换手率只对那一天/)

  const count = page.getByRole('status', { name: '范围过滤后的命中数' })
  await page.getByRole('textbox', { name: '连板数 最小' }).fill('1')
  await expect(hits).toHaveCount(1)
  await expect(hits).toHaveText(['004998.XSHE'])
  await expect(count).toHaveText('1 项范围，留下 1 / 6')
  await page.getByRole('textbox', { name: '连板数 最小' }).fill('')
  await page.getByRole('textbox', { name: '量比 最小' }).fill('1.5')
  await expect(hits).toHaveCount(2)
  await page.getByRole('textbox', { name: 'RSI14 最大' }).fill('35')
  await expect(hits).toHaveText(['689990.XSHG'])
  await expect(count).toHaveText('2 项范围，留下 1 / 6')
  await page.getByRole('button', { name: '清空范围' }).click()
  await expect(hits).toHaveCount(6)
  await expect(page.getByRole('textbox', { name: '量比 最小' })).toHaveValue('')
})

/** 读数窗里「名字 数 小字」整个对上：返回数那一段文字。 */
const metric = (page: Page, id: string) => page.locator(`#pane2 [data-metric="${id}"]`)

test('research-ashare-backtest', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1000, height: 1200 })
  await openPanel(page, {
    kind: 'chart',
    symbol: ST,
    width: 960,
    height: 540,
    settings: { timeframe: 'D', ...backtestSpan(ST, 'D', Date.UTC(2026, 0, 1), FIXED_TIME) },
    layers: [{ id: 'l1', ref: 'script', hidden: false, script: LIMIT_UP, params: { limit: 5 } }],
    peer: { kind: 'backtest', symbol: null },
  })
  const report = page.locator('#pane2')
  const pages = report.getByRole('group', { name: '报告页' })
  const openPage = (name: string | RegExp) =>
    pages.getByRole('button', { name, exact: true }).click({ timeout: 60_000 })
  // 「交易」页的已平仓与未平仓两张表：方向、进场时间（日线只比日期）。
  const entryRows = async () => {
    await openPage(/^交易/)
    await expect(report.getByRole('table', { name: /^已平仓 · / })).toBeVisible()
    const rows: { side: string; entry: string }[] = []
    for (const name of [/^已平仓 · /, /^未平仓 · /]) {
      const table = report.getByRole('table', { name })
      if (!(await table.count())) continue
      const headers = await table.getByRole('columnheader').allTextContents()
      const column = (title: string) => headers.findIndex((text) => text.startsWith(title))
      const [side, entry] = [column('方向'), column('进场')]
      for (const row of (await table.getByRole('row').all()).slice(1)) {
        const cells = await row.getByRole('cell').allTextContents()
        rows.push({ side: cells[side]!, entry: cells[entry]!.slice(0, 10) })
      }
    }
    return rows
  }
  const enteredOn = (rows: Awaited<ReturnType<typeof entryRows>>, day: string) =>
    rows.some(({ side, entry }) => side === '多' && entry === day)
  const fillsOn = await entryRows()
  expect(enteredOn(fillsOn, '2026-02-26'), '02-26 的买入是成交的').toBe(true)
  expect(enteredOn(fillsOn, '2026-02-25'), '02-25 开盘涨停价：买入不成交').toBe(false)
  expect(enteredOn(fillsOn, '2026-06-30'), '06-30 开盘涨停价：买入不成交').toBe(false)

  // 进场信号名在「表现 › 已平仓明细 › 平仓明细」里点开那一笔看；样本太少的提醒也在这一段。
  await openPage('表现')
  await report.getByText('已平仓明细', { exact: true }).click()
  await expect(report.locator('[data-sample="low"]')).toContainText('只供参考')
  await expect(metric(page, 'tradeCount')).toBeVisible()
  await report.getByRole('tab', { name: '平仓明细' }).click()
  const filled = report.getByRole('treegrid', { name: '平仓明细' }).getByRole('row').filter({ hasText: '2026-02-26 ' })
  await expect(filled).toContainText('多')
  await filled.click()
  await expect(report.getByText('Limit-up', { exact: true }).first()).toBeVisible()

  // 「运行详情」里的成交约束：规则（ST 的幅度随日期变：2026-07-06 起由 5% 改 10%）、挡了几次。
  await openPage('概览')
  await report.getByRole('button', { name: '运行详情' }).click()
  const rules = report.getByRole('table', { name: '成交约束' })
  // 挡了几次在「约束挡下的」那张表（#3039 把成交约束页分成出场原因、约束挡下的、规则与口径三块）。
  await expect(
    report.getByRole('table', { name: '约束挡下的' }).getByRole('row', { name: /涨停开盘买不到/ }),
  ).not.toContainText(/ 0 次$/)
  await expect(rules.getByRole('row', { name: /涨跌幅/ })).toContainText('±5%')
  await expect(rules.getByRole('row', { name: /涨跌幅/ })).toContainText('±10%')
  await expect(rules.getByRole('row', { name: /交收/ })).toContainText('T+1')

  // 概览页下面的指标表：夏普、买入持有有数；沪深 300 在测试车道里没有这个指数，写明原因、不编数。
  const performance = report.getByRole('table', { name: '绩效' })
  const sharpe = performance.getByRole('row', { name: /^夏普/ })
  await expect(sharpe.getByRole('cell').nth(1)).toHaveText(/^-?\d+\.\d{2}$/)
  await expect(sharpe.getByRole('cell').nth(2)).toHaveText(/^-?\d+\.\d{2}$/)
  await expect(sharpe.getByRole('cell').nth(3)).toHaveText('—')
  await expect(report.locator('[data-benchmark="error"]')).toContainText('沪深 300 对照没有出来')
  await expect(metric(page, 'sharpe')).toHaveText(/\d\.\d{2}/)
  // 对照线默认收着，点图例才画。
  await report.getByRole('button', { name: '买入持有', exact: true }).click()
  await expect(report.locator('path[data-reference="buyHold"]')).toHaveAttribute('d', /^M[\d.]+ [\d.]+ L/)
  await expect(report.getByRole('group', { name: '概览读数' })).toContainText('年化收益')
  // 样本太少（这份回测只有两笔交易）：夏普、索提诺格子写出几笔交易、持仓几天。
  await expect(metric(page, 'sharpe')).toContainText(/\d+ 笔交易 · 持仓 \d+ 天/)
  await expect(metric(page, 'sortino')).toContainText(/\d+ 笔交易 · 持仓 \d+ 天/)

  // 对照：关掉「A 股约束」，同一份脚本在涨停开盘也买进了（上面的「不成交」断言靠这个约束）。
  await report.getByRole('button', { name: '回测参数' }).click()
  await report.getByRole('switch', { name: 'A 股约束' }).click()
  await expect.poll(async () => enteredOn(await entryRows(), '2026-02-25'), { timeout: 30_000 }).toBe(true)
  await expect(report.locator('[data-constraints="off"]')).toContainText('关了「A 股约束」')
})
