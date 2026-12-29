// SPDX-License-Identifier: AGPL-3.0-only
import { test as base, type Page } from '@playwright/test'
import { fillDateTime } from './date-time-input'
import { withAlertService, type SetTime } from './journeys/alert-service.mjs'
import { expect, openAndConnect } from './journeys/app'
import { APP_ORIGIN } from './local-service-support'
import { FIXED_TIME } from './support'

// 持仓提醒（#3067，对齐 TSP G06）：账户面板里补录两笔 A 股买入（一笔 09-30、一笔今天），在「仓位」页的「设持仓提醒…」设止盈、止损、持有天数；
// 对话框一行一个批次（止盈超出涨停写「今日到不了」，今天买的写「明日起可卖」）。把时间拨到行情碰到第一批的止损价，
// 本机服务判定触发，告警面板里这条带批次标签、变「已触发」；补录卖出把第一批卖完，它的提醒自动停并写明「批次已卖完」，第二批的照常生效。
// 模拟行情：605990.XSHG 在 2026-10-08 11:00（北京时间）现价 21.09、昨收 21.78（涨停 23.96），11:23 跌到 21.07。

const test = base.extend<{ setTime: SetTime }>({
  baseURL: APP_ORIGIN,
  viewport: { width: 1600, height: 900 },
  setTime: async ({ page }, use) => {
    await withAlertService(APP_ORIGIN, FIXED_TIME, async (endpoint, advance) => {
      await page.addInitScript((service) => {
        Object.assign(window, {
          katanaDesktop: {
            service: () => Promise.resolve(service),
            onServiceChanged: () => () => {},
            setAppearance: () => {},
          },
        })
      }, endpoint)
      await page.clock.setFixedTime(FIXED_TIME)
      await use(async (time) => {
        await advance(time)
        await page.clock.setFixedTime(time)
      })
    })
  },
})

const SYMBOL = '605990.XSHG'
const account = (page: Page) => page.getByRole('region', { name: /^账户/ })
const alertsCenter = (page: Page) => page.getByRole('region', { name: /^提醒/ })

async function record(
  page: Page,
  input: { first?: boolean; side: '买入' | '卖出'; date?: string; price: string; qty: string },
) {
  const dialog = page.getByRole('dialog', { name: '补录成交' })
  // 还没有账户时账户一栏就是「新建账户…」：填名字与币种。
  if (input.first) {
    await dialog.getByRole('textbox', { name: '账户名', exact: true }).fill('A股')
    await dialog.getByRole('textbox', { name: '账户币种', exact: true }).fill('CNY')
  }
  await dialog.getByRole('combobox', { name: '品种', exact: true }).fill(SYMBOL)
  if (input.date) await fillDateTime(dialog, '成交时间的日期', input.date)
  await dialog.getByRole('button', { name: input.side, exact: true }).click()
  await dialog.getByRole('textbox', { name: '价格', exact: true }).fill(input.price)
  await dialog.getByRole('textbox', { name: '数量', exact: true }).fill(input.qty)
  return dialog
}

test('持仓提醒：按买入批次设止盈止损，行情碰到止损触发，卖完自动停', async ({ page, setTime }) => {
  test.setTimeout(180_000)
  const table = () => page.getByRole('dialog', { name: '设持仓提醒' }).getByRole('table', { name: '买入批次' })
  const rows = () => alertsCenter(page).getByRole('grid', { name: '价格提醒' }).getByRole('row')

  await test.step('1. 连上模拟行情，补录两笔 A 股买入（09-30 一笔、今天一笔）。', async () => {
    await openAndConnect(page)
    await page.getByRole('tab', { name: /^账户/ }).click()
    await account(page).getByRole('button', { name: '补录成交' }).click()
    const first = await record(page, { first: true, side: '买入', date: '2026-09-30', price: '21.50', qty: '300' })
    await first.getByRole('button', { name: '补录并继续' }).click()
    await expect(first).toContainText('已记一笔')
    const second = await record(page, { side: '买入', date: '2026-10-08', price: '21.09', qty: '200' })
    await second.getByRole('button', { name: '补录', exact: true }).click()
    await expect(second).toHaveCount(0)
    await expect(account(page).getByRole('tab', { name: /^仓位/ })).toBeVisible()
    await account(page).getByRole('tab', { name: /^仓位/ }).click()
    await expect(
      account(page)
        .getByRole('row', { name: /605990/ })
        .first(),
    ).toBeVisible()
  })

  await test.step('2. 在仓位页点「设持仓提醒…」，设止盈 12%、止损 2%、持有 5 个交易日、提前 1 天。', async () => {
    await account(page).getByRole('button', { name: '设持仓提醒：605990' }).click()
    const dialog = page.getByRole('dialog', { name: '设持仓提醒' })
    await expect(table().getByRole('row')).toHaveCount(3)
    await dialog.getByRole('spinbutton', { name: '止盈 %' }).fill('12')
    await dialog.getByRole('spinbutton', { name: '止损 %' }).fill('2')
    await dialog.getByRole('spinbutton', { name: '止损 %' }).press('Tab')
    await dialog.getByRole('button', { name: '持有天数', exact: true }).click()
    await dialog.getByRole('spinbutton', { name: '持有几个交易日' }).fill('5')
    await dialog.getByRole('spinbutton', { name: '持有几个交易日' }).press('Tab')
    const firstLot = table().getByRole('row', { name: /09-30/ })
    const todayLot = table().getByRole('row', { name: /10-08/ })
    // 第一批：成本 21.50，止损 21.07、止盈 24.08 超出今天的涨停 23.96；持有 5 个交易日到 10-14，今天起还剩 4 个。
    await expect(firstLot).toContainText('21.07')
    await expect(firstLot).toContainText('24.08')
    await expect(firstLot).toContainText('今日到不了（涨停价 23.96）')
    await expect(firstLot).toContainText('10-14')
    await expect(firstLot).toContainText('还剩 4 个交易日')
    // 第二批今天买的：T+1 明天才能卖。
    await expect(todayLot).toContainText('明日起可卖')
    await expect(todayLot).toContainText('20.67')
    // 双向刻度画出来了：有宽度，现价点用的是涨跌色（读出来的不是透明）。
    const dot = firstLot.locator('.kc-lot-range-dot')
    await expect.poll(async () => (await dot.boundingBox())?.width ?? 0).toBeGreaterThan(0)
    await expect(dot).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await dialog.getByRole('button', { name: '保存提醒' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(account(page).getByRole('list', { name: '持仓提醒' })).toContainText('按买入批次 6 条提醒生效')
  })

  await test.step('3. 告警面板里按批次认得出这几条。', async () => {
    await page.getByRole('tab', { name: /^市场深度/ }).click()
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('menuitem', { name: '提醒' }).click()
    const lot = rows().filter({ hasText: '09-30 买入' }).filter({ hasText: '成本 21.50' })
    await expect(lot).toHaveCount(3)
    await expect(lot.filter({ hasText: '不高于 21.07' })).toContainText('止损')
    // 到期提醒按交易所时间写：第一批持有到 10-14，提前 1 个交易日，10-13 北京时间 09:15 提醒；「到期」列不写「不过期」。
    const due = lot.filter({ hasText: '到期提醒' })
    await expect(due).toContainText('到期提醒 10-13 09:15')
    await expect(due).toContainText('北京时间')
    await expect(due).not.toContainText('不过期')
    await expect(rows().filter({ hasText: '10-08 买入' }).filter({ hasText: '成本 21.09' })).toHaveCount(3)
  })

  await test.step('4. 行情跌到第一批的止损价：服务判定触发，告警面板里变「已触发」。', async () => {
    const stop = rows().filter({ hasText: '不高于 21.07' })
    // 手动时钟还没走，服务一笔成交都没收到：照实写判不了，不写「生效」。
    await expect(stop).toContainText('还没收到这个品种的行情价')
    for (let minute = 5; minute <= 40; minute += 5) {
      await setTime(FIXED_TIME + minute * 60_000)
      if (await stop.filter({ hasText: '已触发' }).count()) break
    }
    await expect(stop).toContainText('已触发')
    await expect(page.locator('.kc-toasts')).toContainText('605990 止损 不高于 21.07')
    // 第二批的止损 20.67 没碰到，照常生效。
    await expect(rows().filter({ hasText: '不高于 20.67' })).toContainText('生效')
  })

  await test.step('5. 补录卖出 300 股把第一批卖完：它的提醒自动停，写明「批次已卖完」；第二批的不动。', async () => {
    await page.getByRole('tab', { name: /^账户/ }).click()
    await account(page).getByRole('button', { name: '补录成交' }).click()
    const sell = await record(page, { side: '卖出', price: '21.07', qty: '300' })
    await sell.getByRole('button', { name: '补录', exact: true }).click()
    await expect(sell).toHaveCount(0)
    await expect(account(page).getByRole('list', { name: '持仓提醒' })).toContainText('按买入批次 3 条提醒生效')
    await page.getByRole('tab', { name: /^提醒/ }).click()
    const first = rows().filter({ hasText: '09-30 买入' }).filter({ hasText: '成本 21.50' })
    await expect(first.filter({ hasText: '批次已卖完' })).toHaveCount(3)
    await expect(first.filter({ hasText: '已停止' })).toHaveCount(2)
    await expect(
      rows().filter({ hasText: '10-08 买入' }).filter({ hasText: '成本 21.09' }).filter({ hasText: '生效' }),
    ).toHaveCount(3)
  })
})
