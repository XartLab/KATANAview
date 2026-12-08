// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { FIXED_TIME } from '../support'
import { fillDateTime } from '../date-time-input'
import { chart, expect, openAndConnect, setTime, test } from './app'

// J09 回放与训练（docs/product/journeys.md，产品稿场景 7）：参考 ATAS 回放、TradingView Bar Replay 与 Replay Trading。
// 从全新浏览器起，连上模拟行情，克隆一张图留作实时图；在另一张图上开回放、跳到前一天，开回放账户、在下单面板下单，
// 回放走到成交，持仓只记在回放账户；实时图还在现在，实盘没有这笔；最后进训练场练一局。
// 断言的都是用户看到的：控制条的状态、图的读屏摘要、面板里的字。

const charts = (page: Page) => page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') })
const replayBar = (page: Page) => page.getByRole('toolbar', { name: '回放' })

/** 在当前聚焦的格子里加一个面板（顶栏「+」› 新面板 › 分组 › 面板）。 */
async function addPanel(page: Page, group: string, name: string) {
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^新面板/ }).hover()
  await page.getByRole('menuitem', { name, exact: true }).click()
}

test('J09 回放与训练', async ({ page, lane }) => {
  // 训练场一局十题要走一分多钟。
  test.setTimeout(240_000)
  const ticket = () => page.getByRole('region', { name: /^下单面板/ })
  const replayDesk = () => page.getByRole('region', { name: /^回放交易/ })

  await test.step('1. 开回放，跳到历史某一天', async () => {
    await openAndConnect(page)
    // 克隆一张图留作实时图（同一格子里多一个标签，回放只开在第一张上）。
    await chart(page).locator('.kc-pane-actions').click({ button: 'right' })
    await page.getByRole('menu', { name: '面板菜单' }).getByRole('menuitem', { name: '克隆面板' }).click()
    await expect(charts(page)).toHaveCount(2)
    await chart(page).getByRole('button', { name: '回放', exact: true }).click()
    await expect(replayBar(page)).toBeVisible()
    await replayBar(page).getByRole('button', { name: '选择日期…' }).click()
    const dialog = page.getByRole('dialog', { name: '选择回放起点' })
    await fillDateTime(dialog, '回放起点的日期', '2026-10-07')
    await fillDateTime(dialog, '回放起点的时刻', '12:34')
    await dialog.getByRole('button', { name: '从这里开始' }).click()
    await expect(replayBar(page).locator('.kc-replay-state [role="status"]')).toHaveText('已暂停')
    await expect(chart(page).getByRole('group', { name: /图表$/ })).toContainText('2026-10-07')
  })

  await test.step('2. 在回放图上下单，成交只进回放账户', async () => {
    // 点在格子上让它成为聚焦的格子（工具条上的按钮会抢点击，所以直接发按下事件）。
    await page.getByRole('region', { name: /^自选/ }).dispatchEvent('pointerdown')
    await addPanel(page, '终端', '下单面板')
    await page.getByRole('tab', { name: /^市场深度/ }).click()
    await addPanel(page, '量化', '回放交易')
    await replayDesk().getByRole('button', { name: '开始回放交易' }).click()
    await expect(replayDesk()).toContainText('初始资金')
    const account = await page.evaluate(() => (window.agent!.ledger.read({ kind: 'accounts' }) as { id: string }[])[0]!.id)
    const request = { account, instrument: 'SIM1USDT-PERP.SIM', side: 'buy', type: 'market', qty: '0.01' } as const
    const lock = page.getByRole('button', { name: '交易锁' })
    await lock.click()
    await expect(lock).toHaveAttribute('aria-pressed', 'true')
    expect(
      await page.evaluate(
        async (r) => (await window.agent!.execution.submit(r)) as { ok: boolean; code?: string },
        request,
      ),
    ).toMatchObject({ ok: false, code: 'locked' })
    expect(await page.evaluate((r) => window.panelHarness.execution.place(r), request)).toMatchObject({
      ok: false,
      code: 'locked',
    })
    expect(await page.evaluate((id) => window.agent!.execution.orders({ account: id }), account)).toEqual([])
    await lock.click()
    await expect(lock).toHaveAttribute('aria-pressed', 'false')
    await ticket().getByLabel('数量', { exact: true }).fill('0.01')
    await ticket()
      .getByRole('button', { name: /^买入 SIM1/ })
      .click()
    await page
      .getByRole('dialog', { name: /^确认买入/ })
      .getByRole('button', { name: '买入', exact: true })
      .click()
    await expect(ticket()).toContainText('已提交：买 0.01')
    await page.getByRole('tab', { name: /^订单/ }).click()
    const orders = page.getByRole('region', { name: /^订单/ }).getByRole('grid')
    const rows = orders.getByRole('row').filter({ has: page.getByRole('gridcell') })
    await expect(rows).toHaveCount(2)
    const states = await Promise.all(
      (await rows.all()).map(async (row) => (await row.getByRole('gridcell').allInnerTexts())[0].trim()),
    )
    expect(states.sort()).toEqual(['已拒绝', '挂单'])
    expect(await page.evaluate((id) => window.agent!.execution.orders({ account: id }), account)).toHaveLength(1)
    await page.getByRole('tab', { name: /^回放交易/ }).click()
    // 回放往前走一点，市价单成交，回放交易面板头上出现持仓。
    await replayBar(page)
      .getByRole('button', { name: /^播放/ })
      .click()
    await setTime(page, lane, FIXED_TIME + 30_000)
    await expect(replayDesk()).toContainText('0.01', { timeout: 30_000 })
    // 概览的笔数那格：头部写着仓位多 0.01，这一格写明数的是已平仓（0 笔），并另写一行未平仓，两处不再对不上（#1680）
    const trades = replayDesk().locator('[data-card="trades"]')
    await expect(trades).toContainText('已平仓 多 0 / 空 0')
    await expect(trades).toContainText('未平仓：多 0.01')
    // 净值对基准（#2710）：日收盘取到了（回放还没走过收盘，没有定版点），持仓按回放最新价估了一个未定版的点；回合表还没有平仓
    const nav = replayDesk().getByRole('region', { name: '净值对基准' })
    await expect(nav).toContainText('还没有收盘定版的交易日')
    await expect(nav).toContainText('未定版：当日还没收盘')
    await expect(replayDesk().getByRole('region', { name: '回合' })).toContainText('还没有平仓')
  })

  await test.step('3. 同时开着的实时图不受影响，账户里没有这笔', async () => {
    const live = charts(page).nth(1)
    await expect(live.getByRole('group', { name: /图表$/ })).toContainText('2026-10-08')
    // 仓位表里这笔只有一行，账户标着「回放账户」（不是实盘）；跳回实时以后也还是只在回放账户里。
    await page.getByRole('tab', { name: /^仓位/ }).click()
    const row = page.getByRole('region', { name: /^仓位/ }).getByRole('row', { name: /SIM1USDT\.P.*0\.01/ })
    await expect(row).toHaveCount(1)
    await expect(row.getByTitle('回放账户，用历史行情撮合，不是实盘')).toBeVisible()
    await replayBar(page).getByRole('button', { name: '跳回实时' }).click()
    await expect(replayBar(page)).toHaveCount(0)
    // 回放交易随之结束，结果里写着这笔还没平的多单（只在回放账户里）。
    const result = page.getByRole('dialog', { name: '回放交易结果' })
    await expect(result).toContainText('多 0.01')
    await result.getByRole('button', { name: '关闭回放交易结果' }).click()
    await expect(row).toHaveCount(1)
    await expect(row.getByTitle('回放账户，用历史行情撮合，不是实盘')).toBeVisible()
  })

  await test.step('4. 训练场练一局，结束看得到成绩', async () => {
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('menuitem', { name: '帮助' }).click()
    await page.getByRole('menuitem', { name: /^训练场/ }).click()
    await expect(page.getByRole('note')).toContainText('合成行情')
    await page.getByRole('button', { name: '开始一轮 · 10 题' }).click()
    // 每题都买进再按 4 倍速走到结束（训练页的行情在页内合成，不碰工作台的账户），十题走完看结算。
    await page.getByRole('group', { name: '速度' }).getByRole('button', { name: '4×' }).click()
    for (let question = 1; question <= 10; question++) {
      await expect(page.getByText(`第 ${question} / 10 题`)).toBeVisible()
      await page.getByRole('button', { name: /^开始走/ }).click()
      const next = page.getByRole('button', { name: /^(下一题|查看结算)/ })
      await expect(next).toBeVisible({ timeout: 30_000 })
      await next.click()
    }
    await expect(page.getByText('累计 R 曲线')).toBeVisible()
    await expect(page.getByText('等级分').first()).toBeVisible()
    await expect(page.getByRole('button', { name: '再来一轮' })).toBeVisible()
  })
})

test('J09 下单面板空态的「开始回放」：切到图表、进回放选起点，不用自己去找回放钮', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  // 下单面板加在自选那一格（首屏不带），没有能下单的账户时空态给「连接交易账户」，「开始回放」是旁边的次要入口。
  // 点在格子上让它成为聚焦的格子（工具条上的按钮会抢点击，所以直接发按下事件）。
  await page.getByRole('region', { name: /^自选/ }).dispatchEvent('pointerdown')
  await addPanel(page, '终端', '下单面板')
  const ticket = page.getByRole('region', { name: /^下单面板/ })
  await expect(ticket.getByRole('heading', { name: '没有能下单的账户' })).toBeVisible()
  await expect(replayBar(page)).toHaveCount(0)

  await ticket.getByRole('button', { name: '开始回放' }).click()
  // 回放条出现在图表上，等着点一根 K 线作为起点。
  await expect(replayBar(page)).toBeVisible()
  await expect(replayBar(page)).toContainText('选择起点')
})
