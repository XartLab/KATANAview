// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { createSimFeed } from '@katanaview/market/sim'
import { formatSignedMoney, tripExcursion, type Trip } from '@katanaview/ledger'
import { FIXED_TIME, openPanel } from './support'
import { a11yProblems } from './a11y'
import { fillDateTime } from './date-time-input'
import { near, scan, steady } from './chart-pixels'

// 交易日志（#238）：往测试台的内存台账里补三笔已平仓的交易，看统计页、日历、日志页、剧本页、成交页对得上。
// 时间固定在 2026-10-08 03:00 UTC，测试台时区 UTC；三笔（都是 BTCUSDT.BINANCE，计价币 USDT，手续费只记在平仓那笔）：
//   10-05（周一）多：100 买 1 → 110 卖 1，毛 +10，手续费 0.5，净 +9.5
//   10-06（周二）多：50 买 2 → 45 卖 2，毛 −10，净 −10
//   10-07（周三）空：200 卖 1 → 190 买 1，毛 +10，手续费 1，净 +9
// 合计净 8.5；盈 2 亏 1，胜率 66.7%；盈亏比 (9.5 + 9) ÷ 10 = 1.85；累计 9.5 → −0.5 → 8.5，最大回撤 10。

const BTC = 'BTCUSDT.BINANCE'
const at = (day: number, hour: number) => Date.UTC(2026, 9, day, hour)

async function seed(page: Page) {
  await page.waitForFunction(() => window.panelHarness.ledger.store.state.status === 'ready')
  await page.evaluate(
    async ({ btc, t }) => {
      const act = window.panelHarness.ledgerAction
      const account = await act({ type: 'account.create', name: '手工', currency: 'USDT' })
      await act({
        type: 'instrument.upsert',
        spec: {
          ref: btc,
          kind: 'linear',
          base: 'BTC',
          quote: 'USDT',
          tickSize: '0.01',
          contractSize: '1',
          qtyStep: '0.001',
        },
      })
      const fee = (amount: string) => [{ kind: 'commission' as const, amount, currency: 'USDT' }]
      const trade = (
        side: 'buy' | 'sell',
        qty: string,
        price: string,
        time: number,
        fees = [] as ReturnType<typeof fee>,
      ) => ({
        instrument: btc,
        side,
        qty,
        price,
        time,
        fees,
      })
      await act({
        type: 'trade.add',
        account: (account as { id: string }).id,
        trades: [
          trade('buy', '1', '100', t[0]),
          trade('sell', '1', '110', t[1], fee('0.5')),
          trade('buy', '2', '50', t[2]),
          trade('sell', '2', '45', t[3]),
          trade('sell', '1', '200', t[4]),
          trade('buy', '1', '190', t[5], fee('1')),
        ],
      })
    },
    { btc: BTC, t: [at(5, 10), at(5, 11), at(6, 9), at(6, 15), at(7, 9), at(7, 12)] },
  )
}

/**
 * 把鼠标从左到右扫过一张类目柱图，每一步读出十字线画出的字：[横轴上的类目名, 价格轴上的值]。
 * （画布上的字截 fillText 得到：用户看到的就是画出来的。）
 */
async function hoverReadouts(page: Page, name: string): Promise<[string, string][]> {
  const chart = page.getByRole('img', { name })
  await chart.scrollIntoViewIfNeeded()
  const box = (await chart.boundingBox())!
  await page.evaluate(() => {
    const drawn: { text: string; y: number; canvas: number }[] = []
    Object.assign(window, { drawnText: drawn })
    const original = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text: string, x: number, y: number, ...rest: [number?]) {
      const scale = this.canvas.width / this.canvas.getBoundingClientRect().width
      drawn.push({ text: String(text), y: y / scale, canvas: this.canvas.getBoundingClientRect().top })
      return original.call(this, text, x, y, ...rest)
    }
  })
  const out: [string, string][] = []
  const STEPS = 80
  for (let step = 0; step < STEPS; step++) {
    await page.mouse.move(box.x + 4 + ((box.width - 70) * step) / STEPS, box.y + box.height / 2)
    const texts = await page.evaluate(async () => {
      const drawn = (window as unknown as { drawnText: { text: string; y: number }[] }).drawnText
      drawn.length = 0
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return drawn.map((item) => ({ text: item.text, y: item.y }))
    })
    // 横轴那一行在最下面，价格轴上十字线的值标签跟着指针的高度（吸到柱顶）。
    const bottom = Math.max(...texts.map((item) => item.y), 0)
    const label = texts.filter((item) => item.y === bottom).map((item) => item.text)
    const rest = texts.filter((item) => item.y !== bottom).map((item) => item.text)
    for (const category of label) for (const value of rest) out.push([category, value])
  }
  await page.evaluate(() => Reflect.deleteProperty(window, 'drawnText'))
  return out
}

const cards = (page: Page) => page.locator('.kc-jr-card')
const cardText = (page: Page, title: string) =>
  page.locator('.kc-jr-card', { has: page.getByRole('heading', { name: title }) })

test('journal-empty', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, width: 900, height: 420 })
  await expect(page.getByRole('heading', { name: '还没有账户' })).toBeVisible()
  await expect(cards(page)).toHaveCount(0)
})

test('journal-stats', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, width: 1000, height: 1100 })
  await seed(page)
  await expect(cardText(page, '净盈亏')).toContainText('+8.5')
  await expect(cardText(page, '净盈亏')).toContainText('3 笔')
  await expect(cardText(page, '胜率')).toContainText('66.7%')
  await expect(cardText(page, '胜率')).toContainText('2 盈 / 1 亏')
  await expect(cardText(page, '盈亏比')).toContainText('1.85')
  await expect(cardText(page, '平均盈 / 亏')).toContainText('+9.25')
  await expect(cardText(page, '平均盈 / 亏')).toContainText('−10')
  await expect(cardText(page, '最大回撤')).toContainText('−10')
  // 日历默认落在最后一笔所在的月份（本地时区）：10 月，三天各有盈亏，周汇总加起来是 8.5
  await expect(page.locator('.kc-jr-month')).toHaveText('2026 年 10 月')
  const day = (n: number) => page.locator('.kc-jr-cal-day:not(.is-out)').filter({ hasText: new RegExp(`^${n}`) })
  await expect(day(5)).toContainText('+9.5')
  await expect(day(6)).toContainText('−10')
  await expect(day(7)).toContainText('+9')
  await expect(day(6)).toHaveClass(/has-down/)
  await expect(day(5)).toHaveClass(/has-up/)
  await expect(page.locator('.kc-jr-cal-week').filter({ hasText: '3 天' })).toContainText('+8.5')
  // 上一月是空的
  await page.getByRole('button', { name: '上一月' }).click()
  await expect(page.locator('.kc-jr-month')).toHaveText('2026 年 9 月')
  await expect(page.locator('.kc-jr-cal-day strong')).toHaveCount(0)
  await page.getByRole('button', { name: '本月' }).click()
  await expect(page.locator('.kc-jr-month')).toHaveText('2026 年 10 月')
  // 高级统计
  const adv = page.getByRole('region', { name: '高级统计' })
  await expect(adv).toContainText('最多连赢')
  await expect(adv).toContainText('1.5') // 手续费 0.5 + 1
})

// 下面三张类目柱图原来和卡片、日历挤在 journal-stats 一条里（鼠标 5 张图 × 80 步，单 worker 安静跑 15 秒），
// 按图拆成三条，每条各自开页、各自 seed，步数不变（#1401）。
// 按品种、按小时、按星期是图表包的类目柱图：悬停时横轴标签写类目名，价格轴标签写这根柱的值
test('journal-stats-by-symbol', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, width: 1000, height: 1100 })
  await seed(page)
  await expect(cardText(page, '净盈亏')).toContainText('+8.5')
  // 按品种：BTC 净 +8.5；成交额 100 + 110 + 100 + 90 + 200 + 190 = 790，占比 100%
  await expect(page.getByRole('img', { name: '按品种盈亏' })).toBeVisible()
  expect(await hoverReadouts(page, '按品种盈亏')).toContainEqual(['BTCUSDT', '8.50'])
  expect(await hoverReadouts(page, '按品种成交额占比')).toContainEqual(['BTCUSDT', '100.0%'])
})

test('journal-stats-by-weekday', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, width: 1000, height: 1100 })
  await seed(page)
  await expect(cardText(page, '净盈亏')).toContainText('+8.5')
  // 按星期：周一 +9.5、周二 −10、周三 +9（本地时区 UTC）
  const weekday = await hoverReadouts(page, '按星期')
  expect(weekday).toContainEqual(['周一', '9.50'])
  expect(weekday).toContainEqual(['周二', '-10.00'])
  expect(weekday).toContainEqual(['周三', '9.00'])
})

test('journal-stats-by-hour', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, width: 1000, height: 1100 })
  await seed(page)
  await expect(cardText(page, '净盈亏')).toContainText('+8.5')
  // 按小时：11 点 +9.5、12 点 +9、15 点 −10
  const hours = await hoverReadouts(page, '按小时')
  expect(hours).toContainEqual(['11', '9.50'])
  expect(hours).toContainEqual(['12', '9.00'])
  expect(hours).toContainEqual(['15', '-10.00'])
})

test('journal-filters', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, width: 1000, height: 700 })
  await seed(page)
  await expect(cardText(page, '净盈亏')).toContainText('+8.5')
  // 自定义区间 10-06..10-07：只剩 −10 与 +9 两笔，净 −1
  await page.evaluate(() => window.panelHarness.settings({ period: 'custom', from: '2026-10-06', to: '2026-10-07' }))
  await expect(cardText(page, '净盈亏')).toContainText('−1')
  await expect(cardText(page, '净盈亏')).toContainText('2 笔')
  // 区间之外没有平仓：空态说清是被筛掉的
  await page.evaluate(() => window.panelHarness.settings({ period: 'custom', from: '2026-01-01', to: '2026-01-02' }))
  await expect(page.getByText('被时段、账户、品种或剧本筛掉了')).toBeVisible()
  // 今天（10-08）没有平仓；7 天（10-02..10-08）三笔都在
  await page.evaluate(() => window.panelHarness.settings({ period: 'today', from: '', to: '' }))
  await expect(page.getByText('被时段、账户、品种或剧本筛掉了')).toBeVisible()
  await page.evaluate(() => window.panelHarness.settings({ period: '7d' }))
  await expect(cardText(page, '净盈亏')).toContainText('+8.5')
})

test('journal-table', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, settings: { page: 'journal' }, width: 1400, height: 360 })
  await seed(page)
  const rows = page.locator('.kc-dt-row')
  await expect(rows).toHaveCount(3)
  // 默认按开仓时间新的在前：空头（10-07）、多头亏（10-06）、多头盈（10-05）
  await expect(rows.nth(0)).toContainText('2026-10-07 09:00:00')
  await expect(rows.nth(0)).toContainText('+10') // 毛盈亏
  await expect(rows.nth(0)).toContainText('+9') // 净盈亏
  await expect(rows.nth(1)).toContainText('−10')
  await expect(rows.nth(2)).toContainText('+9.5')
  // 备注：回车存到台账（挂在平仓那笔成交上），刷新数据后还在
  const note = rows.nth(2).getByRole('textbox')
  await note.fill('追高了')
  await note.press('Enter')
  await expect(note).toHaveValue('追高了')
  const saved = await page.evaluate(
    () => window.panelHarness.ledger.journalRows().find((r) => r.note === '追高了')?.closeTime ?? null,
  )
  expect(saved).toBe(Date.UTC(2026, 9, 5, 11))
  // 点列头排序：第一下升序，亏的在最上，再点一下反过来，亏的在最下
  const head = page.getByRole('columnheader', { name: /^盈亏 / })
  await head.getByRole('button').click()
  await expect(head).toHaveAttribute('aria-sort', 'ascending')
  await expect(rows.nth(0)).toContainText('−10')
  await head.getByRole('button').click()
  await expect(head).toHaveAttribute('aria-sort', 'descending')
  await expect(rows.nth(2)).toContainText('−10')
})

test('journal-stats-by-mistake', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, width: 1000, height: 1300 })
  await seed(page)
  // 三笔：10-05 +9.5、10-06 −10、10-07 +9。10-05 带「追高」和「没设止损」，10-06 只带「追高」，10-07 没打类型
  await page.evaluate(async () => {
    const act = window.panelHarness.ledgerAction
    const accounts = window.panelHarness.ledger.queryAll({ kind: 'accounts' }) as { id: string }[]
    const chase = (await act({ type: 'tag.create', name: '追高' })) as { id: string }
    const noStop = (await act({ type: 'tag.create', name: '没设止损' })) as { id: string }
    const trips = (window.panelHarness.ledger.queryAll({ kind: 'trips' }) as { id: string; openTime: number }[]).sort(
      (a, b) => a.openTime - b.openTime,
    )
    const review = (index: number, tagIds: string[]) =>
      act({ type: 'review.set', id: trips[index].id, account: accounts[0].id, patch: { tagIds } })
    await review(0, [chase.id, noStop.id])
    await review(1, [chase.id])
  })
  const table = page.getByRole('region', { name: '按错误类型' })
  await expect(table).toContainText('一笔带多个类型时各计一次，合计会重复')
  const cells = async (name: string) =>
    (await table.getByRole('row').filter({ hasText: name }).getByRole('cell').allInnerTexts()).map((text) =>
      text.replace(/\s+/g, ' ').trim(),
    )
  // 一笔带两个类型：「追高」「没设止损」各计一次
  expect(await cells('追高')).toEqual(['追高', '2', '50.0%', '−0.5', '−0.25'])
  expect(await cells('没设止损')).toEqual(['没设止损', '1', '100.0%', '+9.5', '+9.5'])
  expect(await cells('没有错误类型')).toEqual(['没有错误类型', '1', '100.0%', '+9', '+9'])
  await expect(table.getByRole('columnheader', { name: '净盈亏（USDT）' })).toBeVisible()
  // 过滤行管这张表：只看 10-06..10-07 开仓的，「追高」只剩 10-06 那一笔
  await page.evaluate(() => window.panelHarness.settings({ period: 'custom', from: '2026-10-06', to: '2026-10-07' }))
  await expect.poll(() => cells('追高')).toEqual(['追高', '1', '0.0%', '−10', '−10'])
  expect(await cells('没设止损')).toEqual(['没设止损', '0', '—', '—', '—'])
  // 统计页别处（图表、日历）的无障碍违规是已有的；这张表自己不新增
  expect(
    (await a11yProblems(page, 'journal-stats-by-mistake')).filter((line) => /kc-jr-pb|错误类型/.test(line)),
  ).toEqual([])
})

test('journal-stats-per-trip：统计按一笔交易数，分批平的一笔只算一笔，还没平完的不算（#579）', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, width: 1000, height: 1100 })
  await seed(page)
  await expect(cardText(page, '净盈亏')).toContainText('3 笔')
  // 10-08 买 2 @100，分两次平：卖 1 @110（+10）、卖 1 @120（+20）——日志页是两行，但只是一笔交易；再开一笔买 1 @100 不平
  await page.evaluate(
    async ({ btc, times }) => {
      const act = window.panelHarness.ledgerAction
      const accounts = window.panelHarness.ledger.queryAll({ kind: 'accounts' }) as { id: string }[]
      const trade = (side: 'buy' | 'sell', qty: string, price: string, time: number) => ({
        instrument: btc,
        side,
        qty,
        price,
        time,
        fees: [],
      })
      await act({
        type: 'trade.add',
        account: accounts[0].id,
        trades: [
          trade('buy', '2', '100', times[0]),
          trade('sell', '1', '110', times[1]),
          trade('sell', '1', '120', times[2]),
          trade('buy', '1', '100', times[3]),
        ],
      })
    },
    {
      btc: BTC,
      times: [Date.UTC(2026, 9, 8, 0), Date.UTC(2026, 9, 8, 1), Date.UTC(2026, 9, 8, 2), Date.UTC(2026, 9, 8, 2, 30)],
    },
  )
  // 4 笔（以前按平仓配对是 5 笔），净盈亏 8.5 + 30；进行中的那笔不进胜率、笔数
  await expect(cardText(page, '净盈亏')).toContainText('+38.5')
  await expect(cardText(page, '净盈亏')).toContainText('4 笔')
  await expect(cardText(page, '胜率')).toContainText('75.0%')
  await expect(cardText(page, '胜率')).toContainText('3 盈 / 1 亏')
  // 日志页仍是一次平仓一行：原来 3 行 + 分批平的 2 行
  await page.evaluate(() => window.panelHarness.settings({ page: 'journal' }))
  await expect(page.locator('.kc-dt-row')).toHaveCount(5)
})

test('journal-trips', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, settings: { page: 'trips' }, width: 1500, height: 360 })
  // 空台账：没有账户，停在「还没有账户」；补录之后才有表
  await seed(page)
  // 再补一笔还没平的多头（10-08 01:00 UTC 买 1 @ 300），给第一笔写复盘：剧本「突破」、错误类型「追高」
  await page.evaluate(
    async ({ btc, time }) => {
      const act = window.panelHarness.ledgerAction
      const accounts = (await window.panelHarness.ledgerQuery({ kind: 'accounts' })) as { id: string }[]
      await act({
        type: 'trade.add',
        account: accounts[0].id,
        trades: [{ instrument: btc, side: 'buy', qty: '1', price: '300', time, fees: [] }],
      })
      const playbook = await act({ type: 'playbook.create', name: '突破' })
      const tag = await act({ type: 'tag.create', name: '追高' })
      const first = (window.panelHarness.ledger.queryAll({ kind: 'trips' }) as { id: string }[])[0]
      await act({
        type: 'review.set',
        id: first.id,
        account: accounts[0].id,
        patch: { playbookId: (playbook as { id: string }).id, tagIds: [(tag as { id: string }).id] },
      })
    },
    { btc: BTC, time: at(8, 1) },
  )
  const rows = page.locator('.kc-dt-row')
  await expect(rows).toHaveCount(4)
  // 默认按进场时间新的在前：进行中的、空头（10-07）、多头亏（10-06）、多头盈（10-05，有复盘）
  const open = rows.nth(0)
  await expect(open).toContainText('2026-10-08 01:00:00')
  await expect(open).toContainText('进行中')
  await expect(open).toContainText('300.00')
  const short = rows.nth(1)
  await expect(short).toContainText('空')
  await expect(short).toContainText('200.00')
  await expect(short).toContainText('190.00')
  await expect(short).toContainText('3 小时')
  await expect(short).toContainText('+9.00') // 毛 +10 − 手续费 1
  await expect(short).toContainText('1 USDT')
  await expect(short).toContainText('已平')
  await expect(rows.nth(2)).toContainText('−10.00')
  const reviewed = rows.nth(3)
  await expect(reviewed).toContainText('2026-10-05 10:00:00')
  await expect(reviewed).toContainText('2026-10-05 11:00:00')
  await expect(reviewed).toContainText('+9.50')
  await expect(reviewed).toContainText('有')
  await expect(reviewed).toContainText('突破')
  await expect(reviewed).toContainText('追高')
  // 过滤行管这一页：自定义时段 10-06..10-07 只剩两笔；剧本过滤选「突破」只剩有复盘的那笔
  await page.evaluate(() => window.panelHarness.settings({ period: 'custom', from: '2026-10-06', to: '2026-10-07' }))
  await expect(rows).toHaveCount(2)
  await page.evaluate(() => window.panelHarness.settings({ period: 'all', from: '', to: '' }))
  const playbook = await page.evaluate(
    () => (window.panelHarness.ledger.queryAll({ kind: 'playbooks' })[0] as { id: string }).id,
  )
  await page.evaluate((id) => window.panelHarness.settings({ playbook: id }), playbook)
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('追高')
  await page.evaluate(() => window.panelHarness.settings({ playbook: '', account: 'nope' }))
  await expect(page.getByText('没有符合过滤条件的交易')).toBeVisible()
  await page.evaluate(() => window.panelHarness.settings({ account: '' }))
})

// 原来 journal-trip-review 一条走到底（单 worker 安静跑 9 秒以上）：开详情、笔记长度、建错误类型、选剧本、刷新。
// 拆成两条：这条管笔记长度的限制；下一条（-tags）从开详情起，走错误类型、剧本、返回、刷新，各自开页，断言不变（#1401）。
test('journal-trip-review', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, settings: { page: 'trips' }, width: 1500, height: 760 })
  await seed(page)
  await page.evaluate(() => window.panelHarness.ledgerAction({ type: 'playbook.create', name: '突破' }))
  const rows = page.locator('.kc-dt-row')
  await expect(rows).toHaveCount(3)
  // 默认进场新的在前：空头（10-07）、多头亏（10-06）、多头盈（10-05）
  const target = rows.filter({ hasText: '2026-10-05' })
  const listNet = (await target.locator('[data-col="trips-net"]').innerText()).trim()
  expect(listNet).toBe('+9.50')

  // 键盘进：焦点在表上，↓ 三下挑到第三行，Enter 打开
  await page.getByRole('grid', { name: /^交易表/ }).focus()
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  const heading = page.getByRole('heading', { level: 3, name: /BTCUSDT/ })
  await expect(heading).toBeVisible()
  await expect(heading).toBeFocused()
  await expect(rows).toHaveCount(2) // 现在看到的是本笔的两笔成交
  // 单笔页的净盈亏就是「交易」页那一行
  await expect(page.locator('.kc-jr-trip-sum').getByText(listNet, { exact: true })).toBeVisible()
  const summary = page.locator('dl.kc-jr-trip-sum')
  await expect(summary).toContainText('2026-10-05 10:00:00 @ 100.00')
  await expect(summary).toContainText('2026-10-05 11:00:00 @ 110.00')
  await expect(summary).toContainText('1 小时')
  await expect(summary).toContainText('0.5 USDT')

  // 笔记：超过 4000 字提示且不存
  const note = page.getByRole('textbox', { name: '复盘笔记' })
  await note.fill('长'.repeat(4001))
  await expect(page.getByText('超出 1 字，不会保存')).toBeVisible()
  await note.blur()
  expect(await page.evaluate(() => window.panelHarness.ledger.queryAll({ kind: 'tripReviews' }))).toEqual([])
  // 4000 字正好存得下
  await note.fill('长'.repeat(4000))
  await expect(page.getByText('4000 / 4000 字')).toBeVisible()
  await note.blur()
  await expect
    .poll(() => page.evaluate(() => window.panelHarness.ledger.queryAll({ kind: 'tripReviews' }).length))
    .toBe(1)
})

test('journal-trip-review-tags', async ({ page }) => {
  // 台账放真的 IndexedDB：写完刷新页面，复盘还在
  await openPanel(page, {
    kind: 'journal',
    symbol: null,
    settings: { page: 'trips' },
    width: 1500,
    height: 760,
    persistLedger: true,
  })
  await seed(page)
  await page.evaluate(() => window.panelHarness.ledgerAction({ type: 'playbook.create', name: '突破' }))
  const rows = page.locator('.kc-dt-row')
  await expect(rows).toHaveCount(3)
  // 默认进场新的在前：空头（10-07）、多头亏（10-06）、多头盈（10-05）
  const target = rows.filter({ hasText: '2026-10-05' })
  const listNet = (await target.locator('[data-col="trips-net"]').innerText()).trim()
  expect(listNet).toBe('+9.50')

  // 键盘进：焦点在表上，↓ 三下挑到第三行，Enter 打开
  await page.getByRole('grid', { name: /^交易表/ }).focus()
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  const heading = page.getByRole('heading', { level: 3, name: /BTCUSDT/ })
  await expect(heading).toBeVisible()
  await expect(heading).toBeFocused()
  await expect(rows).toHaveCount(2) // 现在看到的是本笔的两笔成交
  // 单笔页的净盈亏就是「交易」页那一行
  await expect(page.locator('.kc-jr-trip-sum').getByText(listNet, { exact: true })).toBeVisible()
  const summary = page.locator('dl.kc-jr-trip-sum')
  await expect(summary).toContainText('2026-10-05 10:00:00 @ 100.00')
  await expect(summary).toContainText('2026-10-05 11:00:00 @ 110.00')
  await expect(summary).toContainText('1 小时')
  await expect(summary).toContainText('0.5 USDT')
  const note = page.getByRole('textbox', { name: '复盘笔记' })
  await note.fill('没等回踩就追进去了')
  await note.blur()
  await expect(page.getByText('已保存')).toBeVisible()

  // 错误类型：建两个、给一个改名
  await page.getByRole('button', { name: '管理错误类型…' }).click()
  const dialog = page.getByRole('dialog', { name: '错误类型' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('textbox', { name: '新错误类型的名字' }).fill('追高')
  await dialog.getByRole('button', { name: '添加' }).click()
  await dialog.getByRole('textbox', { name: '新错误类型的名字' }).fill('没止损')
  await dialog.getByRole('button', { name: '添加' }).click()
  await expect(dialog.getByRole('listitem')).toHaveCount(2)
  expect(await a11yProblems(page, 'journal-tags')).toEqual([])
  // 重名（不分大小写）：写明原因，不建
  await dialog.getByRole('textbox', { name: '新错误类型的名字' }).fill(' 追高 ')
  await dialog.getByRole('button', { name: '添加' }).click()
  await expect(dialog.getByRole('alert')).toContainText('已经有叫')
  await dialog.getByRole('textbox', { name: '新错误类型的名字' }).fill('')
  await dialog.getByRole('button', { name: '改名：没止损' }).click()
  const renaming = dialog.getByRole('textbox', { name: '「没止损」的新名字' })
  await renaming.fill('没设止损')
  await renaming.press('Enter')
  await expect(dialog.getByText('没设止损')).toBeVisible()
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('button', { name: '管理错误类型…' })).toBeFocused()

  // 选剧本、勾两个错误类型
  await page.getByRole('combobox', { name: '这一笔的剧本' }).click()
  await page.getByRole('option', { name: '突破' }).click()
  await page.getByRole('checkbox', { name: '追高' }).click()
  await page.getByRole('checkbox', { name: '没设止损' }).click()
  await expect(page.getByRole('checkbox', { name: '追高' })).toBeChecked()
  expect(await a11yProblems(page, 'journal-trip-review')).toEqual([])
  const review = () =>
    page.evaluate(
      () =>
        window.panelHarness.ledger.queryAll({ kind: 'tripReviews' }) as {
          note: string
          playbookId: string
          tagIds: string[]
        }[],
    )
  await expect.poll(async () => (await review())[0]?.tagIds.length).toBe(2)

  // 返回：焦点回到刚才那一行，列表里复盘、剧本、错误类型跟着变
  await page.getByRole('button', { name: '返回交易列表' }).press('Enter')
  await expect(rows).toHaveCount(3)
  await expect(page.getByRole('grid', { name: /^交易表/ })).toBeFocused()
  await expect(target).toHaveClass(/is-cursor/)
  await expect(target).toContainText('有')
  await expect(target).toContainText('突破')
  await expect(target).toContainText('追高, 没设止损')
  await expect(rows.filter({ hasText: '2026-10-06' })).not.toContainText('突破')

  // 刷新页面：复盘还在
  await page.reload()
  await page.waitForFunction(() => window.panelHarness.ledger.store.state.status === 'ready')
  await expect(rows).toHaveCount(3)
  await expect(rows.filter({ hasText: '2026-10-05' })).toContainText('追高, 没设止损')
  await rows.filter({ hasText: '2026-10-05' }).click()
  await expect(page.getByRole('textbox', { name: '复盘笔记' })).toHaveValue('没等回踩就追进去了')
  await expect(page.getByRole('checkbox', { name: '没设止损' })).toBeChecked()
})

// 删错误类型原来接在 journal-trip-review 最后（那一条单 worker 安静跑 9 秒，前面的建类型、写复盘、刷新都要先走一遍）；
// 拆出来后，前提（两个错误类型、一份挂着剧本和两个类型的复盘）用台账动作直接放好，建类型与写复盘那几步仍在 journal-trip-review 里走界面（#1401）。
test('journal-trip-review-delete-tag', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, settings: { page: 'trips' }, width: 1500, height: 760 })
  await seed(page)
  const ids = await page.evaluate(async () => {
    const act = window.panelHarness.ledgerAction
    const playbook = (await act({ type: 'playbook.create', name: '突破' })) as { id: string }
    const chase = (await act({ type: 'tag.create', name: '追高' })) as { id: string }
    const noStop = (await act({ type: 'tag.create', name: '没设止损' })) as { id: string }
    const trips = window.panelHarness.ledger.queryAll({ kind: 'trips' }) as {
      id: string
      accountId: string
      openTime: number
    }[]
    const trip = trips.find((item) => item.openTime === Date.UTC(2026, 9, 5, 10))!
    await act({
      type: 'review.set',
      id: trip.id,
      account: trip.accountId,
      patch: { note: '没等回踩就追进去了', playbookId: playbook.id, tagIds: [chase.id, noStop.id] },
    })
    return trip.id
  })
  const rows = page.locator('.kc-dt-row')
  await expect(rows).toHaveCount(3)
  const row = rows.filter({ hasText: '2026-10-05' })
  await expect(row).toContainText('追高, 没设止损')
  await row.click()
  await expect(page.getByRole('checkbox', { name: '没设止损' })).toBeChecked()
  const review = () =>
    page.evaluate(
      () => window.panelHarness.ledger.queryAll({ kind: 'tripReviews' }) as { id: string; tagIds: string[] }[],
    )
  expect((await review())[0]).toMatchObject({ id: ids })

  // 删错误类型：确认后清单里没了，复盘里不再带它，列表那一行的错误类型列跟着变
  await page.getByRole('button', { name: '管理错误类型…' }).click()
  const dialog = page.getByRole('dialog', { name: '错误类型' })
  await dialog.getByRole('button', { name: '删除：追高' }).click()
  await dialog.getByRole('button', { name: '确认删除「追高」？' }).click()
  await expect(dialog.getByRole('listitem')).toHaveCount(1)
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(page.getByRole('checkbox', { name: '追高' })).toHaveCount(0)
  expect((await review())[0].tagIds).toHaveLength(1)
  await page.getByRole('button', { name: '返回交易列表' }).click()
  await expect(row).toContainText('没设止损')
  await expect(row).not.toContainText('追高')
})

test('journal-missing-open', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, settings: { page: 'journal' }, width: 1400, height: 240 })
  await page.waitForFunction(() => window.panelHarness.ledger.store.state.status === 'ready')
  // 只有一笔卖出、没有开仓：日志里高亮，统计不算
  await page.evaluate(async () => {
    const act = window.panelHarness.ledgerAction
    const account = await act({ type: 'account.create', name: '手工', currency: 'USDT' })
    await act({
      type: 'instrument.upsert',
      spec: {
        ref: 'ETH@x',
        kind: 'spot',
        base: 'ETH',
        quote: 'USDT',
        tickSize: '0.01',
        contractSize: '1',
        qtyStep: '0.001',
      },
    })
    await act({
      type: 'trade.add',
      account: (account as { id: string }).id,
      trades: [{ instrument: 'ETH@x', side: 'sell', qty: '1', price: '10', time: Date.UTC(2026, 9, 7, 9), fees: [] }],
    })
    // 先有一笔卖出，对不上开仓的那一手算「缺开仓」
    await act({
      type: 'trade.add',
      account: (account as { id: string }).id,
      trades: [{ instrument: 'ETH@x', side: 'buy', qty: '3', price: '9', time: Date.UTC(2026, 9, 7, 10), fees: [] }],
    })
  })
  await expect(page.locator('.kc-dt-row.is-missing')).toHaveCount(1)
  await expect(page.locator('.kc-jr-incomplete')).toHaveText('1 笔缺开仓数据，没进统计')
})

test('journal-playbooks', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, settings: { page: 'playbooks' }, width: 1100, height: 420 })
  await seed(page)
  await expect(page.getByText('还没有剧本')).toBeVisible()
  await page.getByRole('button', { name: '新建剧本' }).first().click()
  await page.getByRole('textbox', { name: '图标' }).fill('🚀')
  await page.getByRole('textbox', { name: '名称' }).fill('突破')
  await page.getByRole('textbox', { name: '说明' }).fill('放量突破前高')
  await page.getByRole('button', { name: '创建' }).click()
  await expect(page.getByRole('row', { name: /突破/ })).toBeVisible()
  // 名字不能重
  await page.getByRole('button', { name: '新建剧本' }).first().click()
  await page.getByRole('textbox', { name: '名称' }).fill('突破')
  await page.getByRole('button', { name: '创建' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByRole('button', { name: '取消' }).click()
  // 把盈利的两笔归到「突破」：剧本页立刻按它统计，其余在「未归类」
  await page.evaluate(async () => {
    const act = window.panelHarness.ledgerAction
    const id = (window.panelHarness.ledger.queryAll({ kind: 'playbooks' })[0] as { id: string }).id
    for (const r of window.panelHarness.ledger.journalRows())
      if (r.pnl !== null && Number(r.pnl) > 0) await act({ type: 'trade.annotate', id: r.closeId, playbookId: id })
  })
  const row = page.getByRole('row', { name: /突破/ })
  // 净 9.5 + 9 = 18.5，2 笔，胜率 100%
  await expect(row).toContainText('+18.5')
  await expect(row).toContainText('100.0%')
  await expect(page.locator('.kc-jr-pb-row.is-unfiled')).toContainText('−10')
})

test('journal-execution', async ({ page }) => {
  await openPanel(page, {
    kind: 'journal',
    symbol: null,
    settings: { page: 'executions' },
    width: 1100,
    height: 520,
    toolbar: true,
  })
  await page.waitForFunction(() => window.panelHarness.ledger.store.state.status === 'ready')
  // 空台账：没有账户时空态不放按钮（#1076），从工具条的「补录成交」补录（跟交易表共用同一个对话框），新账户 + 新品种；买 1 @ 100，补录并继续，再卖 1 @ 110
  await page.getByRole('button', { name: '补录成交', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '补录成交' })
  await expect(dialog).toBeVisible()
  // 缺东西时说清缺什么，不写进台账
  await dialog.getByLabel('品种', { exact: true }).fill('BTCUSDT.BINANCE')
  await dialog.getByLabel('价格', { exact: true }).fill('100')
  await dialog.getByLabel('数量', { exact: true }).fill('1')
  await dialog.getByRole('button', { name: '补录', exact: true }).click()
  await expect(dialog.getByRole('status')).toContainText('新账户要有名字')
  await dialog.getByLabel('账户名').fill('手工')
  await fillDateTime(dialog, '成交时间的日期', '2026-10-07')
  await fillDateTime(dialog, '成交时间的时刻', '09:00:01')
  await dialog.getByRole('button', { name: '补录并继续' }).click()
  await expect(dialog.getByRole('status')).toContainText('已记一笔')
  await dialog.getByRole('button', { name: '卖出' }).click()
  await fillDateTime(dialog, '成交时间的日期', '2026-10-07')
  await fillDateTime(dialog, '成交时间的时刻', '10:00:02')
  await dialog.getByLabel('价格', { exact: true }).fill('110')
  await dialog.getByLabel('数量', { exact: true }).fill('1')
  await dialog.getByRole('button', { name: '补录', exact: true }).click()
  await expect(dialog).toBeHidden()
  // 只建了一个账户；成交页两笔，统计页净盈亏 +10（毛，没有手续费）
  const counts = await page.evaluate(() => ({
    accounts: window.panelHarness.ledger.queryAll({ kind: 'accounts' }).length,
    trades: window.panelHarness.ledger.queryAll({ kind: 'trades' }).length,
  }))
  expect(counts).toEqual({ accounts: 1, trades: 2 })
  await expect(page.locator('.kc-dt-row')).toHaveCount(2)
  await page.evaluate(() => window.panelHarness.settings({ page: 'stats' }))
  await expect(cardText(page, '净盈亏')).toContainText('+10')
})

test('journal-pending: Agent 补录的待确认，面板顶部提示，接受后才进统计', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, width: 1000, height: 700 })
  await seed(page)
  await expect(cardText(page, '净盈亏')).toContainText('+8.5')
  await page.evaluate(async () => {
    const accounts = (await window.panelHarness.ledgerQuery({ kind: 'accounts' })) as { id: string }[]
    await window.panelHarness.ledgerAction(
      {
        type: 'trade.add',
        account: accounts[0].id,
        trades: [
          { instrument: 'BTCUSDT.BINANCE', side: 'buy', qty: '1', price: '120', time: Date.UTC(2026, 9, 8, 1) },
          { instrument: 'BTCUSDT.BINANCE', side: 'sell', qty: '1', price: '121', time: Date.UTC(2026, 9, 8, 2) },
        ],
      },
      'agent',
    )
  })
  await expect(page.getByText('Agent 补录了 2 笔，待你确认')).toBeVisible()
  // 还没接受：统计不动
  await expect(cardText(page, '净盈亏')).toContainText('3 笔')
  await page.getByRole('button', { name: /^查看/ }).click()
  const dialog = page.getByRole('dialog', { name: '待确认的补录' })
  await dialog.getByRole('button', { name: '接受' }).click()
  await expect(page.getByText(/Agent 补录了/)).toHaveCount(0)
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(cardText(page, '净盈亏')).toContainText('4 笔')
  await expect(cardText(page, '净盈亏')).toContainText('+9.5')
})

test('journal-export', async ({ page }) => {
  await openPanel(page, {
    kind: 'journal',
    symbol: null,
    settings: { page: 'executions' },
    width: 1100,
    height: 520,
    toolbar: true,
  })
  await seed(page)
  await page.getByRole('button', { name: '导出成交 CSV' }).click()
  const dialog = page.getByRole('dialog')
  const download = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '下载' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('katana-trades-20261008.csv')
  const text = await (await import('node:fs/promises')).readFile((await file.path())!, 'utf8')
  expect(text.split(/\r?\n/).filter(Boolean)).toHaveLength(8) // 格式行 + 列名 + 6 笔成交
  expect(text.startsWith('\uFEFF') && !text.startsWith('\uFEFF\uFEFF')).toBe(true)
})

// 「交易」页的最大浮盈 / 最大浮亏两列、单笔页的概要格与「在图上打开」（#578，照 TradingView 策略测试器的 Run-up / Drawdown 列与点交易列表滚到那一笔）：
// 往台账补一笔模拟品种的多头，行情经测试车道（模拟行情是时间的纯函数），期望值在 Node 里用同一份模拟行情独立算出来
// （最低 / 最高价减开仓价，数量 1），再对页面上的数。
const SIM_REF = 'SIM1USDT-PERP.SIM'
const SIM_SPEC = {
  ref: SIM_REF,
  kind: 'linear',
  base: 'SIM1',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  qtyStep: '0.001',
}
const simClock = { now: () => FIXED_TIME, every: () => () => {} }

async function simTicks(from: number, to: number) {
  const feed = createSimFeed(simClock)
  return feed.getTrades!({
    symbol: SIM_REF,
    start: from,
    end: to,
    limit: Infinity,
    signal: new AbortController().signal,
  })
}

async function seedSimTrip(page: Page, open: number, close: number, openPrice: number, closePrice: number) {
  await page.waitForFunction(() => window.panelHarness.ledger.store.state.status === 'ready')
  await page.evaluate(
    async ({ spec, open, close, p0, p1 }) => {
      const act = window.panelHarness.ledgerAction
      const account = (await act({ type: 'account.create', name: '手工', currency: 'USDT' })) as { id: string }
      await act({ type: 'instrument.upsert', spec } as never)
      await act({
        type: 'trade.add',
        account: account.id,
        trades: [
          { instrument: spec.ref, side: 'buy', qty: '1', price: String(p0), time: open, fees: [] },
          { instrument: spec.ref, side: 'sell', qty: '1', price: String(p1), time: close, fees: [] },
        ],
      })
    },
    { spec: SIM_SPEC, open, close, p0: openPrice, p1: closePrice },
  )
}

const money = (value: number) => formatSignedMoney(value.toFixed(8), 'USDT')
const exact = (text: string) => new RegExp(`^${text.replace(/[+.()]/g, '\\$&')} \\(`)

const amountOf = (page: Page, which: 'mae' | 'mfe') => page.getByTestId(`exc-${which}`).locator('.kc-jr-exc-amount')
const percentOf = (page: Page, which: 'mae' | 'mfe') => page.getByTestId(`exc-${which}`).locator('.kc-jr-exc-pct')

test('journal-trip-excursion：「交易」页两列的数与单笔页概要格对得上（逐笔）', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, settings: { page: 'trips' }, width: 1500, height: 1100 })
  const open = FIXED_TIME - 40 * 60_000
  const close = FIXED_TIME - 30 * 60_000
  const ticks = await simTicks(open, close)
  expect(ticks.length).toBeGreaterThan(1000)
  const p0 = ticks[0].price
  const p1 = ticks[ticks.length - 1].price
  await seedSimTrip(page, open, close, p0, p1)

  // 独立的期望值：数量 1 的多头，浮动盈亏 = 价 − 开仓价；成交那一刻（平仓价）也算
  const diffs = [...ticks.map((tick) => tick.price - p0), p1 - p0, 0]
  const mae = Math.min(...diffs)
  const mfe = Math.max(...diffs)
  expect(mae).toBeLessThan(0)
  expect(mfe).toBeGreaterThan(0)

  // 列表：表头有两列，先浮盈后浮亏；格子里金额一行、百分比小字一行
  const headers = await page.getByRole('columnheader').allTextContents()
  expect(headers.findIndex((text) => text.includes('最大浮盈'))).toBeGreaterThan(-1)
  expect(headers.findIndex((text) => text.includes('最大浮盈'))).toBeLessThan(
    headers.findIndex((text) => text.includes('最大浮亏')),
  )
  await expect(amountOf(page, 'mae')).toHaveText(money(mae), { timeout: 20_000 })
  await expect(amountOf(page, 'mfe')).toHaveText(money(mfe))
  await expect(percentOf(page, 'mae')).toHaveText(/^−\d+\.\d\d%$/)
  await expect(percentOf(page, 'mfe')).toHaveText(/^\+\d+\.\d\d%$/)
  // 两行字都在 24px 的行里装得下、没被截断
  const box = await page.getByTestId('exc-mae').boundingBox()
  const row = await page.locator('.kc-dt-row').first().boundingBox()
  expect(box!.height).toBeGreaterThan(18)
  expect(box!.y).toBeGreaterThanOrEqual(row!.y)
  expect(box!.y + box!.height).toBeLessThanOrEqual(row!.y + row!.height + 0.5)
  // 和 tripExcursion 对同一批价位算的一致（页面没有另算一套）
  const trip = (await page.evaluate(() => window.panelHarness.ledger.queryAll({ kind: 'trips' })))[0] as Trip
  const expected = tripExcursion(
    trip,
    { kind: 'linear', contractSize: '1' },
    ticks.map((tick) => ({ time: tick.time, high: String(tick.price), low: String(tick.price) })),
  )!
  await expect(amountOf(page, 'mae')).toHaveText(formatSignedMoney(expected.mae, 'USDT'))
  await expect(amountOf(page, 'mfe')).toHaveText(formatSignedMoney(expected.mfe, 'USDT'))
  expect(await a11yProblems(page, 'journal-trip-excursion-list')).toEqual([])

  // 单笔页概要里是同样的数
  await page.locator('.kc-dt-row').first().click()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 3, name: /SIM1/ })).toBeVisible()
  await expect(page.getByTestId('trip-mae')).toHaveText(exact(money(mae)))
  await expect(page.getByTestId('trip-mfe')).toHaveText(exact(money(mfe)))
  await expect(page.getByTestId('trip-mae-note')).toHaveText('按逐笔算')
  // 页内的小图和那四条横线没有了
  await expect(page.getByTestId('trip-chart-range')).toHaveCount(0)
  await expect(page.getByRole('group', { name: /进出场/ })).toHaveCount(0)
  expect(await a11yProblems(page, 'journal-trip-excursion')).toEqual([])
})

test('journal-trip-excursion：逐笔拉不全时按 K 线，两列标「偏宽」', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, settings: { page: 'trips' }, width: 1500, height: 1100 })
  // 两天的持仓：逐笔有几百万笔，页数封顶拉不全，退到 5 分钟线
  const open = FIXED_TIME - 50 * 3_600_000
  const close = FIXED_TIME - 2 * 3_600_000
  const feed = createSimFeed(simClock)
  const signal = new AbortController().signal
  const bars = await feed.getBars({
    symbol: SIM_REF,
    interval: 'M5',
    start: open - 300_000,
    end: close,
    limit: 1500,
    signal,
  })
  const p0 = bars[0].open
  const p1 = bars[bars.length - 1].close
  await seedSimTrip(page, open, close, p0, p1)
  const diffs = [...bars.flatMap((bar) => [bar.high - p0, bar.low - p0]), p1 - p0, 0]
  await expect(amountOf(page, 'mae')).toHaveText(money(Math.min(...diffs)), { timeout: 30_000 })
  await expect(amountOf(page, 'mfe')).toHaveText(money(Math.max(...diffs)))
  // 按 K 线算的那格看得出偏宽：小字后面标出来，悬停提示里写明
  await expect(percentOf(page, 'mae')).toContainText('偏宽')
  await expect(percentOf(page, 'mfe')).toContainText('偏宽')
  await expect(page.getByTestId('exc-mae')).toHaveAttribute('title', /偏宽/)
  await page.locator('.kc-dt-row').first().click()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('trip-mae-note')).toContainText('按 K 线，偏宽')
  await expect(page.getByTestId('trip-mae')).toHaveText(exact(money(Math.min(...diffs))))
  await expect(page.getByTestId('trip-mfe')).toHaveText(exact(money(Math.max(...diffs))))
})

test('journal-trip-excursion：品种没有行情源时两列是「—」，原因在读屏名和悬停里，不拿成交价顶替', async ({ page }) => {
  await openPanel(page, {
    kind: 'journal',
    symbol: null,
    settings: { page: 'trips' },
    width: 1500,
    height: 900,
    connect: false,
  })
  await seedSimTrip(page, FIXED_TIME - 3_600_000, FIXED_TIME - 1_800_000, 100, 110)
  for (const which of ['mae', 'mfe'] as const) {
    const cell = page.getByTestId(`exc-${which}`)
    await expect(cell.locator('[aria-hidden="true"]')).toHaveText('—')
    await expect(cell).toContainText('没有行情源')
    await expect(cell).toHaveAttribute('title', /没有行情源/)
    // 成交价 110 / 100 之差（+10）没有顶替上去
    await expect(cell).not.toContainText('10.00')
  }
  await page.locator('.kc-dt-row').first().click()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('trip-mae')).toHaveText('—')
  await expect(page.getByTestId('trip-mfe')).toHaveText('—')
  await expect(page.getByTestId('trip-mae-note')).toContainText('没有行情源')
})

test('journal-trip-excursion：表是虚拟滚动，只给看得见的行取行情，取到的缓存着', async ({ page }) => {
  await openPanel(page, { kind: 'journal', symbol: null, settings: { page: 'trips' }, width: 1500, height: 500 })
  await page.waitForFunction(() => window.panelHarness.ledger.store.state.status === 'ready')
  // 60 笔各一分钟的模拟多头；表只画看得见的行（加余量），不会一屏 60 个格子一起去取
  await page.evaluate(
    async ({ spec, end }) => {
      const act = window.panelHarness.ledgerAction
      const account = (await act({ type: 'account.create', name: '手工', currency: 'USDT' })) as { id: string }
      await act({ type: 'instrument.upsert', spec } as never)
      const trades = Array.from({ length: 60 }, (_, k) => {
        const open = end - (k + 2) * 120_000
        return [
          { instrument: spec.ref, side: 'buy', qty: '1', price: '100', time: open, fees: [] },
          { instrument: spec.ref, side: 'sell', qty: '1', price: '101', time: open + 60_000, fees: [] },
        ]
      }).flat()
      await act({ type: 'trade.add', account: account.id, trades: trades as never })
    },
    { spec: SIM_SPEC, end: FIXED_TIME },
  )
  await expect(page.locator('.kc-dt-row')).not.toHaveCount(0)
  const mounted = await page.getByTestId('exc-mae').count()
  expect(mounted).toBeGreaterThan(0)
  expect(mounted).toBeLessThan(40)
  // 可见的取到了
  await expect(amountOf(page, 'mae').first()).toBeVisible({ timeout: 20_000 })
  // 滚到最底：另一批格子才挂上来
  const scroller = page.locator('.kc-dt-scroll')
  await scroller.evaluate((element) => element.scrollTo({ top: element.scrollHeight }))
  await expect(amountOf(page, 'mae').last()).toBeVisible({ timeout: 20_000 })
  // 滚回最上：这批已在缓存里，立刻就是数（不再是「…」）
  await scroller.evaluate((element) => element.scrollTo({ top: 0 }))
  await expect(amountOf(page, 'mae').first()).toBeVisible({ timeout: 2_000 })
  await expect(page.getByTestId('exc-mae').first()).not.toContainText('…')
})

test('journal-trip-chart：单笔页点「在图上打开」，联动组里的图换到这个品种、可见范围包含这一笔', async ({ page }) => {
  await page.setViewportSize({ width: 2300, height: 900 })
  await openPanel(page, {
    kind: 'journal',
    symbol: null,
    settings: { page: 'trips' },
    group: 'A',
    width: 1100,
    height: 800,
    peer: { kind: 'chart', symbol: 'SIM2USDT-PERP.SIM', group: 'A', settings: { timeframe: 'M1' } },
  })
  // 一笔在二十小时前的单（比图一开始载进来的历史还早，要往前补）
  const open = FIXED_TIME - 21 * 3_600_000
  const close = FIXED_TIME - 20 * 3_600_000
  await seedSimTrip(page, open, close, 100, 110)
  await page.waitForFunction(
    () => (window.panelHarness.chart('harness2')?.mainSeries().bars().length ?? 0) > 0,
    undefined,
    { timeout: 20_000 },
  )
  const before = await page.evaluate(() => window.panelHarness.chart('harness2')!.visibleTimeRange())
  expect(before!.from).toBeGreaterThan(open)

  await page.locator('.kc-dt-row').first().click()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 3, name: /SIM1/ })).toBeVisible()
  await page.getByRole('button', { name: '在图上打开' }).click()

  // 发出去的是：先换品种，再摆这一段（面板只经 ctx.dispatch）
  const sent = await page.evaluate(() => window.panelHarness.actions.map((action) => action.type))
  expect(sent.slice(-2)).toEqual(['symbol', 'showRange'])
  // 用户看到的：图换到 SIM1，可见范围包含开仓到平仓
  await expect
    .poll(
      async () => {
        const range = await page.evaluate(() => window.panelHarness.chart('harness2')!.visibleTimeRange())
        return range !== null && range.from <= open && range.to >= close - 60_000
      },
      { timeout: 30_000 },
    )
    .toBe(true)
  await expect(page.locator('#pane2')).toContainText('SIM1USDT.P')
})

test('journal-trip-chart：「交易」页行的右键菜单「在图上打开」同样摆图', async ({ page }) => {
  await page.setViewportSize({ width: 2300, height: 900 })
  await openPanel(page, {
    kind: 'journal',
    symbol: null,
    settings: { page: 'trips' },
    group: 'A',
    width: 1100,
    height: 800,
    peer: { kind: 'chart', symbol: 'SIM2USDT-PERP.SIM', group: 'A', settings: { timeframe: 'M1' } },
  })
  const open = FIXED_TIME - 3 * 3_600_000
  const close = FIXED_TIME - 2 * 3_600_000
  await seedSimTrip(page, open, close, 100, 110)
  await page.locator('.kc-dt-row').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: '在图上打开' }).click()
  await expect
    .poll(
      async () => {
        const range = await page.evaluate(() => window.panelHarness.chart('harness2')!.visibleTimeRange())
        return range !== null && range.from <= open && range.to >= close - 60_000
      },
      { timeout: 30_000 },
    )
    .toBe(true)
})

test('journal-trip-chart：没联动的日志点「在图上打开」说清要先联动，图不动', async ({ page }) => {
  await page.setViewportSize({ width: 2300, height: 900 })
  await openPanel(page, {
    kind: 'journal',
    symbol: null,
    settings: { page: 'trips' },
    width: 1100,
    height: 800,
    peer: { kind: 'chart', symbol: 'SIM2USDT-PERP.SIM', group: 'A', settings: { timeframe: 'M1' } },
  })
  await seedSimTrip(page, FIXED_TIME - 3_600_000, FIXED_TIME - 1_800_000, 100, 110)
  await page.locator('.kc-dt-row').first().click()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: '在图上打开' }).click()
  await expect(page.getByRole('alert')).toContainText('先联动')
  expect(await page.evaluate(() => window.panelHarness.actions.map((action) => action.type))).not.toContain('showRange')
})

// 「在图上打开」聚焦的那一笔（#578）：图上多画一个淡色矩形（进出场时间 × 进出场价）和出场处的盈亏标签条「平空 1.000 · +x USDT（+y%）」，
// 赚涨色亏跌色；平时看图没有。断言用户看到的：矩形区域里有淡色像素（颜色是涨 / 跌色以 0.14 透明度压在图底色上）、标签条的字与字色、
// 没聚焦时一样都没有、按 Esc 收掉。往台账补一笔模拟品种的空头：赚的一笔在这段行情的最高价卖、最低价买，亏的反过来，所以矩形盖住整段行情。
async function focusCase(page: Page, win: boolean) {
  await page.setViewportSize({ width: 2300, height: 900 })
  await openPanel(page, {
    kind: 'journal',
    symbol: null,
    settings: { page: 'trips' },
    group: 'A',
    width: 1100,
    height: 800,
    peer: {
      kind: 'chart',
      symbol: 'SIM1USDT-PERP.SIM',
      group: 'A',
      settings: { timeframe: 'M1', navButtons: 'hidden' },
    },
  })
  const open = FIXED_TIME - 40 * 60_000
  const close = FIXED_TIME - 30 * 60_000
  const prices = (await simTicks(open, close)).map((tick) => tick.price)
  const high = Math.max(...prices)
  const low = Math.min(...prices)
  await page.waitForFunction(() => window.panelHarness.ledger.store.state.status === 'ready')
  await page.evaluate(
    async ({ spec, open, close, sell, buy }) => {
      const act = window.panelHarness.ledgerAction
      const account = (await act({ type: 'account.create', name: '手工', currency: 'USDT' })) as { id: string }
      await act({ type: 'instrument.upsert', spec } as never)
      await act({
        type: 'trade.add',
        account: account.id,
        trades: [
          { instrument: spec.ref, side: 'sell', qty: '1', price: String(sell), time: open, fees: [] },
          { instrument: spec.ref, side: 'buy', qty: '1', price: String(buy), time: close, fees: [] },
        ],
      } as never)
    },
    { spec: SIM_SPEC, open, close, sell: win ? high : low, buy: win ? low : high },
  )
  await page.waitForFunction(
    () => (window.panelHarness.chart('harness2')?.mainSeries().bars().length ?? 0) > 0,
    undefined,
    { timeout: 20_000 },
  )
  await page.evaluate(() => {
    const drawn: { text: string; fill: string }[] = []
    Object.assign(window, { drawnText: drawn })
    const original = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text: string, ...rest: [number, number, number?]) {
      drawn.push({ text: String(text), fill: typeof this.fillStyle === 'string' ? this.fillStyle : '' })
      return original.call(this, text, ...rest)
    }
  })
  return { open, close, high, low }
}

/** 图的涨 / 跌色、底色（#rrggbb）；淡色矩形是涨跌色以 0.14 透明度压在底色上的样子。 */
const tints = (page: Page) =>
  page.evaluate(() => {
    const colors = window.panelHarness.chart('harness2')!.options().colors
    const mix = (hex: string) => {
      const channel = (color: string, at: number) => parseInt(color.slice(at, at + 2), 16)
      return `#${[1, 3, 5]
        .map((at) =>
          Math.round(channel(hex, at) * 0.14 + channel(colors.background, at) * 0.86)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')}`
    }
    return { up: colors.up, down: colors.down, upTint: mix(colors.up), downTint: mix(colors.down) }
  })

const drawn = (page: Page) =>
  page.evaluate(() => (window as unknown as { drawnText: { text: string; fill: string }[] }).drawnText)

async function checkFocus(page: Page, win: boolean) {
  const { open, close, high, low } = await focusCase(page, win)
  const color = await tints(page)
  const own = near(win ? color.upTint : color.downTint)
  const other = near(win ? color.downTint : color.upTint)
  // 没聚焦：没有矩形，也没有盈亏标签条
  await steady(page)
  // 底色附近的零星像素（网格、抗锯齿）不算：矩形是成千上万个像素
  expect((await scan(page, 0, null, own)).hits).toBeLessThan(300)
  expect((await drawn(page)).filter((item) => item.text.includes('USDT'))).toEqual([])

  await page.locator('.kc-dt-row').first().click()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 3, name: /SIM1/ })).toBeVisible()
  await page.getByRole('button', { name: '在图上打开' }).click()
  await expect
    .poll(
      async () => {
        const range = await page.evaluate(() => window.panelHarness.chart('harness2')!.visibleTimeRange())
        return range !== null && range.from <= open && range.to >= close - 60_000
      },
      { timeout: 30_000 },
    )
    .toBe(true)
  await steady(page)

  // 矩形：进场到出场之间、最高价到最低价之间
  const box = await page.evaluate(
    ({ open, close, high, low }) => {
      const chart = window.panelHarness.chart('harness2')!
      return {
        x0: chart.timeToCoordinate(open)!,
        x1: chart.timeToCoordinate(close)!,
        y0: chart.priceToCoordinate(high)!,
        y1: chart.priceToCoordinate(low)!,
      }
    },
    { open, close, high, low },
  )
  await expect.poll(async () => (await scan(page, 0, box, own)).hits).toBeGreaterThan(10000)
  expect((await scan(page, 0, box, other)).hits).toBeLessThan(300)
  // 矩形外（进场前、同样高）没有：对照出矩形里的淡色是画出来的
  const before = { x0: box.x0 - 30 - (box.x1 - box.x0) / 2, x1: box.x0 - 30, y0: box.y0, y1: box.y1 }
  expect((await scan(page, 0, before, own)).hits).toBeLessThan(300)
  // 标签条：名字块「平空 1.000」、第二段「盈亏 USDT（百分比）」，字色赚涨色亏跌色
  await expect.poll(async () => (await drawn(page)).some((item) => item.text.includes('USDT'))).toBe(true)
  const body = (await drawn(page)).filter((item) => item.text.includes('USDT')).at(-1)!
  expect(body.text).toMatch(win ? /^\+[\d,.]+ USDT（\+\d+\.\d{2}%）$/ : /^−[\d,.]+ USDT（−\d+\.\d{2}%）$/)
  expect(body.fill).toBe(win ? color.up : color.down)
  expect((await drawn(page)).some((item) => /^平空 1(\.0+)?$/.test(item.text))).toBe(true)

  // Esc 收掉：矩形没了
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Escape')
  await steady(page)
  await expect.poll(async () => (await scan(page, 0, box, own)).hits).toBeLessThan(300)
}

test('journal-trip-focus：赚的一笔点「在图上打开」，图上有淡涨色矩形与涨色盈亏标签条；没聚焦时没有，Esc 收掉', async ({
  page,
}) => {
  await checkFocus(page, true)
})

test('journal-trip-focus：亏的一笔点「在图上打开」，图上有淡跌色矩形与跌色盈亏标签条', async ({ page }) => {
  await checkFocus(page, false)
})
