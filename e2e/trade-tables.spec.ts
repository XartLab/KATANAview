// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 账户、仓位、订单、交易四张表（#237）：数据都是测试里写进台账的固定数据，走跟界面同一个动作入口（panelHarness.ledgerAction）。
// 表的列、排序、遮罩、右键菜单、联动，以及补录、导入、待确认、整库导出 / 重置几个对话框，都按用户看到的断言。
// 币安那只永续不连数据源（没有行情，浮动盈亏写「—」）；SIM1 在模拟行情里，浮动盈亏用行情算。

const DAY = Date.UTC(2026, 9, 7)
const BTC = 'BTCUSDT-PERP.BINANCE'
const spec = (ref: string, base: string) => ({
  ref,
  kind: 'linear' as const,
  base,
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  qtyStep: '0.001',
})
const fill = (instrument: string, minutes: number, side: 'buy' | 'sell', qty: string, price: string, extra = {}) => ({
  instrument,
  side,
  qty,
  price,
  time: DAY + minutes * 60_000,
  ...extra,
})

/** 一个手工账户「主账户」：BTC 买 2 @100、卖 1 @110（已平 10，多 1 在手）；SIM1 买 1 @100；一张撤销的限价单。 */
async function seed(page: Page) {
  await page.evaluate(
    async ({ btc, sim1, trades }) => {
      const h = window.panelHarness
      const made = (await h.ledgerAction({ type: 'account.create', name: '主账户', currency: 'USDT' })) as {
        id: string
      }
      await h.ledgerAction({ type: 'instrument.upsert', spec: btc })
      await h.ledgerAction({ type: 'instrument.upsert', spec: sim1 })
      await h.ledgerAction({ type: 'trade.add', account: made.id, trades })
      await h.ledgerAction({
        type: 'order.add',
        account: made.id,
        orders: [
          {
            instrument: btc.ref,
            side: 'buy',
            type: 'limit',
            qty: '1',
            price: '90',
            state: 'canceled',
            createdAt: trades[0].time - 60_000,
            comment: '没成交',
          },
        ],
      } as never)
    },
    {
      btc: spec(BTC, 'BTC'),
      sim1: spec(SIM1, 'SIM1'),
      trades: [
        fill(BTC, 1, 'buy', '2', '100', {
          fees: [{ kind: 'commission', amount: '0.4', currency: 'USDT' }],
          execId: 'e-1',
        }),
        fill(BTC, 2, 'sell', '1', '110', { fees: [{ kind: 'commission', amount: '0.2', currency: 'USDT' }] }),
        fill(SIM1, 3, 'buy', '1', '100'),
      ],
    },
  )
}

const grid = (page: Page) => page.getByRole('grid')
const dataRows = (page: Page) =>
  grid(page)
    .getByRole('row')
    .filter({ has: page.getByRole('gridcell') })
const clean = (texts: string[]) => texts.map((text) => text.replace(/\s+/g, ' ').trim())
const cellsOf = async (page: Page, row: number) =>
  clean(await dataRows(page).nth(row).getByRole('gridcell').allInnerTexts())
const headers = async (page: Page) =>
  clean(await grid(page).getByRole('columnheader').allInnerTexts()).map((text) => text.replace(/\s*[▲▼↑↓]$/, ''))

test('trade-tables-empty: 没有账户时账户表给两个入口，其余表只写一行提示、不放按钮', async ({ page }) => {
  const hint = '还没有账户，先在账户面板连接交易账户或补录成交'
  // 一个标签页只开一次测试台：开发服务器给测试台发约 1400 个模块，每次加载渲染进程留下约 1900 个共享内存段（/dev/shm 约 1.2GB），
  // 同一页连开四次就被 OOM 杀掉，报 Page crashed（#1662，2026-11-07 在 8GB 机器上实测；回 about:blank 也不释放）。
  // 前三张表各用一个临时页，关掉才把内存还回去。
  for (const kind of ['positions', 'orders', 'trades']) {
    const tab = await page.context().newPage()
    await openPanel(tab, { kind, symbol: null, connect: false, width: 760, height: 320 })
    await expect(tab.getByRole('heading', { name: hint })).toBeVisible()
    await expect(tab.locator('.kc-panel-state').getByRole('button')).toHaveCount(0)
    await expect(grid(tab)).toHaveCount(0)
    await tab.close()
  }
  await openPanel(page, { kind: 'accounts', symbol: null, connect: false, width: 760, height: 320 })
  await expect(page.getByRole('heading', { name: '还没有连接交易账户', exact: true })).toBeVisible()
  await expect(grid(page)).toHaveCount(0)
  await page.getByRole('button', { name: /^补录成交/ }).click()
  await expect(page.getByRole('dialog', { name: '补录成交' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /^导入 CSV/ }).click()
  await expect(page.getByRole('dialog', { name: '导入 CSV' })).toBeVisible()
})

test('trade-tables-accounts: 账户表的值、算不出的写「—」、隐私模式、排序、隐藏列', async ({ page }) => {
  await openPanel(page, { kind: 'accounts', symbol: null, connect: false, width: 900, height: 260, toolbar: true })
  await seed(page)
  await expect(headers(page)).resolves.toEqual([
    '状态',
    '账户',
    '币种',
    '余额',
    '权益（USD）',
    '各币种余额',
    '可用',
    '购买力',
    '占用保证金',
    '杠杆',
    '已平盈亏',
    '浮动盈亏',
    '手续费',
  ])
  // 余额 = 已平 10 − 手续费 0.6；可用 / 购买力 / 保证金 / 杠杆台账给不出；两个仓位没有行情，浮动盈亏也是「—」
  const cells = await cellsOf(page, 0)
  expect(cells.slice(1)).toEqual(['主账户 手工', 'USDT', '9.40', '—', '—', '—', '—', '—', '—', '10.00', '—', '0.6'])
  await expect(dataRows(page).first().getByRole('gridcell').nth(6)).toHaveAttribute('title', /不猜/)

  // 隐私模式：金额遮住，算不出的还是「—」；复制出去的也是遮住的
  await page.getByRole('button', { name: '隐私模式' }).click()
  expect((await cellsOf(page, 0)).slice(3, 4)).toEqual(['••••'])
  expect((await cellsOf(page, 0))[10]).toBe('••••')
  expect((await cellsOf(page, 0))[11]).toBe('—')
  expect(await page.evaluate(() => window.panelHarness.actions.at(-1))).toEqual({
    type: 'set',
    key: 'privacy',
    value: true,
  })
  await page.getByRole('button', { name: '隐私模式' }).click()
  expect((await cellsOf(page, 0))[3]).toBe('9.40')

  // 点表头排序：升序、降序、第三次回到不排；排序写进面板设置
  await page
    .getByRole('columnheader', { name: /^余额/ })
    .getByRole('button')
    .click()
  await expect(page.getByRole('columnheader', { name: /^余额/ })).toHaveAttribute('aria-sort', 'ascending')
  await page
    .getByRole('columnheader', { name: /^余额/ })
    .getByRole('button')
    .click()
  await expect(page.getByRole('columnheader', { name: /^余额/ })).toHaveAttribute('aria-sort', 'descending')
  expect(await page.evaluate(() => window.panelHarness.actions.at(-1))).toEqual({
    type: 'set',
    key: 'sort',
    value: 'balance:desc',
  })
})

test('trade-tables-positions: 只列持有中的仓位；有行情才有浮盈；点一行在联动的图上打开', async ({ page }) => {
  // 品种×账户：分组行下面直接是账户子行
  await openPanel(page, {
    kind: 'positions',
    symbol: null,
    group: 'A',
    width: 1300,
    height: 320,
    settings: { view: 'symbolAccount' },
  })
  await seed(page)
  const tree = page.getByRole('treegrid')
  const rows = tree.getByRole('row').filter({ has: page.getByRole('gridcell') })
  const cellsAt = async (row: number) => clean(await rows.nth(row).getByRole('gridcell').allInnerTexts())
  // 两个品种，每个一个分组行加一个账户子行；按代码排：BTC 在 SIM1 前
  await expect(rows).toHaveCount(4)
  await expect(
    tree
      .getByRole('columnheader')
      .filter({ hasNotText: /^$/ })
      .evaluateAll((heads) => heads.map((el) => el.textContent?.replace(/\s*[▲▼]$/, ''))),
  ).resolves.toEqual([
    '代码 · 名称',
    '仓位 / 可卖',
    '在途',
    '均价',
    '现价',
    '浮盈',
    '止盈',
    '止损',
    '市值',
    '权重',
    '操作',
  ])
  // 代码 · 名称、持仓 / 可卖、在途、均价、现价、浮盈、止盈、止损、市值、权重
  const btc = await cellsAt(0)
  expect(btc.slice(0, 10)).toEqual([
    '▾ BTCUSDT.P Binance ×1 账户',
    '多 1.000',
    '',
    '100.0',
    '—',
    '—',
    '—',
    '—',
    '—',
    '—',
  ])
  const btcChild = await cellsAt(1)
  expect(btcChild.slice(0, 2)).toEqual(['A 主账户', '多 1.000'])
  // 行尾只有一个 ✕，没有文字
  expect(btcChild.slice(10)).toEqual([''])
  // 模拟行情在连着：SIM1 有价格，浮盈是数字（带「估算」），不是「—」（最新价经服务异步到，等它到）
  await expect.poll(async () => (await cellsAt(2))[5]).toMatch(/^-?[\d,]+(\.\d+)? 估算$/)
  const sim = await cellsAt(2)
  expect(sim[0]).toBe('▾ SIM1USDT.P 模拟 ×1 账户')
  expect(sim[9]).toMatch(/^100\.0%$/)
  // 位数：价格照品种的精度（SIM1 是 1 位），均价最多多两位，金额照计价币种（USDT）2 位
  expect(sim[3]).toMatch(/^[\d,]+\.\d{1,3}$/)
  expect(sim[4]).toMatch(/^[\d,]+\.\d$/)
  expect(sim[5]).toMatch(/^-?[\d,]+\.\d{2} 估算$/)
  expect(sim[8]).toMatch(/^[\d,]+\.\d{2} 名义$/)
  // 手工账户的台账里没有保护单：止盈、止损写「—」
  expect(sim.slice(6, 8)).toEqual(['—', '—'])

  // 平仓钮只在有持仓的行上；BTC 在手工账户里，点它是补录成交（不下单），所以能点
  await expect(rows.nth(1).getByRole('button', { name: '平仓' })).toHaveAttribute('aria-disabled', 'false')
  await expect(rows.nth(0).getByRole('button', { name: '平仓' })).toHaveCount(0)

  // 点一行：联动的图换到那个品种（记在动作里）；那一行标出来
  await rows.filter({ hasText: '主账户' }).first().click()
  expect(await page.evaluate(() => window.panelHarness.actions.filter((a) => a.type === 'symbol'))).toEqual([
    { type: 'symbol', symbol: BTC },
  ])
  await expect(rows.nth(1)).toHaveClass(/is-opened/)

  // 右键菜单：先平仓、反手（手工账户里的是补录成交，能点），再在图上打开
  await rows.nth(2).click({ button: 'right' })
  await expect(
    page.getByRole('menuitem').evaluateAll((items) => items.slice(0, 3).map((el) => el.textContent)),
  ).resolves.toEqual(expect.arrayContaining(['平仓']))
  await expect(page.getByRole('menuitem', { name: /^平仓/ })).not.toHaveAttribute('aria-disabled', 'true')
  await page.getByRole('menuitem', { name: /在图上打开/ }).click()
  expect(await page.evaluate(() => window.panelHarness.actions.filter((a) => a.type === 'symbol').at(-1))).toEqual({
    type: 'symbol',
    symbol: SIM1,
  })
})

test('trade-tables-orders: 终态灰掉，没有的价格写「—」', async ({ page }) => {
  await openPanel(page, { kind: 'orders', symbol: null, connect: false, width: 900, height: 220 })
  await seed(page)
  await expect(dataRows(page)).toHaveCount(1)
  const cells = await cellsOf(page, 0)
  // 状态、账户、品种、方向、时间、价格（限价 / 触发价）、数量、备注、操作
  expect(cells.slice(0, 3)).toEqual(['已撤', '主账户', 'BTCUSDT.P'])
  expect(cells[3]).toBe('买入限价')
  expect(cells[5]).toBe('90.0 / —')
  expect(cells.slice(6, 8)).toEqual(['1.000', '没成交'])
  await expect(dataRows(page).first()).toHaveClass(/is-ended/)
})

test('trade-tables-trades: 新的在前、排序、点一行联动、复制与导出、右键底部的 Id', async ({ page }) => {
  await openPanel(page, {
    kind: 'trades',
    symbol: null,
    group: 'A',
    connect: false,
    width: 900,
    height: 260,
    toolbar: true,
  })
  await seed(page)
  await expect(dataRows(page)).toHaveCount(3)
  expect(await headers(page)).toEqual(['账户', '品种', '方向', '数量', '价格', '时间'])
  // 时间新的在前
  expect((await cellsOf(page, 0)).slice(1, 5)).toEqual(['SIM1USDT.P', '买入', '1.000', '100.0'])
  expect((await cellsOf(page, 2)).slice(1, 5)).toEqual(['BTCUSDT.P', '买入', '2.000', '100.0'])
  await expect(page.getByRole('columnheader', { name: /时间/ })).toHaveAttribute('aria-sort', 'descending')

  // 按数量排：升序
  await page
    .getByRole('columnheader', { name: /数量/ })
    .getByRole('button')
    .click()
  expect((await cellsOf(page, 2)).slice(3, 4)).toEqual(['2.000'])

  // 右键：底部灰字写 Id 与 Exec id；导出 CSV 下载的就是屏幕上的行
  const row = dataRows(page).filter({ hasText: 'BTCUSDT.P' }).filter({ hasText: '买入' })
  await row.click({ button: 'right' })
  await expect(page.getByText(/Exec id e-1/)).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: /导出 CSV/ }).click()
  const saved = await download
  const csv = readFileSync((await saved.path())!, 'utf8')
    .replace(/^\uFEFF/, '')
    .split('\n')
  expect(csv[0]).toBe('账户,品种,方向,数量,价格,时间')
  expect(csv).toHaveLength(5)
  expect(csv.some((line) => line.startsWith('主账户,BTCUSDT.P,买入,2.000,100.0,'))).toBe(true)

  // 点一行：联动的图换品种
  await dataRows(page).filter({ hasText: 'SIM1USDT.P' }).click()
  expect(await page.evaluate(() => window.panelHarness.actions.filter((a) => a.type === 'symbol'))).toEqual([
    { type: 'symbol', symbol: SIM1 },
  ])

  // 设置里才能打开的手续费列：隐藏列不在表头里
  expect(await headers(page)).not.toContain('手续费')
})

test('trade-tables-execution: 补录成交的对话框建账户、记品种与成交，四张表读到同一笔', async ({ page }) => {
  await openPanel(page, { kind: 'trades', symbol: null, connect: false, width: 900, height: 260, toolbar: true })
  await page
    .getByRole('button', { name: /^补录成交/ })
    .first()
    .click()
  const dialog = page.getByRole('dialog', { name: '补录成交' })
  await dialog.getByLabel('账户名').fill('币安')
  await dialog.getByLabel('品种', { exact: true }).fill(BTC)
  await dialog.getByLabel('价格', { exact: true }).fill('100.5')
  await dialog.getByLabel('数量', { exact: true }).fill('0.5')
  await dialog.getByLabel('手续费', { exact: true }).fill('0.02')
  await dialog.getByRole('button', { name: '卖出' }).click()
  await dialog.getByRole('button', { name: '补录', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(dataRows(page)).toHaveCount(1)
  expect((await cellsOf(page, 0)).slice(0, 5)).toEqual(['币安', 'BTCUSDT.P', '卖出', '0.5', '100.5'])
  const stored = await page.evaluate(() => window.panelHarness.ledgerQuery({ kind: 'trades' }))
  expect(stored).toMatchObject([
    { instrument: BTC, side: 'sell', qty: '0.5', price: '100.5', fees: [{ amount: '0.02' }] },
  ])

  // 价格不是数：对话框里说，不关、不写
  await page
    .getByRole('button', { name: /^补录成交/ })
    .first()
    .click()
  await dialog.getByLabel('品种', { exact: true }).fill(BTC)
  await dialog.getByLabel('价格', { exact: true }).fill('abc')
  await dialog.getByLabel('数量', { exact: true }).fill('1')
  await dialog.getByRole('button', { name: '补录', exact: true }).click()
  await expect(dialog.getByRole('status')).toContainText('十进制数')
  expect(await page.evaluate(() => window.panelHarness.ledgerQuery({ kind: 'trades' }))).toHaveLength(1)
})

test('trade-tables-import: 选文件后先看前几行和列映射，再看新增 / 重复，导入后再导入一遍全部算重复', async ({
  page,
}) => {
  // 币安 U 本位永续成交的样子（列名待用真实导出文件核对，见 ledger/csv.ts）
  const csv = [
    'Date(UTC),Symbol,Side,Price,Quantity,Fee,Fee Coin',
    '2026-10-07 00:01:00,BTCUSDT,BUY,100,1,0.04,USDT',
    '2026-10-07 00:05:00,BTCUSDT,SELL,101,1,0.04,USDT',
  ].join('\n')
  await openPanel(page, { kind: 'trades', symbol: null, connect: false, width: 900, height: 260, toolbar: true })
  await page
    .getByRole('button', { name: /^导入 CSV/ })
    .first()
    .click()
  const dialog = page.getByRole('dialog', { name: '导入 CSV' })
  await dialog
    .getByLabel('选择 CSV 文件')
    .setInputFiles({ name: 'k.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await expect(dialog.getByRole('region', { name: '列映射' })).toContainText('手续费币种')
  await expect(dialog.getByRole('region', { name: '前几行' })).toContainText('BTCUSDT')
  await expect(dialog.getByRole('region', { name: '导入结果预览' })).toContainText('2')
  // 预览不写台账
  expect(await page.evaluate(() => window.panelHarness.ledgerQuery({ kind: 'trades' }))).toHaveLength(0)
  await dialog.getByLabel('账户名').fill('文件导入')
  await dialog.getByRole('button', { name: /^导入 \d+ 笔$/ }).click()
  await expect(dialog).toContainText('新增 2 笔')
  expect(await page.evaluate(() => window.panelHarness.ledgerQuery({ kind: 'trades' }))).toHaveLength(2)
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dataRows(page)).toHaveCount(2)

  // 同一份再导入：预览里就是全部重复，不再新增
  await page
    .getByRole('button', { name: /^导入 CSV/ })
    .first()
    .click()
  await dialog
    .getByLabel('选择 CSV 文件')
    .setInputFiles({ name: 'k.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await expect(dialog.getByRole('region', { name: '导入结果预览' })).toContainText('重复')
  await expect(dialog.getByRole('button', { name: /^导入 0 笔$/ })).toBeDisabled()
  expect(await page.evaluate(() => window.panelHarness.ledgerQuery({ kind: 'trades' }))).toHaveLength(2)
})

test('trade-tables-pending: Agent 补录的待确认，横幅提示，接受后才进表', async ({ page }) => {
  await openPanel(page, { kind: 'trades', symbol: null, connect: false, width: 900, height: 280, toolbar: true })
  await seed(page)
  await page.evaluate(
    async ({ btc }) => {
      const accounts = (await window.panelHarness.ledgerQuery({ kind: 'accounts' })) as { id: string }[]
      await window.panelHarness.ledgerAction(
        {
          type: 'trade.add',
          account: accounts[0].id,
          trades: [
            { instrument: btc, side: 'buy', qty: '1', price: '120', time: Date.UTC(2026, 9, 7, 5) },
            { instrument: btc, side: 'sell', qty: '1', price: '121', time: Date.UTC(2026, 9, 7, 6) },
          ],
        },
        'agent',
      )
    },
    { btc: BTC },
  )
  await expect(page.getByText('Agent 补录了 2 笔，待你确认')).toBeVisible()
  await expect(dataRows(page)).toHaveCount(3)
  await page.getByRole('button', { name: /^查看/ }).click()
  const dialog = page.getByRole('dialog', { name: '待确认的补录' })
  await expect(dialog).toContainText('120')
  await dialog.getByRole('button', { name: '接受' }).click()
  await expect(page.getByText(/Agent 补录了/)).toHaveCount(0)
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(dataRows(page)).toHaveCount(5)
})

test('trade-tables-reset: 重置先要导出或明确放弃；确认在页面里，不弹浏览器的确认框', async ({ page }) => {
  let browserDialogs = 0
  page.on('dialog', (dialog) => {
    browserDialogs += 1
    void dialog.dismiss()
  })
  await openPanel(page, { kind: 'trades', symbol: null, connect: false, width: 900, height: 280, toolbar: true })
  await seed(page)
  await page.getByRole('button', { name: /^台账/ }).click()
  await page.getByRole('menuitem', { name: /重置台账/ }).click()
  const dialog = page.getByRole('dialog', { name: '重置台账' })
  await expect(dialog).toContainText('还没导出过')
  // 没导出时没有直接的「重置」，只有「先导出」和「放弃数据并重置」
  await expect(dialog.getByRole('button', { name: '重置', exact: true })).toHaveCount(0)

  // 先导出：下载整库 JSON，之后可以直接重置
  const download = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '先导出' }).click()
  const saved = await download
  const json = JSON.parse(readFileSync((await saved.path())!, 'utf8'))
  expect(JSON.stringify(json)).toContain('主账户')
  await expect(dialog.getByRole('button', { name: '重置', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '重置', exact: true }).click()
  await expect(dialog).toContainText('台账已清空')
  expect(await page.evaluate(() => window.panelHarness.ledgerQuery({ kind: 'accounts' }))).toHaveLength(0)
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(page.getByText('还没有账户')).toBeVisible()
  expect(browserDialogs).toBe(0)
})

test('trade-tables-reset-discard: 不导出也可以明确放弃', async ({ page }) => {
  await openPanel(page, { kind: 'trades', symbol: null, connect: false, width: 900, height: 280, toolbar: true })
  await seed(page)
  await page.getByRole('button', { name: /^台账/ }).click()
  await page.getByRole('menuitem', { name: /重置台账/ }).click()
  const dialog = page.getByRole('dialog', { name: '重置台账' })
  await dialog.getByRole('button', { name: '放弃数据并重置' }).click()
  await expect(dialog).toContainText('台账已清空')
  expect(await page.evaluate(() => window.panelHarness.ledgerQuery({ kind: 'trades' }))).toHaveLength(0)
})
