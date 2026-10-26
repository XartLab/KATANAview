// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, expectPanel, openPanel, setTime } from './support'

// 再平衡台（#337，RebalanceDesk 卡）：真页面里两个手工账户「主账户」「副账户」都是 USDT，
// 主账户持有 SIM1 1 个、SIM2 10 个，副账户持有 SIM1 0.5 个。在途要有挂单：挂单只由适配器写，手工账户里没有，
// 所以在途那条用回放账户（经 Gateway 市价买进 0.01、另挂一张买 0.02 的限价单，价格远在现价下面）单独测；目标组合的账户不混实盘与回放。
// SIM1、SIM2 在台账里按现货记（模拟行情的品种是永续，永续是名义值，再平衡台不参与）。
// 五个数、New Delta、交易清单、阈值内折叠、手填目标、没有执行按钮，都按用户看到的断言。价格是模拟行情的时间函数，
// 所以断言数字之间的关系（New Delta = Target − Projected、在途不重复生成交易、当前权重与仓位簿一致），不写死具体数值。

const SIM2 = 'SIM2USDT.P@sim'
const DAY = Date.UTC(2026, 9, 7)
const START = FIXED_TIME - 3_600_000

const spec = (ref: string, base: string) => ({
  ref,
  kind: 'spot' as const,
  base,
  quote: 'USDT',
  tickSize: '0.01',
  contractSize: '1',
  qtyStep: '0.001',
})

async function seed(page: Page, mode: 'weights' | 'qty' = 'weights') {
  const ids = await page.evaluate(
    async ({ specs, time, sim1, sim2 }) => {
      const h = window.panelHarness
      const a = (await h.ledgerAction({ type: 'account.create', name: '主账户', currency: 'USDT' })) as { id: string }
      const b = (await h.ledgerAction({ type: 'account.create', name: '副账户', currency: 'USDT' })) as { id: string }
      for (const item of specs) await h.ledgerAction({ type: 'instrument.upsert', spec: item })
      await h.ledgerAction({
        type: 'trade.add',
        account: a.id,
        trades: [
          { instrument: sim1, side: 'buy', qty: '1', price: '100', time },
          { instrument: sim2, side: 'buy', qty: '10', price: '100', time },
        ],
      })
      await h.ledgerAction({
        type: 'trade.add',
        account: b.id,
        trades: [{ instrument: sim1, side: 'buy', qty: '0.5', price: '100', time }],
      })
      return [a.id, b.id]
    },
    { specs: [spec(SIM1, 'SIM1'), spec(SIM2, 'SIM2')], time: DAY, sim1: SIM1, sim2: SIM2 },
  )
  const made = await page.evaluate(
    (args) => window.panelHarness.target({ type: 'create', name: '核心', accountIds: args.ids, mode: args.mode }),
    { ids, mode },
  )
  expect(made.ok).toBe(true)
  return { ids, target: (made as { id: string }).id }
}

const setItem = (page: Page, id: string, instrument: string, value: string) =>
  page.evaluate((args) => window.panelHarness.target({ type: 'setItem', ...args }), { id, instrument, value })

const tree = (page: Page, pane = '#pane') => page.locator(pane).getByRole('treegrid')
const rows = (page: Page, pane = '#pane') =>
  tree(page, pane)
    .getByRole('row')
    .filter({ has: page.getByRole('gridcell') })
const rowOf = (page: Page, text: string) => rows(page).filter({ hasText: text })
const clean = (texts: string[]) => texts.map((text) => text.replace(/\s+/g, ' ').trim())
const cells = async (row: Locator) => clean(await row.getByRole('gridcell').allInnerTexts())
const num = (text: string) => Number(text.replace(/[^\d.-]/g, '').replace(/^-$/, '0'))
// 列：0 代码 · 名称，1 双条，2 Actual，3 In-flight，4 Projected，5 目标数量，6 Target，7 New Delta，8 漂移，9 交易清单
const COL = {
  name: 0,
  bars: 1,
  actual: 2,
  inflight: 3,
  projected: 4,
  targetQty: 5,
  target: 6,
  delta: 7,
  drift: 8,
  trade: 9,
}
const minus = (text: string) => text.replace('−', '-')

test.describe('再平衡台', () => {
  test('rebalance-desk-five-numbers: 五个数同时可见；New Delta = Target − Projected；交易清单一行一句，按持仓分给两个账户', async ({
    page,
  }) => {
    await openPanel(page, { kind: 'rebalanceDesk', symbol: null, group: 'A', width: 1500, height: 420 })
    const { target } = await seed(page)
    await setItem(page, target, SIM1, '50')
    await setItem(page, target, SIM2, '50')
    await expect(tree(page)).toHaveAccessibleName(/再平衡台 · 核心/)
    // SIM1、SIM2 两行加底部的现金行
    await expect(rows(page)).toHaveCount(3)
    await expect(rows(page).last()).toContainText('现金')

    // 表头：Projected 和 Target 之间是「目标数量」，每一列都有名字
    const heads = clean(await tree(page).getByRole('columnheader').allInnerTexts()).map((text) =>
      text.replace(/\s*[▲▼]$/, ''),
    )
    expect(heads.slice(2, 8)).toEqual(['Actual', 'In-flight', 'Projected', '目标数量', 'Target', 'New Delta'])

    const sim1 = await cells(rowOf(page, 'SIM1USDT'))
    // 实际 1 + 0.5；手工账户没有在途挂单：在途格空，Projected 等于 Actual
    expect([sim1[COL.actual], sim1[COL.inflight], sim1[COL.projected]]).toEqual(['1.500', '', '1.500'])
    // 目标数量有自己的一列（权重模式：Target 是百分数输入框）；数量都按步长 0.001 写 3 位，所以差在 0.001 以内
    const targetQty = num(sim1[COL.targetQty])
    const delta = num(minus(sim1[COL.delta]))
    expect(Math.abs(delta - (targetQty - 1.5))).toBeLessThan(0.0011)

    // 目标 50%，现在 SIM1 远超配：卖。数量 = |New Delta| 向零取整到 0.001，两个账户按各自持仓分
    const sentence = sim1[COL.trade]
    expect(sentence).toMatch(/^卖 [\d,]+\.\d{3} @ [\d,.]+ · A [\d,]+\.\d{3} · B [\d,]+\.\d{3} · 整手$/)
    const [, sold, , a, b] = sentence
      .match(/^卖 ([\d,.]+) @ ([\d,.]+) · A ([\d,.]+) · B ([\d,.]+)/)!
      .map((part, index) => (index === 0 ? part : num(part)))
    expect(sold as number).toBeLessThanOrEqual(Math.abs(delta) + 1e-9)
    expect(sold as number).toBeGreaterThanOrEqual(Math.abs(delta) - 0.001 - 1e-9)
    expect((a as number) + (b as number)).toBeCloseTo(sold as number, 6)
    // 主账户 1 : 副账户 0.5 的比例
    expect((a as number) / (b as number)).toBeGreaterThan(1.5)
    expect((a as number) / (b as number)).toBeLessThan(2.5)

    // SIM2 远低配：买，只有主账户持有
    const sim2 = await cells(rowOf(page, 'SIM2USDT'))
    expect(sim2[COL.trade]).toMatch(/^买 [\d,]+\.\d{3} @ [\d,.]+ · A · 整手$/)
    expect(sim2[COL.inflight]).toBe('')
    expect(sim2[COL.actual]).toBe('10.000')

    // 漂移超阈值的行是 amber（只有两档颜色，不做红绿）
    const amber = await rowOf(page, 'SIM1USDT')
      .locator('.kc-rb-over')
      .evaluate((el) => getComputedStyle(el).color)
    expect(amber).toBe('rgb(255, 192, 58)')
    // 双条：下条目标是空心框（有边框、没有填充）
    const hollow = await rowOf(page, 'SIM1USDT')
      .locator('.kc-rb-hollow')
      .evaluate((el) => {
        const style = getComputedStyle(el)
        return [style.borderTopWidth, style.backgroundColor, el.getBoundingClientRect().width > 0]
      })
    expect(hollow).toEqual(['1px', 'rgba(0, 0, 0, 0)', true])

    // 页脚：笔数 · 账户数 · 换手率 · 费用估（没有费率表：写清来源缺失，不编数）· 再平衡后最大漂移 · 生成篓子（不可点）
    const foot = page.locator('.kc-pb-foot')
    await expect(foot).toContainText('2 笔')
    await expect(foot).toContainText('2 个账户')
    await expect(foot).toContainText('换手')
    await expect(foot).toContainText('费用估 —')
    await expect(foot).toContainText('再平衡后最大漂移')
    await expect(foot).toContainText('费率未接入')
    await expect(page.getByRole('button', { name: /生成篓子/ })).toBeDisabled()
    // 这里没有执行按钮
    for (const name of [/下单/, /提交/, /执行/, /确认/])
      await expect(page.locator('#pane').getByRole('button', { name })).toHaveCount(0)
  })

  test('rebalance-desk-consistent: 当前权重与仓位簿一致（同一个聚合器）；权重合计 100%', async ({ page }) => {
    await openPanel(page, {
      kind: 'rebalanceDesk',
      symbol: null,
      group: 'A',
      width: 1500,
      height: 300,
      peer: { kind: 'positions', symbol: null, settings: { view: 'symbol' } },
    })
    const { target } = await seed(page)
    await setItem(page, target, SIM1, '50')
    await expect(rows(page)).toHaveCount(3)
    await expect(rows(page, '#pane2')).toHaveCount(2)
    let total = 0
    for (const code of ['SIM1USDT', 'SIM2USDT']) {
      const book = await cells(rows(page, '#pane2').filter({ hasText: code }))
      const desk = rowOf(page, code).getByRole('gridcell').nth(COL.bars).locator('..')
      const title = await rowOf(page, code).getByRole('gridcell').nth(COL.bars).getAttribute('title')
      void desk
      const weight = num(title!.match(/当前 ([\d.]+)%/)![1])
      expect(`${weight.toFixed(1)}%`).toBe(book[7])
      total += weight
    }
    expect(total).toBeGreaterThan(99.8)
    expect(total).toBeLessThan(100.2)
  })

  test('rebalance-desk-fold: 阈值内的行折叠成「n 项阈值内」，点开展开，不交易', async ({ page }) => {
    await openPanel(page, {
      kind: 'rebalanceDesk',
      symbol: null,
      group: 'A',
      width: 1500,
      height: 420,
      settings: { threshold: 50 },
    })
    const { target } = await seed(page)
    await setItem(page, target, SIM1, '50')
    await setItem(page, target, SIM2, '50')
    // 阈值 50 个百分点：两行都在阈值内。折叠行 + 现金行
    await expect(rows(page)).toHaveCount(2)
    const fold = rows(page).first()
    await expect(fold).toContainText('2 项阈值内')
    await expect(fold).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('.kc-pb-foot')).toContainText('0 笔')
    await fold.click()
    await expect(rows(page)).toHaveCount(4)
    await expect(fold).toHaveAttribute('aria-expanded', 'true')
    expect((await cells(rows(page).nth(1)))[COL.trade]).toBe('阈值内 · 不交易')
    // 漂移在阈值内不上色
    expect(await rows(page).nth(1).locator('.kc-rb-over').count()).toBe(0)
  })

  test('rebalance-desk-edit: 在 Target 列敲目标：回车提交、合计超过 100% 拒绝并说原因、写空去掉这一项', async ({
    page,
  }) => {
    await openPanel(page, { kind: 'rebalanceDesk', symbol: null, group: 'A', width: 1500, height: 420 })
    const { target } = await seed(page)
    await setItem(page, target, SIM1, '50')
    await setItem(page, target, SIM2, '30')
    const input = (code: string) => page.getByRole('textbox', { name: `${code} 目标权重` })
    // 现金行 = 100% − 合计目标
    await expect(rows(page).last()).toContainText('20.0%')
    await input('SIM2USDT.P').fill('40')
    await input('SIM2USDT.P').press('Enter')
    await expect.poll(() => page.evaluate(() => window.panelHarness.targets()[0].items[1].value)).toBe('40')
    await expect(rows(page).last()).toContainText('10.0%')
    // 50 + 80 超过 100：拒绝，输入框标错，目标不变
    await input('SIM2USDT.P').fill('80')
    await input('SIM2USDT.P').press('Enter')
    await expect(input('SIM2USDT.P')).toHaveAttribute('aria-invalid', 'true')
    expect(await page.evaluate(() => window.panelHarness.targets()[0].items[1].value)).toBe('40')
    // Esc 放弃
    await input('SIM2USDT.P').press('Escape')
    await expect(input('SIM2USDT.P')).toHaveValue('40')
    // 写空：去掉这一项，持有但没设目标的行不动它
    await input('SIM2USDT.P').fill('')
    await input('SIM2USDT.P').press('Enter')
    await expect.poll(() => page.evaluate(() => window.panelHarness.targets()[0].items.length)).toBe(1)
    await expect(rowOf(page, 'SIM2USDT')).toContainText('未设目标')
    expect((await cells(rowOf(page, 'SIM2USDT')))[COL.trade]).toBe('')
  })

  test('rebalance-desk-qty: 目标数量模式：目标 2.4、实际 1.5：买 0.9，按持仓 2 : 1 分给两个账户；模式在有目标项时不能换', async ({
    page,
  }) => {
    await openPanel(page, { kind: 'rebalanceDesk', symbol: null, group: 'A', width: 1500, height: 420 })
    const { target } = await seed(page, 'qty')
    await setItem(page, target, SIM1, '2.4')
    const row = await cells(rowOf(page, 'SIM1USDT'))
    expect([row[COL.actual], row[COL.inflight], row[COL.projected], row[COL.delta]]).toEqual([
      '1.500',
      '',
      '1.500',
      '+0.900',
    ])
    expect(row[COL.trade]).toMatch(/^买 0\.900 @ [\d,.]+ · A 0\.600 · B 0\.300 · 整手$/)
    // 换模式会清空目标项：有目标项时选不了另一个模式
    await expect(page.getByRole('group', { name: '模式' }).getByRole('button', { name: '目标权重' })).toBeDisabled()
  })

  test('rebalance-desk-inflight: 在途单不重复生成交易：Projected = Actual + In-flight，New Delta 只补差额', async ({
    page,
  }) => {
    await openPanel(page, { kind: 'rebalanceDesk', symbol: null, group: 'A', width: 1500, height: 380 })
    // 回放账户：先把 SIM1 记成现货（Gateway 开户时用台账里已有的规格），市价买 0.01，再挂一张买 0.02 的限价单
    await page.evaluate(
      (item) => window.panelHarness.ledgerAction({ type: 'instrument.upsert', spec: item }),
      spec(SIM1, 'SIM1'),
    )
    await page.evaluate((start) => window.panelHarness.replay(start, 10, 'harness', 'all'), START)
    const account = await page.evaluate(async () => {
      const opened = await window.panelHarness.execution.openReplayAccount({
        name: '回放账户',
        instrument: 'SIM1USDT.P@sim',
        currency: 'USDT',
        initialCash: '10000',
        commissionRate: '0.0004',
      })
      if (!opened.ok) throw new Error(opened.message)
      return opened.id!
    })
    await page.evaluate(
      (id) =>
        window.panelHarness.execution.place({
          account: id,
          instrument: 'SIM1USDT.P@sim',
          side: 'buy',
          type: 'market',
          qty: '0.01',
        }),
      account,
    )
    await setTime(page, FIXED_TIME + 24_000)
    await expect
      .poll(
        () =>
          page.evaluate((id) => (window.agent!.execution.positions(id) as { qty: string }[])[0]?.qty ?? '0', account),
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
      ([id, price]) =>
        window.panelHarness.execution.place({
          account: id,
          instrument: 'SIM1USDT.P@sim',
          side: 'buy',
          type: 'limit',
          qty: '0.02',
          price,
        }),
      [account, far],
    )
    expect(placed).toMatchObject({ ok: true })
    const made = await page.evaluate(
      (id) => window.panelHarness.target({ type: 'create', name: '回放目标', accountIds: [id], mode: 'qty' }),
      account,
    )
    expect(made.ok).toBe(true)
    await setItem(page, (made as { id: string }).id, SIM1, '0.05')

    // 实际 0.01 · 在途 +0.02 · Projected 0.03：目标 0.05，只差 0.02（不是 0.04）
    const row = await cells(rowOf(page, 'SIM1USDT'))
    expect([row[COL.actual], row[COL.inflight], row[COL.projected], row[COL.delta]]).toEqual([
      '0.010',
      '+0.020',
      '0.030',
      '+0.020',
    ])
    expect(row[COL.trade]).toMatch(/^买 0\.020 @ [\d,.]+ · A · 整手$/)
    // 条上在途是虚线段
    const dashed = await rowOf(page, 'SIM1USDT')
      .locator('.kc-rb-flight')
      .evaluate((el) => getComputedStyle(el).outlineStyle)
    expect(dashed).toBe('dashed')
    // 目标改成 0.03：Projected 已经到位，不再生成交易（在途不重复下）
    await setItem(page, (made as { id: string }).id, SIM1, '0.03')
    await expect(rows(page).first()).toContainText('1 项阈值内')
    await expect(page.locator('.kc-pb-foot')).toContainText('0 笔')
  })

  test('rebalance-desk-drag: 拖空心条改目标权重：松手吸附 0.5%，其他行按比例缩放，锁住的行不动也不能拖', async ({
    page,
  }) => {
    await openPanel(page, { kind: 'rebalanceDesk', symbol: null, group: 'A', width: 1500, height: 420 })
    // 窗口要放得下整张表：鼠标只能点到看得见的地方，点锁按钮时表不能为了露出它横向滚走
    await page.setViewportSize({ width: 1600, height: 480 })
    const { target } = await seed(page)
    await setItem(page, target, SIM1, '40')
    await setItem(page, target, SIM2, '30')
    const items = () =>
      page.evaluate(() =>
        Object.fromEntries(window.panelHarness.targets()[0].items.map((i) => [i.instrument, i.value])),
      )
    const track = (code: string) => rowOf(page, code).locator('.kc-rb-track').nth(1)
    // 空心条的宽度 ÷ 条宽 = 目标权重 ÷ 整条代表的权重：由此换算指针位置到权重
    const geometry = async (code: string) => {
      const box = (await track(code).boundingBox())!
      await expect
        .poll(async () => (await track(code).locator('.kc-rb-hollow').boundingBox())!.width)
        .toBeGreaterThan(1)
      const hollow = (await track(code).locator('.kc-rb-hollow').boundingBox())!
      return { box, full: (Number((await items())[code === 'SIM1USDT' ? SIM1 : SIM2]) * box.width) / hollow.width }
    }
    const first = await geometry('SIM1USDT')
    const y = first.box.y + first.box.height / 2
    const xAt = (g: typeof first, percent: number) => g.box.x + (percent / g.full) * g.box.width

    // 拖到约 61.7%：按下后空心框跟着指针，旁边浮出吸附后的权重；松手前台账里的目标没动
    await page.mouse.move(xAt(first, 40), y)
    await page.mouse.down()
    await page.mouse.move(xAt(first, 50), y, { steps: 4 })
    await page.mouse.move(xAt(first, 61.7), y, { steps: 4 })
    const live = await track('SIM1USDT').locator('.kc-rb-live').innerText()
    expect(live).toMatch(/^\d+(\.5)?%$/)
    expect(Math.abs(parseFloat(live) - 61.7)).toBeLessThan(1.6)
    expect((await items())[SIM1]).toBe('40')
    await page.mouse.up()
    // 松手提交：SIM1 吸附到 0.5 的倍数，合计 70 不变，SIM2 拿走剩下的
    await expect.poll(async () => (await items())[SIM1]).toBe(String(parseFloat(live)))
    const after = await items()
    expect(Number(after[SIM1]) % 0.5).toBe(0)
    expect(Number(after[SIM1]) + Number(after[SIM2])).toBeCloseTo(70, 6)
    expect(Number(after[SIM2])).toBeCloseTo(70 - Number(after[SIM1]), 2)
    // 输入框里的数跟着变，条也变（弹簧收住后宽度对得上新权重）
    await expect(page.getByRole('textbox', { name: 'SIM1USDT.P 目标权重' })).toHaveValue(after[SIM1])
    // 条也变：两行同一把尺，空心框宽度的比等于两个目标的比（弹簧收住以后）
    const hollowWidth = async (code: string) => (await track(code).locator('.kc-rb-hollow').boundingBox())!.width
    await expect
      .poll(async () => {
        const ratio = (await hollowWidth('SIM1USDT')) / (await hollowWidth('SIM2USDT'))
        return Math.abs(ratio / (Number(after[SIM1]) / Number(after[SIM2])) - 1) < 0.05
      })
      .toBe(true)

    // 锁住 SIM2：拖 SIM1 时它不动，它自己也拖不动
    await page.getByRole('button', { name: 'SIM2USDT.P 锁定目标' }).click()
    await expect(page.getByRole('button', { name: 'SIM2USDT.P 锁定目标' })).toHaveAttribute('aria-pressed', 'true')
    const before = (await items())[SIM2]
    // 锁住的行下条没有可拖的样子，悬停写原因
    expect(await track('SIM2USDT').evaluate((el) => el.classList.contains('is-drag'))).toBe(false)
    await expect(track('SIM2USDT')).toHaveAttribute('title', /锁住了/)
    // 提交、上锁以后行会重新排、重新量：位置用现在的
    const now = await geometry('SIM1USDT')
    const y2 = now.box.y + now.box.height / 2
    await page.mouse.move(xAt(now, Number(after[SIM1])), y2)
    await page.mouse.down()
    await page.mouse.move(xAt(now, 20), y2, { steps: 6 })
    await page.mouse.up()
    await expect.poll(async () => Number((await items())[SIM1])).toBeLessThan(Number(after[SIM1]))
    expect((await items())[SIM2]).toBe(before)
    // 锁住的行拖不动：按下不起拖（没有浮出的权重），目标不变
    const g2 = await geometry('SIM2USDT')
    await page.mouse.move(g2.box.x + 4, g2.box.y + g2.box.height / 2)
    await page.mouse.down()
    await page.mouse.move(g2.box.x + 40, g2.box.y + g2.box.height / 2, { steps: 3 })
    await expect(track('SIM2USDT').locator('.kc-rb-live')).toHaveCount(0)
    await page.mouse.up()
    expect((await items())[SIM2]).toBe(before)
  })

  test('rebalance-desk-chrome: 空态、新建目标组合、截图', async ({ page }) => {
    await openPanel(page, { kind: 'rebalanceDesk', symbol: null, group: 'A', width: 1500, height: 420 })
    // 有账户、没有目标组合：写清它是什么，给新建入口
    await page.evaluate(() =>
      window.panelHarness.ledgerAction({ type: 'account.create', name: '主账户', currency: 'USDT' }),
    )
    await expect(page.getByText('还没有目标组合')).toBeVisible()
    await page.getByRole('button', { name: '新建目标组合…' }).click()
    await page.getByRole('textbox', { name: '目标组合名字' }).fill('我的目标')
    await page.getByLabel('账户范围').click()
    await page.getByRole('option', { name: /主账户/ }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '新建', exact: true }).click()
    await expect
      .poll(() => page.evaluate(() => window.panelHarness.targets().map((entry) => entry.name)))
      .toEqual(['我的目标'])
    // 来源是手动；目标是计划，不是持仓
    await expect(page.getByText('手动', { exact: true })).toBeVisible()
    await expectPanel(page, 'rebalance-desk.png')
  })
})
