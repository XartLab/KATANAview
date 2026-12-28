// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { EXAMPLE_SCRIPTS } from '../src/analysis/script/examples'
import { backtestSpan, FIXED_TIME, openPanel, setTime } from './support'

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

// 评分、只看前 N 只、今日失效行（#3068，TSP S07）。测试车道的模拟 A 股按时刻走：FIXED_TIME 是北京时间 2026-10-08 11:00，
// 那时涨跌幅 ≥ 0 的只有 309790（+1.42%）与 920999（+5.08%）；拨到 13:00（同一个交易日），309790 跌到 −0.14%、掉出范围，
// 成了失效行（灰字、在表尾、写「13:00 那次起不再命中」、留着 11:00 那次的读数）；拨到第二天，换了交易日，失效行清空。
test('research-ashare-score-expired', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1400, height: 800 })
  await openPanel(page, {
    kind: 'scriptScreener',
    symbol: null,
    width: 1360,
    height: 760,
    watchlists: [{ id: 'w-a', name: '来源', items: [], sort: null }],
    group: 'A',
    settings: { list: 'w-a', script: 'example:ma-cross', scope: 'all', asset: 'stock' },
    // 同组的图（画在 #pane2）：结果表换行后它跟着换品种。
    peer: { kind: 'chart', symbol: null, settings: {} },
  })
  const scan = () => page.getByRole('button', { name: '扫描', exact: true }).click()
  const table = page.getByRole('grid', { name: '扫描结果' }).or(page.getByRole('treegrid', { name: '扫描结果' }))
  const symbols = table.getByRole('rowheader')
  const order = page.getByRole('status', { name: '结果的次序' })
  await scan()
  await expect(symbols).toHaveCount(6, { timeout: 60_000 })
  // 均线交叉没有叫 score / 评分的输出：按代码排，写明没有评分列，「只看前」灰着。
  await expect(order).toHaveText('没有评分列，按代码排，6 只命中')
  await expect(symbols).toHaveText([...(await symbols.allTextContents())].sort())
  await expect(page.getByRole('spinbutton', { name: '只看前几只' })).toBeDisabled()

  // 选「Fast」当评分列：按 Fast 降序，表头第二行写「评分」，统计行写口径。
  await page.getByRole('combobox', { name: '评分列' }).click()
  await page.getByRole('option', { name: 'Fast', exact: true }).click()
  await expect(order).toHaveText('按 Fast 评分，6 只命中')
  const fast = () =>
    table.locator('[data-output="0"]').evaluateAll((cells) => cells.map((cell) => Number(cell.textContent)))
  const scores = await fast()
  expect(scores).toEqual([...scores].sort((a, b) => b - a))
  await expect(table.getByRole('columnheader', { name: /Fast/ })).toContainText('评分')
  // 评分不是涨跌：评分列一律用脚本输出自己的颜色（Fast 是 #00b8d4），两个主题、两种涨跌配色都一样，不按正负染红绿。
  for (const appearance of [
    { theme: 'console', updown: 'intl' },
    { theme: 'console', updown: 'cn' },
    { theme: 'graphite', updown: 'intl' },
  ] as const) {
    await page.evaluate((patch) => window.panelHarness.setAppearance(patch), appearance)
    for (const cell of await table.locator('[data-output="0"]').all())
      await expect(cell).toHaveCSS('color', 'rgb(0, 184, 212)')
  }
  // 评分列整列两位小数（按小数点对齐）。
  for (const text of await table.locator('[data-output="0"]').allTextContents()) expect(text).toMatch(/^-?\d+\.\d{2}$/)

  // 只看前 2 只：留评分最高的两只，写明截了。
  const top = page.getByRole('spinbutton', { name: '只看前几只' })
  await top.fill('2')
  await top.press('Enter')
  await expect(symbols).toHaveCount(2)
  await expect(order).toHaveText('按 Fast 评分显示前 2 只，共 6 只命中')
  expect(await fast()).toEqual(scores.slice(0, 2))
  await top.fill('0')
  await top.press('Enter')
  await expect(symbols).toHaveCount(6)

  // 键盘 ↑↓ 换行联动换品种（点行已经联动）：同组的图跟着换（图的读屏名写着当前品种）。
  const chart = page.locator('#pane2')
  const charted = (symbol: string) => chart.getByRole('group', { name: `${symbol.split('.')[0]} 图表` })
  const listed = await symbols.allTextContents()
  await symbols.nth(0).click()
  await expect(charted(listed[0])).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(charted(listed[1])).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(charted(listed[2])).toBeVisible()
  await page.keyboard.press('ArrowUp')
  await expect(charted(listed[1])).toBeVisible()

  // 设涨跌幅 ≥ 0 再在 11:00 扫一次：口径变了，命中从头记（收紧条件后掉出去的四只不算失效），留两只。
  await page.getByRole('textbox', { name: '涨跌幅 最小' }).fill('0')
  await expect(symbols).toHaveText(['309790.XSHE', '920999.BJSE'])
  await scan()
  await expect(order).toHaveText('按 Fast 评分，2 只命中', { timeout: 60_000 })
  // 拨到 13:00 再扫：309790 掉出范围，灰字接在表尾，写从哪一次起不再命中。
  await setTime(page, FIXED_TIME + 2 * 3_600_000)
  await scan()
  await expect(order).toHaveText('按 Fast 评分，1 只命中；今天另有 1 只不再命中，在表尾', { timeout: 60_000 })
  const expired = table.locator('[data-expired]')
  await expect(expired).toHaveCount(1)
  await expect(expired.getByRole('rowheader')).toHaveText('309790.XSHE')
  await expect(expired).toHaveAttribute('data-expired', '13:00')
  await expect(expired).toHaveAttribute('title', '13:00 那次扫描起不再命中；这一行是 11:00 最后一次命中时的读数')
  await expect(table.getByRole('row', { name: /13:00 那次起不再命中/ })).toBeVisible()
  // 失效行在表尾、读数是 11:00 那次的（涨跌幅 +1.42%）；字是次要文字档的灰（跟命中的行不一样，涨跌色也换成灰）。
  await expect(symbols.last()).toHaveText('309790.XSHE')
  await expect(expired).toContainText('+1.42%')
  // 把次要文字档的 token 解析成 rgb（挂一个临时元素读算出来的颜色），再拿来比。
  const secondary = await page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--k-content-secondary-foreground)'
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  })
  await expect(expired.getByRole('rowheader')).toHaveCSS('color', secondary)
  await expect(expired.getByRole('gridcell').filter({ hasText: '+1.42%' })).toHaveCSS('color', secondary)
  const live = table.getByRole('row').filter({ has: page.getByRole('rowheader', { name: '920999.BJSE' }) })
  await expect(live.getByRole('rowheader')).not.toHaveCSS('color', secondary)
  // 点表头排序：失效行仍留在表尾（只在自己那一节里排）。
  await table
    .getByRole('columnheader', { name: /涨跌幅/ })
    .getByRole('button')
    .click()
  await expect(table.getByRole('columnheader', { name: /涨跌幅/ })).toHaveAttribute('aria-sort', /ascending|descending/)
  await expect(symbols.last()).toHaveText('309790.XSHE')

  // 换到第二天：交易日变了，失效行清空。
  await setTime(page, FIXED_TIME + 24 * 3_600_000)
  await scan()
  await expect(order).not.toContainText('不再命中', { timeout: 60_000 })
  await expect(table.locator('[data-expired]')).toHaveCount(0)
})

// 首次扫描前就设了要全市场快照的范围（总市值）：扫完时快照还在取，命中要等快照到了再记（#3074 评审），
// 不然 11:00 那次的命中没进累计，13:00 掉出去的 309790 就不会出失效行。失效行的总市值是 11:00 那次记下的读数。
test('research-ashare-expired-snapshot-range', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1400, height: 800 })
  const ranges = [
    { column: 'marketCap', min: 0, max: null },
    { column: 'change', min: 0, max: null },
  ]
  await openPanel(page, {
    kind: 'scriptScreener',
    symbol: null,
    width: 1360,
    height: 760,
    watchlists: [{ id: 'w-a', name: '来源', items: [], sort: null }],
    settings: {
      list: 'w-a',
      script: 'example:ma-cross',
      scope: 'all',
      asset: 'stock',
      score: 'Fast',
      ranges: JSON.stringify(ranges),
    },
  })
  const scan = () => page.getByRole('button', { name: '扫描', exact: true }).click()
  const table = page.getByRole('grid', { name: '扫描结果' }).or(page.getByRole('treegrid', { name: '扫描结果' }))
  const order = page.getByRole('status', { name: '结果的次序' })
  await scan()
  await expect(order).toHaveText('按 Fast 评分，2 只命中', { timeout: 60_000 })
  const capOf = (symbol: string) =>
    table
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: symbol }) })
      .locator('[data-col="marketCap"]')
  await expect(capOf('309790.XSHE')).toHaveText(/亿$/)
  const cap = await capOf('309790.XSHE').textContent()
  await setTime(page, FIXED_TIME + 2 * 3_600_000)
  await scan()
  await expect(order).toHaveText('按 Fast 评分，1 只命中；今天另有 1 只不再命中，在表尾', { timeout: 60_000 })
  const expired = table.locator('[data-expired]')
  await expect(expired.getByRole('rowheader')).toHaveText('309790.XSHE')
  await expect(expired).toHaveAttribute('data-expired', '13:00')
  await expect(capOf('309790.XSHE')).toHaveText(cap!)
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
