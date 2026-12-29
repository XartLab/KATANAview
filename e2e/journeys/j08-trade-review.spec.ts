// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { fillDateTime } from '../date-time-input'
import type { Lane } from '../lanes'
import { addPanel, clickChartTool, expect, openAndConnect, setConfirmAbove, test } from './app'

// J08 复盘一笔交易（docs/product/journeys.md，产品稿场景 9）：参考 ATAS 交易统计与产品稿「复盘像下棋」。
const replayBar = (page: Page) => page.getByRole('toolbar', { name: '回放' })

/** 「在交易日志里打开」落到的那一行：整行露在滚动区里（粘住的表头盖着的、底边截掉的都不算看见）。 */
const landedInView = (journal: Locator) =>
  journal.locator('.kc-dt-row.is-opened').evaluateAll((rows) =>
    rows.map((row) => {
      const box = row.getBoundingClientRect()
      const view = row.closest('.kc-dt-scroll')
      if (!view) return false // 正在重挂
      const top = view.querySelector('.kc-dt-head')!.getBoundingClientRect().bottom
      return box.top >= top - 1 && box.bottom <= view.getBoundingClientRect().top + view.clientHeight + 1
    }),
  )

/**
 * 以后的连接里，服务推来的台账晚 delayMs 才到，成交各多抄 count 份、每份再往前挪四小时（比这一笔的持仓时间长，不会叠成一笔）：
 * 同一个账户前面有了一长串更早的交易。台账是服务存的，页面里改不了，所以在页面与服务之间加（做法同 limit-up-orders.spec.ts）。
 */
async function addEarlierTrades(page: Page, lane: Lane, count: number, delayMs: number) {
  const { host } = new URL(lane.endpoint.url)
  const copyOf = (item: { record: Record<string, string | number | null> }, n: number) => {
    const own = (key: string) => (item.record[key] === null ? null : `${item.record[key]}-${n}`)
    const time = Number(item.record.time) - n * 4 * 3_600_000
    const ids = { id: own('id'), execId: own('execId'), orderId: own('orderId'), dedupeKey: own('dedupeKey') }
    return { ...item, record: { ...item.record, ...ids, time } }
  }
  await page.routeWebSocket(
    (url) => url.host === host,
    (socket) => {
      const server = socket.connectToServer()
      server.onMessage((data) => {
        if (!String(data).includes('"kind":"trades"')) return socket.send(data)
        const message = JSON.parse(String(data))
        message.body = message.body.flatMap((item: { kind?: string; record: Record<string, string> }) =>
          item.kind === 'trades' ? [item, ...Array.from({ length: count }, (_, n) => copyOf(item, n + 1))] : [item],
        )
        setTimeout(() => socket.send(JSON.stringify(message)), delayMs)
      })
    },
  )
}

test('J08 复盘一笔交易', async ({ page, lane }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const ticket = () => page.getByRole('region', { name: /^下单面板/ })
  const replayDesk = () => page.getByRole('region', { name: /^回放交易/ })

  await test.step('1. 平仓后，在交易日志里打开这一笔', async () => {
    await openAndConnect(page)
    // 名字从头匹配：回放开着时图上还有一个「退出回放」，只写 '回放' 会同时匹配到两个按钮。
    await clickChartTool(page, /^回放/, () => replayBar(page).isVisible())
    await replayBar(page).getByRole('button', { name: '选择日期…' }).click()
    const dialog = page.getByRole('dialog', { name: '选择回放起点' })
    await fillDateTime(dialog, '回放起点的日期', '2026-10-07')
    await fillDateTime(dialog, '回放起点的时刻', '12:34')
    await dialog.getByRole('button', { name: '从这里开始' }).click()
    await expect(replayBar(page).locator('.kc-replay-state [role="status"]')).toHaveText('已暂停')
    // 点在格子上让它成为聚焦的格子（工具条上的按钮会抢点击，所以直接发按下事件）。
    await page.getByRole('region', { name: /^自选/ }).dispatchEvent('pointerdown')
    await addPanel(page, '下单面板')
    await page.getByRole('tab', { name: /^市场深度/ }).click()
    await addPanel(page, '回放交易')
    await replayDesk().getByRole('button', { name: '开始回放交易' }).click()
    await setConfirmAbove(page, '100')
    await ticket().getByRole('button', { name: '市价', exact: true }).click()
    await ticket().getByLabel('数量', { exact: true }).fill('0.01')
    await ticket()
      .getByRole('button', { name: /^买入 0\.01 SIM1 市价/ })
      .click()
    await page
      .getByRole('dialog', { name: /^确认买入/ })
      .getByRole('button', { name: '买入', exact: true })
      .click()
    await expect(ticket()).toContainText('已提交：买入 买 0.01')
    // 播放时拨快墙钟会一次推进几十根，慢机处理行情期间可能错过服务心跳。每笔市价单只需走到下一根。
    const step = replayBar(page).getByRole('button', { name: '前进一根', exact: true })
    await step.click()
    await expect(replayDesk()).toContainText('仓位 多 0.01 @', { timeout: 30_000 })
    await replayDesk().getByRole('button', { name: '平仓', exact: true }).click()
    const close = page.getByRole('dialog', { name: '平仓' })
    await close.getByRole('button', { name: '平仓', exact: true }).click()
    await expect(close).toBeHidden()
    await step.click()
    await expect(replayDesk()).toContainText('仓位 无', { timeout: 30_000 })
    await replayDesk().getByRole('button', { name: '结束回放交易' }).click()
    await replayDesk().getByRole('button', { name: '确认结束？' }).click()
    const result = page.getByRole('dialog', { name: '回放交易结果' })
    await expect(result).toContainText('1 笔平仓')
    await result.getByRole('button', { name: '在交易日志里打开' }).click()
    const journal = page.getByRole('region', { name: /^交易日志/ })
    // 日志开在左上的小格子里放不下整张表：先把这一格最大化。
    await journal.getByRole('button', { name: '面板菜单' }).click()
    await page.getByRole('menuitem', { name: '最大化' }).click()
    // 统计页的金额按计价币 2 位写，数字与单位之间有空格（#1684）
    await journal.getByRole('button', { name: '统计', exact: true }).click()
    const net = journal.locator('.kc-jr-card', { hasText: '净盈亏' })
    await expect(net.locator('[data-slot="metric-value"]')).toHaveText(/^[+−]?[\d,]+\.\d{2} USDT$/)
    await expect(
      journal.locator('.kc-jr-card', { hasText: '最大回撤' }).locator('[data-slot="metric-value"]'),
    ).toHaveText(/^[−\d,]+\.\d{2} USDT$/)
    await journal.getByRole('button', { name: '交易', exact: true }).click()
    // 一笔一行：点开看委托（买一张、平一张），再点一张委托看逐笔成交；「在交易日志里打开」落到的那一笔已经展开
    const trips = journal.getByRole('treegrid', { name: /^交易表/ })
    const trip = trips.getByRole('row', { name: /SIM1USDT\.P/ })
    await expect(trip).toHaveCount(1)
    await expect(trips.getByRole('row', { name: /^委托/ })).toHaveCount(2)
    await trips.getByRole('row', { name: /^委托/ }).first().click()
    await expect(trips.getByRole('row', { name: /^成交/ })).toHaveCount(1)
    // 窄栏：数字列任何宽度都不许把数字截掉（格子里的字比格子宽就是截了）；毛盈亏 − 手续费 = 净盈亏在显示的位数上对得上
    const clipped = (table: ReturnType<typeof journal.getByRole>) =>
      table.evaluate((el) =>
        [...el.querySelectorAll<HTMLElement>('.kc-dt-cell.is-end')]
          .filter((cell) => cell.scrollWidth > cell.clientWidth + 1)
          .map((cell) => cell.textContent),
      )
    const amounts = await trips.evaluate((el) => {
      const heads = [...el.querySelectorAll('[role="columnheader"]')].map((head) => head.textContent ?? '')
      const row = [...el.querySelectorAll('[role="row"]')].find((item) => item.textContent?.includes('SIM1USDT.P'))
      const cells = [...(row?.querySelectorAll('[role="gridcell"]') ?? [])].map((cell) => cell.textContent ?? '')
      const at = (name: string) =>
        Number(cells[heads.findIndex((head) => head.includes(name))]?.replace(/[^\d.+−-]/g, '').replace('−', '-'))
      return { gross: at('毛盈亏'), fee: at('手续费'), net: at('净盈亏') }
    })
    expect(Math.abs(amounts.gross - amounts.fee - amounts.net)).toBeLessThan(0.0101)
    // 把手续费列拖到最窄：格子放不下数字，表要把它加宽回来，不能留着截掉的数字
    const handle = trips.getByRole('separator', { name: '调整「手续费」列宽' })
    await handle.scrollIntoViewIfNeeded()
    const box = await handle.boundingBox()
    if (!box) throw new Error('找不到手续费列的拖宽手柄')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x - 300, box.y + box.height / 2, { steps: 6 })
    await page.mouse.up()
    await expect.poll(() => clipped(trips)).toEqual([])
    await page.setViewportSize({ width: 800, height: 700 })
    await expect.poll(() => clipped(trips)).toEqual([])
    for (const name of ['委托', '成交']) {
      await journal.getByRole('button', { name, exact: true }).click()
      expect(await clipped(journal.getByRole('treegrid').or(journal.getByRole('grid')).first())).toEqual([])
    }
    await journal.getByRole('button', { name: '交易', exact: true }).click()

    // 前面有一长串更早的交易、按进场时间从早到晚排：落到的那一笔在最底下。刷新后台账比表晚到，也要滚到它、展开它
    await addEarlierTrades(page, lane, 60, 1_500)
    const byEntry = trips.getByRole('columnheader', { name: /进场时间/ })
    await byEntry.getByRole('button', { name: /进场时间/ }).click()
    await expect(byEntry).toHaveAttribute('aria-sort', 'ascending')
    await page.setViewportSize({ width: 1600, height: 900 })
    // Playwright 的假时钟刷新后接着上一页的 performance.now，动画时间轴却从零起，动画的开始时刻落在几十秒以后、格子停在动画头一帧：把两者对齐
    await page.addInitScript(() => {
      const now = performance.now.bind(performance)
      const skew = now() - Number(document.timeline.currentTime ?? 0)
      performance.now = () => now() - skew
    })
    await page.reload()
    const landed = journal.locator('.kc-dt-row.is-opened')
    await expect(trips).toHaveAttribute('aria-rowcount', '64')
    await expect.poll(() => landedInView(journal)).toEqual([true])
    await expect(landed).toHaveAttribute('aria-expanded', 'true')
    // 还原成小格子、再最大化、压矮窗口：那一行一直看得见
    const paneMenu = async (item: string) => {
      const trigger = journal.getByRole('button', { name: '面板菜单' })
      await trigger.click()
      await page.getByRole('menuitem', { name: item }).click()
      await expect(page.getByRole('menu', { includeHidden: true })).toHaveCount(0)
      await expect(trigger).toBeFocused()
    }
    for (const item of ['还原', '最大化', '还原', '最大化']) {
      await paneMenu(item)
      await expect.poll(() => landedInView(journal)).toEqual([true])
    }
    await page.setViewportSize({ width: 1000, height: 420 })
    await expect.poll(() => landedInView(journal)).toEqual([true])
    // 人自己滚走以后归人：窗口再变也不拽回来
    await trips.hover()
    await page.mouse.wheel(0, -10_000)
    const scrolled = () => trips.locator('.kc-dt-scroll').evaluate((el) => el.scrollTop)
    await expect.poll(scrolled).toBe(0)
    await page.setViewportSize({ width: 1000, height: 500 })
    await expect(trips.getByRole('row').nth(1)).toBeInViewport()
    expect(await scrolled()).toBe(0)
    await page.mouse.wheel(0, 10_000)
    await landed.click({ button: 'right' })
    await page.getByRole('menuitem', { name: '打开复盘页' }).click()
    await expect(journal.getByRole('heading', { name: /^SIM1USDT\.P · 多/ })).toBeVisible()
    await expect(journal.getByRole('grid', { name: /^本笔成交表/ })).toBeVisible()
  })
  // 行情成批补来时，图上的交易线曾经每一笔都多补一次渲染，攒过 React 的 50 层上限就抛错、后面的订阅者收不到这一笔
  expect(errors).toEqual([])
})

// 第 2 步起做不了：单笔复盘页只有概要与成交，没有事前计划和中途修改（要先有 #429 的意图记录，界面在 #992）；
// 盈亏结构与「没对上」在 #993，R 的「不可计算」在 #994。三个都做完后把下面的步骤改回 test.step 并接在第 1 步之后。
test.fixme('J08 第 2 步起：单笔复盘页没有事前计划与中途修改、盈亏结构、R #429 #992 #993 #994', async ({ page }) => {
  const journal = page.getByRole('region', { name: /^交易日志/ })

  await test.step('2. 看得到事前计划、中途修改、成交和费用', async () => {
    const plan = journal.getByRole('region', { name: '计划与修改' })
    await expect(plan).toContainText('止损')
    await expect(plan).toContainText('改价')
    await expect(journal.getByRole('grid', { name: /^本笔成交表/ })).toBeVisible()
    await expect(journal.getByTestId('trip-fee')).toBeVisible()
  })

  await test.step('3. 盈亏结构从「按下单价」扣到「到手」，和账户对得上；对不上的画成「没对上」', async () => {
    const waterfall = journal.getByRole('img', { name: '盈亏结构' })
    await expect(waterfall).toContainText('按下单价')
    await expect(waterfall).toContainText('到手')
    await waterfall.getByRole('button', { name: '没对上' }).click()
    await expect(journal.getByRole('list', { name: '没对上的记录' }).getByRole('listitem')).not.toHaveCount(0)
  })

  await test.step('4. 缺少初始风险时 R 显示「不可计算」，不倒推', async () => {
    await expect(journal.getByTestId('trip-r')).toHaveText('不可计算')
  })
})
