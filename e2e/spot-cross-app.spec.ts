// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { openConnections, openCryptoPaper, closeConnections } from './journeys/agent-kit'
import { chart, chartBar } from './journeys/app'
import { addPanelInDepthCell, connectSim, expect, openApp, openDefaultPerp, test } from './journeys/okx'

async function spotBook(page: Page) {
  await page.setViewportSize({ width: 1600, height: 1000 })
  await openApp(page)
  await openDefaultPerp(page)
  await connectSim(page)
  await chartBar(page)
    .getByRole('button', { name: /^品种：/ })
    .first()
    .click()
  await page.getByRole('textbox', { name: '搜索品种' }).fill('SIM3USDT')
  await page
    .getByRole('dialog', { name: '品种搜索' })
    .getByRole('button', { name: /^SIM3USDT 模拟 现货/ })
    .first()
    .click()
  await expect(chart(page).getByRole('group', { name: 'SIM3USDT 图表' })).toBeVisible()
  await addPanelInDepthCell(page, '订单簿')
  const slot = page.locator('.kc-pane-slot[data-panel-kind="orderBook"]')
  return slot
}

test(
  '订单簿 · 两个模拟现货盘口可以双向试算，不提交交易',
  { tag: ['@feature:合成兑换试算', '@feature:模拟智能路由', '@feature:独立场所流动性', '@feature:含费可执行报价'] },
  async ({ page, rig }) => {
    test.setTimeout(100000)
    const slot = await spotBook(page)
    const toggle = slot.getByRole('button', { name: '合成兑换试算' })
    const writes = () => rig.fake.account.writes().filter((row) => row.path.startsWith('/api/v5/trade')).length
    const before = writes()
    await toggle.click()
    const view = slot.getByRole('region', { name: '合成兑换试算' })
    const table = view.getByRole('table', { name: '两段兑换明细' })
    await expect(table).toBeVisible({ timeout: 15000 })
    const row = (text: string) => table.getByRole('row').filter({ hasText: text }).getByRole('cell')
    await expect(row('SIM3 → USDT').nth(3)).toHaveText('1')
    await expect(row('USDT → SIM4').nth(5)).not.toHaveText('0')
    const fee = view.getByRole('spinbutton', { name: '每段假设费用' })
    await fee.fill('5')
    await fee.press('Enter')
    await expect(row('SIM3 → USDT').nth(4)).not.toHaveText('0')
    if (process.env.SHOTS)
      await page.screenshot({ path: process.env.SHOTS + '/spot-cross.png', animations: 'disabled' })
    await view.getByRole('button', { name: '交换方向' }).click()
    const size = view.getByRole('textbox', { name: '换出数量' })
    await expect(size).toHaveValue('')
    await size.fill('1000')
    await expect(row('SIM4 → USDT').first()).toBeVisible()
    await expect(row('USDT → SIM3').nth(5)).not.toHaveText('0')
    await toggle.click()
    await expect(view).toHaveCount(0)
    const book = slot.getByRole('table', { name: '订单簿' })
    for (const side of ['ask', 'bid'])
      await expect(
        book
          .locator('[data-side="' + side + '"]')
          .getByRole('cell')
          .first(),
      ).toBeVisible()
    // data-ticks 只在点击下单时出现，关闭只读试算不得切换交易模式。
    await expect(book.locator('.kc-ob-row[data-ticks]')).toHaveCount(0)
    expect(writes()).toBe(before)
    await test.step('隔离模拟账户按场所报价，核对成交后可卖量和兑换回报', async () => {
      await slot.getByRole('button', { name: '模拟智能路由' }).click()
      const route = slot.getByRole('region', { name: '模拟智能路由' })
      const click = (name: string) => route.getByRole('button', { name, exact: true }).click()
      await click('开通隔离模拟场所')
      await expect(route.getByRole('checkbox')).toHaveCount(3)
      const requestQuote = route.locator('[data-action="route-quote"]')
      await expect(requestQuote).toHaveAccessibleName('获取可执行报价')
      await requestQuote.click()
      const quotes = route.getByRole('table', { name: '模拟场所报价' })
      await expect(quotes.getByRole('row').filter({ hasText: 'SOR · ' })).toHaveCount(3)
      await expect(quotes).toContainText('6 bp')
      await expect(quotes).toContainText('单独含费均价')
      await click('合并可用深度')
      const depth = route.getByRole('table', { name: '含费可用深度' })
      await expect(depth).toContainText('累计含费均价')
      await expect(depth).toContainText('SOR · USDT 3')
      const cumulative = depth.getByRole('button').last()
      const quantity = await cumulative.innerText()
      await cumulative.click()
      await expect(route.getByRole('textbox', { name: '路由数量' })).toHaveValue(quantity)
      await expect(route.locator('[data-action="route-fill"]')).toHaveCount(0)
      await route.getByRole('textbox', { name: '路由数量' }).fill('1')
      await requestQuote.click()
      await expect(route.getByRole('list', { name: '同量比价' })).toContainText('路由节省')
      await quotes
        .getByRole('button', { name: /SOR · / })
        .first()
        .click()
      await click('显示全部档位')
      await expect(route.getByRole('table', { name: '逐档路由' })).toContainText('SIM3USDT.SIM')
      await expect(route.getByRole('table', { name: '路由成交回报' })).toHaveCount(0)
      if (process.env.SHOTS)
        await page.screenshot({ path: process.env.SHOTS + '/smart-route.png', animations: 'disabled' })
      await click('确认模拟成交')
      const fills = route.getByRole('table', { name: '路由成交回报' })
      await expect(fills).toContainText('买入')
      const check = route.getByRole('table', { name: '报价与入账核对' })
      await expect(check).toContainText('已核平')
      await expect(check).not.toContainText('不符')
      await click('两段兑换')
      const qty = route.getByRole('textbox', { name: '路由数量' })
      await qty.fill('0.2')
      const min = route.getByRole('textbox', { name: '最低换入' })
      await min.fill('10000000')
      await click('获取可执行报价')
      await expect(route.getByText('低于最低换入量，未提交')).toBeVisible()
      await expect(route.locator('[data-action="route-fill"]')).toHaveCount(0)
      await min.fill('')
      await click('获取可执行报价')
      await expect(route.getByRole('table', { name: '逐档路由' })).toContainText('SIM4USDT.SIM')
      const paths = route.getByRole('table', { name: '同量换出路径' })
      await expect(paths).toContainText('最终换入')
      await expect(paths.getByText('已选', { exact: true })).toHaveCount(1)
      await click('确认模拟兑换')
      await expect(fills).toContainText('卖出')
      await expect(fills).toContainText('SIM4USDT.SIM')
      const swapRow = check.getByRole('row').filter({ hasText: 'SIM4USDT.SIM' }).first()
      await expect(swapRow).toContainText('已核平')
      await swapRow.getByRole('button', { name: '已核平' }).click()
      await expect(fills).not.toContainText('SIM3USDT.SIM')
      await expect(fills).toContainText('SIM4USDT.SIM')
      await click('全部回报')
      await expect(fills).toContainText('SIM3USDT.SIM')
      if (process.env.SHOTS)
        await page.screenshot({ path: process.env.SHOTS + '/smart-receipt.png', animations: 'disabled' })
      await click('卖出')
      await qty.fill('10')
      await click('仅选一个场所')
      await click('只接受全量')
      await click('获取可执行报价')
      await expect(route.getByText('未满足全量要求，未提交')).toBeVisible()
      await expect(route.locator('[data-action="route-fill"]')).toHaveCount(0)
      await click('只接受全量')
      await click('仅选一个场所')
      await click('获取可执行报价')
      await click('仅成交已分配数量')
      await expect(fills).not.toContainText('SIM4USDT.SIM')
      await expect(fills).toContainText('卖出')
      await click('获取可执行报价')
      await expect(route.getByText('可用资金、持仓或限价内深度不足')).toBeVisible()
      expect(writes()).toBe(before)
    })
  },
)

async function routeDesk(page: Page) {
  const slot = await spotBook(page)
  await slot.getByRole('button', { name: '模拟智能路由' }).click()
  const route = slot.getByRole('region', { name: '模拟智能路由' })
  const click = (name: string) => route.getByRole('button', { name, exact: true }).click()
  await click('开通隔离模拟场所')
  await expect(route.getByRole('checkbox')).toHaveCount(3)
  const table = (name: string) => route.getByRole('table', { name, exact: true })
  const rows = (name: string) =>
    table(name)
      .getByRole('row')
      .filter({ has: page.getByRole('cell') })
  const quote = async () => {
    await click('获取可执行报价')
    await expect(table('模拟场所报价')).toBeVisible()
    await expect(route.locator('[data-action="route-quote"]')).toBeEnabled()
  }
  const qty = route.getByRole('textbox', { name: '路由数量' })
  const stat = (id: string) => route.locator('[data-stat="' + id + '"] .k-stat-value')
  const cells = async (name: string) =>
    Promise.all((await rows(name).all()).map((row) => row.getByRole('cell').allTextContents()))
  return { route, click, table, rows, quote, qty, stat, cells }
}

test(
  '模拟智能路由 · 独立源与报价资金预占',
  {
    tag: ['@feature:独立场所流动性', '@feature:含费可执行报价'],
  },
  async ({ page, rig }) => {
    test.setTimeout(100000)
    const { route, click, rows, quote, cells, table } = await routeDesk(page)
    const writes = () => rig.fake.account.writes().filter((row) => row.path.startsWith('/api/v5/trade')).length
    const before = writes()
    const venue = 'SOR · USDT 1'
    const lag = route.getByLabel(venue + ' 行情延迟毫秒')
    await test.step('L4 T05 独立来源按合约单位和时钟聚合，过期盘口不可路由', async () => {
      await lag.fill('11000')
      await quote()
      const data = await cells('模拟场所报价')
      expect(data.length).toBe(3)
      expect(new Set(data.map((r) => r[10])).size).toBe(3)
      expect(data.every((r) => r[10].startsWith('SIM/') && r[12] === 'SIM3')).toBe(true)
      const old = data.find((r) => r[0] === venue)!
      expect([old[1], old[2], old[11], old[13]]).toEqual(['0', '0', '11000 ms', '过期已排除'])
      expect(data.reduce((sum, r) => sum + Number(r[1]), 0)).toBeCloseTo(1, 8)
      await expect(table('逐档路由')).not.toContainText(venue)
      await lag.fill('')
    })
    await test.step('L4 A14 报价竞争同一资金和额度，撤销、过期释放及成交扣款', async () => {
      for (const n of [2, 3]) await route.getByRole('checkbox', { name: 'SOR · USDT ' + n }).click()
      const cap = route.getByLabel(venue + ' 模拟日额度')
      await quote()
      const legs = await cells('逐档路由')
      const gross = legs.reduce((sum, r) => sum + Number(r[2]) * Number(r[3]), 0)
      const cash = gross + legs.reduce((sum, r) => sum + Number(r[4]), 0)
      expect(gross).toBeGreaterThan(0)
      await click('保留并另询一单')
      await cap.fill(gross.toFixed(6))
      await quote()
      const held = (await cells('模拟场所报价'))[0]
      expect(Number(held[7])).toBeCloseTo(100000 - cash, 4)
      expect(Number(held[8])).toBeCloseTo(cash, 7)
      expect(Number(held[9])).toBeCloseTo(gross, 7)
      expect([held[1], held[15]]).toEqual(['0', '0'])
      await expect(route.locator('[data-action="route-fill"]')).toHaveCount(0)
      await click('撤销保留报价')
      await expect(route.getByText('报价已撤销，预占已释放')).toBeVisible()
      await cap.fill('')
      await quote()
      await expect(rows('模拟场所报价').first().getByRole('cell').nth(8)).toHaveText('0')
      await click('保留并另询一单')
      await expect(route.getByText('保留报价已过期')).toBeVisible({ timeout: 15000 })
      await quote()
      const released = (await cells('模拟场所报价'))[0]
      expect([released[7], released[8], released[9]]).toEqual(['100000', '0', '0'])
      const cost = (await cells('逐档路由')).reduce((sum, r) => sum + Number(r[2]) * Number(r[3]) + Number(r[4]), 0)
      await click('确认模拟成交')
      await expect(table('报价与入账核对')).toContainText('已核平')
      await quote()
      const paid = (await cells('模拟场所报价'))[0]
      expect(Number(paid[7])).toBeCloseTo(100000 - cost, 4)
      expect(paid[8]).toBe('0')
      expect(Number(paid[14])).toBeGreaterThan(0)
    })
    expect(writes()).toBe(before)
  },
)

test(
  '模拟智能路由 · 撤余改派与同户跨币补偿',
  {
    tag: ['@feature:模拟智能路由', '@feature:合成兑换试算'],
  },
  async ({ page, rig }) => {
    test.setTimeout(100000)
    const { route, click, table, rows, quote, cells, qty, stat } = await routeDesk(page)
    const writes = () => rig.fake.account.writes().filter((row) => row.path.startsWith('/api/v5/trade')).length
    const before = writes()
    await test.step('L4 T06 部分成交撤余确认后仅改派余量，拒单重派和乱序重报守恒', async () => {
      await click('仅选一个场所')
      await quote()
      await click('模拟首场所部分成交')
      await expect(stat('sor-filled')).toHaveText('0.5')
      await expect(stat('sor-left')).toHaveText('0.5')
      await expect(route.locator('[data-action="route-fill"]')).toHaveCount(0)
      await expect(rows('改派回报')).toHaveCount(2)
      await click('确认撤余并改派')
      await expect(table('改派回报')).toContainText('撤余确认')
      await expect(stat('sor-duplicate')).toHaveText('1')
      await expect(stat('sor-reordered')).toHaveText('1')
      await click('模拟拒单并改派')
      await expect(table('改派回报')).toContainText('拒单')
      await expect(stat('sor-left')).toHaveText('0.5')
      await click('确认模拟成交')
      await expect(stat('sor-left')).toHaveText('0')
      await expect(stat('sor-filled')).toHaveText('1')
      const reports = await cells('改派回报')
      expect(reports.map((r) => r[1])).toEqual(['委托', '成交', '撤余确认', '委托', '拒单', '委托', '成交'])
      const sent = reports.filter((r) => r[1] === '委托')
      expect(new Set(sent.map((r) => r[2])).size).toBe(3)
      expect(sent.map((r) => r[3])).toEqual(['1', '0.5', '0.5'])
      expect(reports.filter((r) => r[1] === '成交').every((r) => r[5] !== '—')).toBe(true)
      await click('仅选一个场所')
      await click('卖出')
      await qty.fill('10')
      await quote()
      const data = await cells('模拟场所报价')
      expect(data.map((r) => Number(r[7])).sort((a, b) => a - b)).toEqual([0, 0.5, 0.5])
    })
    await test.step('L4 T08 比较同户两跳净到账，第二段拒单全额回滚，重询后核平残币', async () => {
      await click('两段兑换')
      await qty.fill('0.2')
      await quote()
      const paths = await cells('同量换出路径')
      expect(paths.length).toBeGreaterThanOrEqual(2)
      const chosen = paths.find((r) => r[4] === '已选')!
      expect(Number(chosen[2])).toBe(Math.max(...paths.map((r) => Number(r[2])).filter(Number.isFinite)))
      const balances = async () => (await cells('模拟场所报价')).map((r) => [r[0], r[7], r[14]])
      const prior = await balances()
      await click('模拟第二段拒单')
      await expect(route.getByText('第二段拒单，第一段成交和费用已回滚')).toBeVisible()
      await quote()
      expect(await balances()).toEqual(prior)
      const movement = await cells('逐户兑换结算')
      const legs = await cells('逐档路由')
      for (const [owner, received, paid, rest, bought] of movement) {
        const owned = legs.filter((row) => row[0] === owner)
        const sold = owned.filter((row) => row[1] === 'SIM3USDT.SIM')
        const buys = owned.filter((row) => row[1] === 'SIM4USDT.SIM')
        expect(Number(received)).toBeCloseTo(
          sold.reduce((s, r) => s + Number(r[2]) * Number(r[3]) - Number(r[4]), 0),
          7,
        )
        expect(Number(paid)).toBeCloseTo(
          buys.reduce((s, r) => s + Number(r[2]) * Number(r[3]) + Number(r[4]), 0),
          7,
        )
        expect(Number(rest)).toBeGreaterThanOrEqual(0)
        expect(Number(rest)).toBeCloseTo(Number(received) - Number(paid), 9)
        expect(Number(bought)).toBeCloseTo(
          buys.reduce((s, r) => s + Number(r[3]), 0),
          7,
        )
      }
      await click('确认模拟兑换')
      await expect(table('路由成交回报')).toContainText('SIM4USDT.SIM')
      await expect(rows('报价与入账核对')).toHaveCount(legs.length)
      await expect(rows('报价与入账核对').filter({ hasText: '已核平' })).toHaveCount(legs.length)
      await click('卖出')
      await qty.fill('10')
      await quote()
      expect((await cells('模拟场所报价')).reduce((s, r) => s + Number(r[7]), 0)).toBeCloseTo(0.8, 9)
    })
    expect(writes()).toBe(before)
  },
)

test(
  '模拟永续的拆单计划按步长重算末片与时长，不提交或遗留草稿',
  { tag: '@feature:算法拆单' },
  async ({ page, rig }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width: 1600, height: 1000 })
    await openApp(page)
    await openDefaultPerp(page)
    await connectSim(page)
    await openCryptoPaper(await openConnections(page, '连接'))
    await closeConnections(page)
    await addPanelInDepthCell(page, '下单面板')
    const ticket = page.getByRole('region', { name: /^下单(?:面板|（窗格)/ })
    await expect(ticket).toContainText('练习')
    const writes = () => rig.fake.account.writes().filter((row) => row.path.startsWith('/api/v5/trade')).length
    const before = writes()
    const type = ticket.getByRole('combobox', { name: '单型', exact: true })
    await type.click()
    await page.getByRole('option', { name: /时间加权/ }).click()
    const amount = ticket.getByLabel('数量', { exact: true })
    const each = ticket.getByLabel(/^平均每笔数量（[^）]+）$/)
    await each.fill('0.03')
    await ticket.getByLabel('限价', { exact: true }).fill('10000')
    await ticket.getByLabel('间隔（秒）', { exact: true }).fill('5')
    await ticket.getByLabel('浮动价差', { exact: true }).fill('0')
    await amount.fill('0.10')
    await expect(ticket).toContainText('本机模拟撮合 · 计划 4 片，常规每片 0.03，末片 0.01，共 20 秒')
    await each.fill('0.05')
    await expect(ticket).toContainText('计划 2 片，常规每片 0.05，末片 0.05，共 10 秒')
    await type.click()
    await page.getByRole('option', { name: '普通委托', exact: true }).click()
    await expect(each).toHaveCount(0)
    await expect(ticket).not.toContainText('本机模拟撮合 · 计划')
    expect(writes()).toBe(before)
  },
)
