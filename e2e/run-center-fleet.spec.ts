// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { bridgeFrame, startFakeEngine, type FakeEngine } from '../packages/service/src/dev/fake-engine'
import { expect, openApp, runCommand, test as base } from './journeys/okx'

// 运行中心（一支舰队）：十几个实例、四件要处理时，要处理的事排在引擎状态行下面，
// 「离回撤线还有多远」默认收成一行，整屏不滚动就能看到至少 10 行实例；窄栏里不挤不重叠。引擎是测试进程里的假桥。

type Row = {
  id: string
  coin: string
  state?: string
  /** [线, 盈亏高点, 现在的盈亏]；null 是没设线。 */
  line: [string, string, string | null] | null
  tripped?: boolean
  /** 持仓张数，乘数 1、开仓价 15。 */
  qty?: number
  short?: boolean
  unrealized?: number
  note?: string
}
const FLEET: Row[] = [
  { id: 'near-link', coin: 'LINK', line: ['100', '0', '-88'], qty: 100, unrealized: -88 },
  // 碰线后服务叫停一次，引擎报的是 paused 加 drawdown.tripped（真引擎没有 risk_paused 这个状态）。
  { id: 'hit-bnb', coin: 'BNB', state: 'paused', line: ['100', '0', '-120'], tripped: true },
  // 价格停更的 naked-ton、caps-sui 只许减仓，各占一件「要处理」；加上 hit-bnb、entries-avax 正好四件。
  // 带出错实例的混合状态在下面单独一条里量（ERRORED）。
  { id: 'bad-ada', coin: 'ADA', state: 'paused', line: null },
  { id: 'bad-dot', coin: 'DOT', state: 'paused', line: null },
  {
    id: 'entries-avax',
    coin: 'AVAX',
    line: ['100', '0', '-5'],
    note: '停止已发，2 张入场单 30 秒没撤干净，仍按停开仓跑着',
  },
  { id: 'calm-arb', coin: 'ARB', line: ['150', '0', '0'] },
  { id: 'naked-ton', coin: 'TON', line: ['100', '0', null], qty: 50, unrealized: -3 },
  { id: 'caps-sui', coin: 'SUI', line: ['100', '0', null] },
  { id: 'bare-sol', coin: 'SOL', line: null },
  { id: 'mid-eth', coin: 'ETH', line: ['300', '10', '-20'], qty: 5, unrealized: -20 },
  { id: 'short-ltc', coin: 'LTC', line: ['80', '5', '-30'], qty: 40, short: true, unrealized: -30 },
  { id: 'quiet-doge', coin: 'DOGE', line: ['200', '0', '-4'] },
  { id: 'hit-trx', coin: 'TRX', line: ['100', '0', '-60'], qty: 300, unrealized: -60 },
  { id: 'mid-btc', coin: 'BTC', line: ['500', '0', '-40'], qty: 2, unrealized: -40 },
  { id: 'far-op', coin: 'OP', line: ['400', '0', '-1'], qty: 20, unrealized: -1 },
]
// 出错实例占「要处理」的那种混合：bad-ada、bad-dot 出错，价格都在（没有停更的两件），还是四件。
const ERRORED: Row[] = FLEET.map((row) =>
  row.id.startsWith('bad-')
    ? { ...row, state: 'error' }
    : row.line && row.line[2] === null
      ? { ...row, line: [row.line[0], row.line[1], '-3'] }
      : row,
)
// 只有 hit-bnb 到线一件要紧的（价格都在、没有引擎说明）；拒单由用例让假引擎发单招来。
const CROWDED: Row[] = FLEET.map(({ note: _note, ...row }) =>
  row.line && row.line[2] === null ? { ...row, line: [row.line[0], row.line[1], '-3'] } : row,
)
const FLEETS = { calm: FLEET, errored: ERRORED, crowded: CROWDED }
const symbol = (row: Row) => `${row.coin}-USDT-SWAP.OKX`

const push = (engine: FakeEngine, rows: Row[]) => {
  const now = Date.now()
  const instances = rows.map((row) => ({
    id: row.id,
    catalog_id: 'trend_donchian',
    catalog_version: '1.0.0',
    account: 'OKX-001',
    symbols: [symbol(row)],
    params: { risk: '30', entry_period: 20, atr_period: 20 },
    state: row.state ?? 'running',
    own_limits: { max_notional: null, max_position_notional: null },
    fills_today: 3,
    pnl_today: '12.5',
    ...(row.note ? { note: row.note } : {}),
    drawdown: row.line && {
      stop: row.line[0],
      currency: 'USDT',
      peak_pnl: row.line[1],
      pnl: row.line[2],
      tripped: !!row.tripped,
      reason: row.line[2] === null ? '价格 5 分没更新' : row.tripped ? '回撤碰线' : null,
    },
  }))
  engine.instances = instances as never
  engine.push(
    bridgeFrame({
      engine: {
        node: 'katana-engine',
        exec: 'sandbox',
        venue: 'OKX',
        state: 'running',
        ts: now,
        drawdown_gate: {
          warn_pct: '5',
          stop_pct: '10',
          missing: [],
          status: 'ok',
          drawdown_pct: '1.20',
          peak_equity: '10000',
          equity: '9880',
          currency: 'USDT',
          at: now,
        },
      },
      instances,
      strategies: [],
      orders: [],
      fills: [],
      instruments: rows.map((row) => ({
        instrument_id: symbol(row),
        multiplier: '1',
        price_increment: '0.1',
        size_increment: '1',
      })),
      positions: rows
        .filter((row) => row.qty)
        .map((row) => ({
          instrument_id: symbol(row),
          strategy_id: row.id,
          position_side: row.short ? 'SHORT' : 'LONG',
          quantity: String(row.qty),
          avg_px_open: '15',
          realized_pnl: '0',
          unrealized_pnl: String(row.unrealized ?? 0),
          price_ts: now,
          ts_opened: now - 60_000,
        })),
    }),
  )
}

const test = base.extend<{ engine: FakeEngine; fleet: keyof typeof FLEETS; rows: Row[] }>({
  fleet: ['calm', { option: true }],
  // 用例可以改它（少一个策略、换一条线），下一帧就推出去；各用例一份，互不影响。
  rows: async ({ fleet }, use) => use(FLEETS[fleet].map((row) => ({ ...row }))),
  engine: async ({ rows }, use) => {
    const engine = await startFakeEngine()
    push(engine, rows)
    // 真引擎每 0.5 秒推一帧；价的时间要跟着走，不然持仓的价会被当成过期。
    const beat = setInterval(() => push(engine, rows), 500)
    await use(engine)
    clearInterval(beat)
    await engine.close()
  },
  engineUrl: async ({ engine }, use) => use(engine.url),
})

const shot = (page: Page, name: string) =>
  process.env.SHOTS
    ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, animations: 'disabled' })
    : Promise.resolve()

/** 从命令面板打开运行中心，再双击格子头部最大化，让它占满窗口。 */
async function openRunCenter(page: Page) {
  const center = page.getByRole('region', { name: /^运行中心/ })
  if (!(await center.isVisible())) await runCommand(page, '运行中心')
  await expect(center).toContainText('策略运行', { timeout: 60_000 })
  const tab = page.getByRole('tab', { name: /^运行中心/ }).first()
  const box = await tab.boundingBox()
  const run = page.locator('.kc-run')
  if (box && (await run.evaluate((element) => element.getBoundingClientRect().width)) < 1500)
    await page.mouse.dblclick(box.x + box.width + 150, box.y + box.height / 2)
  await expect.poll(() => run.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(1500)
  return center
}

/** 运行中心这一格里（不滚动）完整看得到的实例行。 */
const visibleRows = (page: Page) =>
  page
    .locator('.kc-run')
    .evaluate(
      (run) =>
        [...run.querySelectorAll('[data-instance]')].filter(
          (row) => row.getBoundingClientRect().bottom <= run.getBoundingClientRect().bottom,
        ).length,
    )

const ruler = (page: Page) => page.getByRole('region', { name: '离回撤线还有多远' })
const toggle = (page: Page) => ruler(page).getByRole('button', { name: '假如一起涨跌' })
const box = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => {
      const { top, bottom, left, right } = element.getBoundingClientRect()
      return { top, bottom, left, right }
    })

test('run-center-fleet：1600×900 整屏，要处理的事紧跟引擎状态行，不滚动就能看到至少 10 行实例', async ({
  page,
  engine: _engine,
  rig: _rig,
}) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 1600, height: 900 })
  await openApp(page)
  const center = await openRunCenter(page)
  await expect(center.getByText('要处理 · 4 件')).toBeVisible()
  await expect(ruler(page)).toBeVisible()
  await page.locator('.kc-run').evaluate((element) => (element.scrollTop = 0))

  const [head, attention, rulerBox] = await Promise.all([
    box(page, '.kc-run-head:has(.k-seg)'),
    box(page, '.kc-attention'),
    box(page, '.kc-ruler'),
  ])
  // 状态行、分页那一行 → 要处理 → 回撤线一行，从上到下，要处理紧贴在分页下面。
  expect(attention.top - head.bottom).toBeLessThan(2)
  expect(rulerBox.top).toBeGreaterThan(attention.bottom)
  // 回撤线默认一行，不是每个策略一条。
  expect(rulerBox.bottom - rulerBox.top).toBeLessThan(48)
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(ruler(page).getByRole('slider')).toHaveCount(0)
  await expect(ruler(page)).toContainText('最近：near-link')
  await expect(ruler(page)).toContainText('余量算不准：naked-ton、caps-sui')
  await expect(ruler(page)).toContainText('hit-bnb 已经碰线')

  expect(await visibleRows(page)).toBeGreaterThanOrEqual(10)
  await shot(page, 'fleet-closed')
})

test.describe(() => {
  test.use({ fleet: 'errored' })
  test('run-center-fleet：有出错实例时，出错的事列在要处理里，四件要紧的全摆出来，整屏仍能看到 9 行实例', async ({
    page,
    engine: _engine,
    rig: _rig,
  }) => {
    test.setTimeout(150_000)
    await page.setViewportSize({ width: 1600, height: 900 })
    await openApp(page)
    const center = await openRunCenter(page)
    await expect(center.getByText('要处理 · 4 件')).toBeVisible()
    const attention = page.locator('.kc-attention')
    await expect(attention).toContainText('bad-ada 出错了')
    await expect(attention).toContainText('bad-dot 出错了')
    await expect(ruler(page)).toBeVisible()
    await page.locator('.kc-run').evaluate((element) => (element.scrollTop = 0))
    // 四件都是要紧的、一件不收，第一屏只有 9 行：要紧的看得到优先于 10 行。
    await expect(attention.getByRole('button', { name: '查看' })).toHaveCount(4)
    expect(await visibleRows(page)).toBeGreaterThanOrEqual(9)
    await shot(page, 'fleet-errored')
  })
})

test.describe(() => {
  test.use({ fleet: 'crowded' })
  test('run-center-fleet：拒单超过三件时收成「还有 N 项」，整屏仍有 10 行实例，点开全列出', async ({
    page,
    engine,
    rig: _rig,
  }) => {
    test.setTimeout(150_000)
    await page.setViewportSize({ width: 1600, height: 900 })
    await openApp(page)
    const center = await openRunCenter(page)
    // 账户不认识这些品种，网关逐笔拒掉；每个实例一件。
    for (const id of ['calm-arb', 'bare-sol', 'quiet-doge', 'mid-eth', 'far-op'])
      engine.send({
        v: 2,
        type: 'order.submit',
        instance_id: id,
        client_order_id: `c-${id}`,
        instrument: 'NONE-USDT-SWAP.OKX',
        side: 'buy',
        order_type: 'market',
        qty: '1',
        reduce_only: false,
      })
    await expect(center.getByText('要处理 · 6 件')).toBeVisible()
    await expect(ruler(page)).toBeVisible()
    await page.locator('.kc-run').evaluate((element) => (element.scrollTop = 0))
    const attention = page.locator('.kc-attention')
    const views = attention.getByRole('button', { name: '查看' })
    await expect(views).toHaveCount(2)
    const more = attention.getByRole('button', { name: '还有 4 项' })
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(await visibleRows(page)).toBeGreaterThanOrEqual(10)
    await shot(page, 'fleet-folded')
    await more.click()
    await expect(views).toHaveCount(6)
    await attention.getByRole('button', { name: '收起' }).click()
    await expect(views).toHaveCount(2)
  })
})

test('run-center-fleet：点开才有滑杆，拖动时直接列出会碰线的策略，展开状态刷新后还在', async ({
  page,
  engine: _engine,
  rig: _rig,
}) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 1600, height: 900 })
  await openApp(page)
  await openRunCenter(page)
  await toggle(page).click()
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true')
  const slider = ruler(page).getByRole('slider', { name: '假如持仓一起涨跌百分之几' })
  await expect(slider).toBeVisible()
  // 收起时看不到的东西，展开都在。
  await expect(ruler(page)).toContainText('怎么算的')
  await expect(ruler(page)).toContainText(/没有回撤线：.*bare-sol/)
  await expect(ruler(page)).toContainText('所有持仓同一个幅度')
  await expect(ruler(page).getByRole('button', { name: 'near-link', exact: true })).toBeVisible()
  await slider.focus()
  for (let step = 0; step < 45; step++) await page.keyboard.press('ArrowLeft')
  await expect(ruler(page).getByRole('status').filter({ hasText: '时会碰线' })).toContainText(
    '-4.50% 时会碰线：near-link、hit-trx',
  )
  await shot(page, 'fleet-open')

  await page.reload()
  await openApp(page)
  await openRunCenter(page)
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true')
  await toggle(page).click()
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
  await page.reload()
  await openApp(page)
  await openRunCenter(page)
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
})

for (const width of [575, 301])
  test(`run-center-fleet：${width} 像素窄栏，回撤线一行和展开后都不挤不重叠，没有横向滚动`, async ({
    page,
    engine: _engine,
    rig: _rig,
  }) => {
    test.setTimeout(150_000)
    await page.setViewportSize({ width: 1600, height: 900 })
    await openApp(page)
    await openRunCenter(page)
    await page.addStyleTag({ content: `.kc-run{flex:none!important;width:${width}px!important;align-self:flex-start}` })
    await expect
      .poll(() => page.locator('.kc-run').evaluate((element) => element.getBoundingClientRect().width))
      .toBe(width)

    const problems = () =>
      page.locator('.kc-run').evaluate((run) => {
        const area = run.getBoundingClientRect()
        const text = run.querySelector('.kc-ruler-near')?.getBoundingClientRect()
        const button = run.querySelector('.kc-ruler-line > button')?.getBoundingClientRect()
        const overlap =
          !!text &&
          !!button &&
          text.left < button.right &&
          button.left < text.right &&
          text.top < button.bottom &&
          button.top < text.bottom
        // 收起的表头不在屏幕上，不算；其余不能越过右边缘。
        const outside = [...run.querySelectorAll('.kc-attention *, .kc-ruler *, .kc-ruler-line > button')]
          .filter((element) => element.getBoundingClientRect().right > area.right + 1)
          .map((element) => `${element.tagName}.${element.className}`)
        return { overlap, outside, wide: run.scrollWidth > run.clientWidth }
      })
    expect(await problems()).toEqual({ overlap: false, outside: [], wide: false })
    // 要处理还在回撤线上面。
    expect((await box(page, '.kc-attention')).bottom).toBeLessThanOrEqual((await box(page, '.kc-ruler')).top)
    await shot(page, `fleet-${width}-closed`)

    await toggle(page).click()
    await expect(ruler(page).getByRole('slider', { name: '假如持仓一起涨跌百分之几' })).toBeVisible()
    expect(await problems()).toEqual({ overlap: false, outside: [], wide: false })
    await shot(page, `fleet-${width}-open`)
  })

// #3670：指针下的行没了、鼠标没动，浏览器不报「离开」；这两处以前就一直当还指着它。
test('run-center-fleet：指着的策略没了，表放开先后，碰线的照常排上来', async ({
  page,
  engine: _engine,
  rig: _rig,
  rows,
}) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 1600, height: 1300 })
  await openApp(page)
  await openRunCenter(page)
  const all = page.locator('.kc-run [data-instance]')
  const last = (await all.last().getAttribute('data-instance'))!
  await all.last().hover()
  rows.splice(
    rows.findIndex((row) => row.id === last),
    1,
  )
  await expect(page.locator(`.kc-run [data-instance="${last}"]`)).toHaveCount(0)
  // 鼠标还停在原处，那里已经不是表了。
  rows.find((row) => row.id === 'quiet-doge')!.line = ['100', '0', '-99']
  await expect(all.nth(1)).toHaveAttribute('data-instance', 'quiet-doge', { timeout: 10_000 })
})

test('run-center-fleet：指着的拒单被新的挤掉，图上的十字线收起', async ({ page, engine, rig: _rig }) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 1600, height: 1000 })
  await openApp(page)
  const center = await openRunCenter(page)
  const reject = (n: number) =>
    engine.send({
      v: 2,
      type: 'order.submit',
      instance_id: 'mid-eth',
      client_order_id: `c-${n}`,
      instrument: 'NONE-USDT-SWAP.OKX',
      side: 'buy',
      order_type: 'market',
      qty: '1',
      reduce_only: false,
    })
  // 服务只留最近 50 条：填满以后再来一条，最早的那条就没了。
  for (let n = 0; n < 50; n += 1) reject(n)
  const rejects = page.locator('.kc-run-reject')
  await expect(rejects).toHaveCount(50, { timeout: 20_000 })
  await center.getByRole('button', { name: /联动/ }).first().click()
  await page.getByRole('menuitemcheckbox', { name: '组内同步：十字线' }).click()
  await page.keyboard.press('Escape')
  await expect(center.getByText('把运行中心和一张图表联动')).toHaveCount(0)
  // 当成另一个窗口里的图来听：十字线对到哪、收没收。
  await page.evaluate(() => {
    const heard = window as unknown as { crosshair?: unknown }
    new BroadcastChannel('katana.console.link').onmessage = ({ data }) => {
      if (data?.message?.type === 'crosshair') heard.crosshair = data.message.at
    }
  })
  const crosshair = () => page.evaluate(() => (window as unknown as { crosshair?: unknown }).crosshair)
  await rejects.last().hover()
  await expect.poll(crosshair).toMatchObject({ symbol: 'NONEUSDT-PERP.OKX' })
  reject(100)
  await expect.poll(crosshair, { timeout: 10_000 }).toBeNull()
})
