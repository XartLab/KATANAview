// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, openPanel, setTime } from './support'

// 仓位簿的平仓、反手、全平（#349 第 1 个 PR）：真页面里，手工账户「主账户」持有 SIM1 一手，回放账户「回放账户」经 Gateway 市价买进 0.01、
// 另挂一张买 0.02 的限价单（价格远在现价下面，不会成交）。行尾的 ✕、右键菜单、确认框、一键交易、交易锁、手工账户的补录成交，
// 都按用户看到的断言，下了单看台账里真的出现的委托。

const HOUR = 3_600_000
const START = FIXED_TIME - HOUR
const DAY = Date.UTC(2026, 9, 7)
const REPLAY = 'SIM1USDT-PERP.SIM'

async function seed(page: Page) {
  await page.evaluate(
    async ({ spec, time }) => {
      const h = window.panelHarness
      const made = (await h.ledgerAction({ type: 'account.create', name: '主账户', currency: 'USDT' })) as {
        id: string
      }
      await h.ledgerAction({ type: 'instrument.upsert', spec })
      await h.ledgerAction({
        type: 'trade.add',
        account: made.id,
        trades: [{ instrument: spec.ref, side: 'buy', qty: '1', price: '100', time }],
      })
    },
    {
      spec: {
        ref: SIM1,
        kind: 'linear' as const,
        base: 'SIM1',
        quote: 'USDT',
        tickSize: '0.1',
        contractSize: '1',
        qtyStep: '0.001',
      },
      time: DAY,
    },
  )
  await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), START)
  const account = await page.evaluate(async (instrument) => {
    const opened = await window.panelHarness.execution.openReplayAccount({
      name: '回放账户',
      instrument,
      currency: 'USDT',
      initialCash: '10000',
    })
    if (!opened.ok) throw new Error(opened.message)
    return opened.id!
  }, REPLAY)
  await page.evaluate(
    ([id, instrument]) =>
      window.panelHarness.execution.place({ account: id, instrument, side: 'buy', type: 'market', qty: '0.01' }),
    [account, REPLAY],
  )
  await setTime(page, FIXED_TIME + 24_000)
  await expect
    .poll(
      () => page.evaluate((id) => (window.agent!.execution.positions(id) as { qty: string }[])[0]?.qty ?? '0', account),
      { timeout: 30_000 },
    )
    .toBe('0.01')
  const prints = await page.evaluate(
    ([symbol, start]) =>
      window.panelHarness.simTrades(symbol as string, (start as number) + 1, (start as number) + 300_000),
    [SIM1, START] as const,
  )
  const far = (Math.round(prints[0].price * 0.8 * 10) / 10).toFixed(1)
  const placed = await page.evaluate(
    ([id, instrument, price]) =>
      window.panelHarness.execution.place({ account: id, instrument, side: 'buy', type: 'limit', qty: '0.02', price }),
    [account, REPLAY, far],
  )
  expect(placed).toMatchObject({ ok: true })
  return account
}

type OrderRow = { accountId: string; side: string; type: string; state: string; qty: string }
const orders = (page: Page) =>
  page.evaluate(async () => (await window.panelHarness.ledgerQuery({ kind: 'orders' })) as OrderRow[])
const sells = async (page: Page) =>
  (await orders(page)).filter((order) => order.side === 'sell' && order.type === 'market')

const tree = (page: Page) => page.getByRole('treegrid')
const rows = (page: Page) =>
  tree(page)
    .getByRole('row')
    .filter({ has: page.getByRole('gridcell') })
const closeBtn = (row: Locator) => row.getByRole('button', { name: /^平[^仓]*仓/ })
const dialog = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name })
const pickView = (page: Page, view: string) =>
  page.getByRole('group', { name: '视角' }).getByRole('button', { name: view, exact: true }).click()

async function open(page: Page, settings: Record<string, unknown> = {}, settingsWindow = false) {
  await openPanel(page, {
    kind: 'positions',
    symbol: null,
    group: 'A',
    width: 1300,
    height: 380,
    settings,
    settingsWindow,
  })
  const account = await seed(page)
  await expect(page.getByRole('group', { name: '视角' })).toBeVisible()
  // 品种×账户：默认全展开，行 0 是分组，1 是手工账户，2 是回放账户
  await pickView(page, '品种×账户')
  await expect(rows(page)).toHaveCount(3)
  return account
}

test.describe('仓位簿的平仓', () => {
  test('position-close-setting: 右键「交易设置…」打开设置页，一键交易是全局开关；打开后 ✕ 不再确认', async ({
    page,
  }) => {
    const account = await open(page, {}, true)
    await rows(page).nth(2).click({ button: 'right' })
    await page.getByRole('menuitem', { name: '交易设置…' }).click()
    const toggle = page.locator('.kc-setwin').getByRole('switch', { name: '一键交易' })
    await expect(toggle).toBeVisible()
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect(toggle).toBeChecked()
    // 确定才留着（Esc 是取消，会把一键交易改回关）。
    await page.locator('.kc-setwin').getByRole('button', { name: '确定' }).click()
    await expect(page.locator('.kc-setwin')).toHaveCount(0)
    await closeBtn(rows(page).nth(2)).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // 不弹确认，直接提交：等用户看到的提交回执再查台账（下单是异步的，点完立刻查会早于委托落账）。
    await expect(page.getByRole('status').filter({ hasText: '平仓单已提交' })).toBeVisible()
    expect(await sells(page)).toMatchObject([{ accountId: account, qty: '0.01' }])
  })

  test('position-close-replay-price: 回放账户在仓位簿里的浮盈与平仓确认框写的是同一个数，位数照品种与币种（#336；换价源的反证在单测里）', async ({
    page,
  }) => {
    await open(page)
    const replay = rows(page).nth(2)
    const cellTexts = await replay.getByRole('gridcell').allInnerTexts()
    const rowPnl = cellTexts[5].replace(/\s*估算$/, '')
    // 位数是看得见的：浮盈按 USDT 的 2 位，数量按步长 0.001 的 3 位
    expect(rowPnl).toMatch(/^[+−]?[\d,]+\.\d{2}$/)
    expect(cellTexts[1]).toBe('0.010')
    await closeBtn(replay).click()
    const confirm = dialog(page, '平仓')
    await expect(confirm).toBeVisible()
    // 确认框里正数带 +，仓位簿的格子不带
    await expect(confirm).toContainText(`约 ${/^[+−]/.test(rowPnl) ? rowPnl : `+${rowPnl}`} USDT（估算）`)
  })

  test('position-close-row: 回放账户行尾的 ✕：先弹确认，写清平什么、同时撤几张挂单；确认后台账里出现市价卖单，成交后这一行消失', async ({
    page,
  }) => {
    const account = await open(page)
    const replay = rows(page).nth(2)
    await expect(closeBtn(replay)).toBeVisible()
    // 行尾只有 ✕：止盈止损没做好，SL/TP 两列和 ✎ 都不出现（#349 第 3 个 PR 一起出）
    await expect(replay.getByRole('button', { name: /^保护仓位/ })).toHaveCount(0)
    await expect(page.getByRole('columnheader', { name: /SL\/TP/ })).toHaveCount(0)
    await expect(closeBtn(replay)).toHaveAttribute('aria-disabled', 'false')
    // ✕ 看得清：22px 的点击区、有颜色；悬停有底
    const box = await closeBtn(replay).boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(22)
    await closeBtn(replay).hover()
    await expect(closeBtn(replay)).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await closeBtn(replay).click()
    const confirm = dialog(page, '平仓')
    await expect(confirm).toBeVisible()
    // 照 TradingView：一行摘要「品种 · 多 数量 @ 均价」，下面灰字账户名（和会一起撤的挂单），再下面估算盈亏
    await expect(confirm).toContainText(/SIM1USDT\.P · 多 0\.010 @ /)
    await expect(confirm).toContainText('回放账户 · 同时撤 1 张挂单')
    await expect(confirm).toContainText(/约 [+−]?[\d,.]+ USDT（估算）/)
    // 标题前没有状态灯；取消、平仓并排在右下角，平仓是主按钮
    await expect(confirm.getByRole('img', { name: /状态/ })).toHaveCount(0)
    const cancelBox = (await confirm.getByRole('button', { name: '取消' }).boundingBox())!
    const okBox = (await confirm.getByRole('button', { name: '平仓', exact: true }).boundingBox())!
    expect(okBox.x).toBeGreaterThan(cancelBox.x)
    expect(Math.abs(okBox.y - cancelBox.y)).toBeLessThan(2)
    expect((await confirm.boundingBox())!.width).toBeLessThanOrEqual(420)
    await expect(confirm.getByRole('button', { name: '平仓', exact: true })).toHaveClass(/pri/)
    // 点叶行上的按钮不换图
    expect(await page.evaluate(() => window.panelHarness.actions.filter((a) => a.type === 'symbol'))).toEqual([])
    // 没确认之前什么也没下
    expect(await sells(page)).toHaveLength(0)
    await confirm.getByRole('button', { name: '平仓', exact: true }).click()
    await expect(confirm).toBeHidden()
    expect(await sells(page)).toMatchObject([{ accountId: account, qty: '0.01', state: 'working' }])
    // 限价单被撤
    expect((await orders(page)).filter((order) => order.type === 'limit')).toMatchObject([{ state: 'canceled' }])
    // 回放走到下一笔成交：这一行的仓位平了，行消失；手工账户的不动
    await setTime(page, FIXED_TIME + 60_000)
    await expect(rows(page)).toHaveCount(2)
    await expect(rows(page).nth(1)).toContainText('主账户')
  })

  test('position-close-partial: 勾「部分平仓」填数量：只下这一部分的反向市价单，不撤挂单；数量不合法时确认键灰着', async ({
    page,
  }) => {
    const account = await open(page)
    await closeBtn(rows(page).nth(2)).click()
    const confirm = dialog(page, '平仓')
    await confirm.getByRole('checkbox', { name: '部分平仓' }).click()
    const qty = confirm.getByRole('textbox', { name: '平仓数量' })
    await qty.fill('0.01')
    await expect(confirm).toContainText('要小于仓位')
    await expect(confirm.getByRole('button', { name: '平仓', exact: true })).toBeDisabled()
    await qty.fill('0.004')
    await expect(confirm.getByRole('button', { name: '平仓', exact: true })).toBeEnabled()
    await confirm.getByRole('button', { name: '平仓', exact: true }).click()
    await expect(confirm).toBeHidden()
    expect(await sells(page)).toMatchObject([{ accountId: account, qty: '0.004' }])
    expect((await orders(page)).filter((order) => order.type === 'limit')).toMatchObject([{ state: 'working' }])
  })

  test('position-close-cancel: 取消确认什么也不下；交易锁锁着（只许减仓）时平仓照常放行，反手被服务拒绝并写原因', async ({
    page,
  }) => {
    await open(page)
    const replay = rows(page).nth(2)
    await closeBtn(replay).click()
    await dialog(page, '平仓').getByRole('button', { name: '取消' }).click()
    await expect(dialog(page, '平仓')).toBeHidden()
    expect(await sells(page)).toHaveLength(0)

    await page.evaluate(() => window.panelHarness.execution.setLocked(true))
    // 反手会开出反向的仓：锁着时服务拒，框里写服务回的原因，什么也没下
    await replay.click({ button: 'right' })
    await page.getByRole('menuitem', { name: '反手', exact: true }).click()
    const reverse = dialog(page, /^反手 /)
    await expect(reverse).toContainText('交易已锁定：反手会增加敞口')
    await reverse.getByRole('button', { name: '反手', exact: true }).click()
    await expect(reverse).toContainText('交易已锁定，只许减仓')
    await reverse.getByRole('button', { name: '取消' }).click()
    expect(await sells(page)).toHaveLength(0)
    // 平仓是减仓：锁着照常放行，真的下出一张平仓单
    await closeBtn(replay).click()
    const confirm = dialog(page, '平仓')
    await expect(confirm).toContainText('交易已锁定：平仓、减仓照常放行')
    await expect(confirm.getByRole('button', { name: '平仓', exact: true })).toBeEnabled()
    await confirm.getByRole('button', { name: '平仓', exact: true }).click()
    await expect(confirm).toBeHidden()
    expect(await sells(page)).toHaveLength(1)
  })

  test('position-close-ledger: 手工账户的行：不下单，打开补录成交，预填反方向、同数量、品种和账户', async ({
    page,
  }) => {
    await open(page)
    await closeBtn(rows(page).nth(1)).click()
    const form = dialog(page, '补录成交')
    await expect(form).toBeVisible()
    await expect(form).toContainText('不下单')
    await expect(form.getByRole('button', { name: '卖出' })).toHaveAttribute('aria-pressed', 'true')
    await expect(form.getByLabel('数量')).toHaveValue('1')
    await expect(form.getByLabel('品种')).toHaveValue(SIM1)
    await expect(form.getByRole('combobox', { name: '账户' })).toContainText('主账户')
    // 价格要用户自己填；填了补录，手工账户的仓位就平了
    await form.getByLabel('价格').fill('101')
    await form.getByRole('button', { name: '补录', exact: true }).click()
    await expect(form).toBeHidden()
    await expect(rows(page)).toHaveCount(2)
    expect(await sells(page)).toHaveLength(0)
  })

  test('position-close-group: 分组行的 ✕ = 该组全平：能下单的回放账户平，手工账户列在「不会平」里；确认后只平回放账户', async ({
    page,
  }) => {
    const account = await open(page)
    await closeBtn(rows(page).first()).click()
    // 标题写实际会平的数量：两条仓位、只平 1 条
    const confirm = dialog(page, '平仓 1 个仓位')
    await expect(confirm.getByRole('list', { name: '要平的仓位' })).toContainText('回放账户')
    await expect(confirm.getByRole('group', { name: '不会平的仓位' })).toContainText(
      '主账户是手工记账的账户，不能下单，请在它那一行单独记一笔平仓。',
    )
    await confirm.getByRole('button', { name: '平仓', exact: true }).click()
    await expect(confirm).toBeHidden()
    expect(await sells(page)).toMatchObject([{ accountId: account, qty: '0.01' }])
  })

  test('position-close-menu: 右键：平仓… 与 反手…；反手下的是仓位两倍的反向市价单', async ({ page }) => {
    const account = await open(page)
    await rows(page).nth(2).click({ button: 'right' })
    // 照 TradingView 右键：持仓操作在前，然后是「在图上打开」「交易设置…」，表格工具垫底；没做好的项（保护持仓、新建订单）不出现
    await expect(page.getByRole('menuitem', { name: /保护仓位|新建订单/ })).toHaveCount(0)
    const labels = await page.getByRole('menuitem').evaluateAll((items) => items.map((item) => item.textContent ?? ''))
    const order = ['平仓', '反手', '在图上打开', '交易设置…', '复制', '导出 CSV…', '重置列', '展开全部', '折叠全部']
    const at = order.map((label) => labels.findIndex((text) => text.startsWith(label)))
    expect(at.every((index) => index >= 0)).toBe(true)
    expect([...at].sort((x, y) => x - y)).toEqual(at)
    expect((await page.getByRole('menu').boundingBox())!.width).toBeLessThan(300)
    await expect(page.getByRole('menuitem', { name: '平仓', exact: true })).toBeEnabled()
    await page.getByRole('menuitem', { name: '反手', exact: true }).click()
    const confirm = dialog(page, /^反手 /)
    // 反手框只有一句确认，没有清单和勾选
    await expect(confirm).toContainText('确定要反手 回放账户 的 SIM1USDT.P 仓位吗？')
    await expect(confirm.getByRole('checkbox')).toHaveCount(0)
    await confirm.getByRole('button', { name: '反手', exact: true }).click()
    await expect(confirm).toBeHidden()
    expect(await sells(page)).toMatchObject([{ accountId: account, qty: '0.02' }])
  })

  test('position-close-instant: 设置里「一键交易」打开后不弹确认，直接下，行上方写「已提交」；被锁拒时写原因', async ({
    page,
  }) => {
    const account = await open(page)
    await page.evaluate(() => window.panelHarness.setOneTap(true))
    await closeBtn(rows(page).nth(2)).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('.kc-pb-notice')).toContainText('平仓单已提交')
    expect(await sells(page)).toMatchObject([{ accountId: account, qty: '0.01' }])
    await page.evaluate(() => window.panelHarness.execution.setLocked(true))
    await rows(page).nth(1).click({ button: 'right' })
    await page.getByRole('menuitem', { name: '平仓', exact: true }).click()
    // 手工账户走补录成交，不受锁管（它不下单）
    await expect(dialog(page, '补录成交')).toBeVisible()
  })
})
