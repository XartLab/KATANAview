// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import { expect as baseExpect, test, type Locator, type Page } from '@playwright/test'
import { EXAMPLE_SCRIPTS } from '../src/analysis/script/examples'
import { openPanel } from './support'

// 鼠标停着不动，指针下的行因筛选、重排、换日换掉（#3670）：悬停要跟到新行上，指针下没有行就没有悬停。
// 每条都用键盘换行，鼠标不碰；判据是「跟把鼠标移开再移回来看到的一样」。旧写法（onPointerEnter / onPointerLeave）每条都红。

const expect = baseExpect.configure({ timeout: 10_000 })
test.describe.configure({ timeout: 90_000 })

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
type Point = { x: number; y: number }

const openTool = (page: Page, tool: string, time = EVENING) =>
  openPanel(page, { kind: 'analysis', symbol: null, width: 1000, height: 560, time, settings: { tool } })

async function pointAt(page: Page, target: Locator): Promise<Point> {
  await target.scrollIntoViewIfNeeded()
  const box = (await target.boundingBox())!
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await page.mouse.move(point.x, point.y, { steps: 3 })
  return point
}

/** 指针下是哪一行：行上写了名字（title）的认名字，数字跳动不算换行；没有行是 null。 */
const rowAt = (page: Page, point: Point, row: string) =>
  page.evaluate(
    ([p, selector]) => {
      const element = document.elementFromPoint(p.x, p.y)?.closest(selector)
      return element?.getAttribute('title') ?? element?.textContent ?? null
    },
    [point, row] as const,
  )

async function press(page: Page, target: Locator, key: string) {
  await target.focus()
  await page.keyboard.press(key)
}

/** 键盘一步步换行，直到指针下换成另一行；悬停要跟移开再移回来一样。至少换到过 times 次。 */
async function follows(
  page: Page,
  {
    point,
    row,
    step,
    read,
    times,
    away = { x: 2, y: 2 },
  }: {
    point: Point
    row: string
    step: (n: number) => Promise<void>
    read: () => Promise<unknown>
    times: number
    away?: Point
  },
) {
  let changed = 0
  for (let n = 0; n < 60 && changed < times; n += 1) {
    const before = await rowAt(page, point, row)
    await step(n)
    // browser-practice-allow fixed-wait: 行滑动换位不到半秒，滑动中指针下会先后经过几行，停了才能比
    await page.waitForTimeout(700)
    if ((await rowAt(page, point, row)) === before) continue
    changed += 1
    const still = await read()
    await page.mouse.move(away.x, away.y)
    await page.mouse.move(point.x, point.y, { steps: 3 })
    await expect.poll(read).toEqual(still)
  }
  expect(changed).toBe(times)
}

test('板块强弱图：键盘换日，图上高亮跟到指针下的板块', async ({ page }) => {
  await page.setViewportSize({ width: 1040, height: 600 })
  await openTool(page, 'cn-board-quadrant')
  const point = await pointAt(page, page.locator('.kc-bq-item').first())
  const on = page.locator('.kc-bq-host circle[data-on], [data-testid="board-quadrant"] circle[data-on]')
  await expect(on).toHaveCount(1)
  await follows(page, {
    point,
    row: '.kc-bq-item',
    step: () => press(page, page.getByRole('slider', { name: '看哪一天' }), 'ArrowLeft'),
    read: () => on.evaluateAll((dots) => dots.map((dot) => `${dot.getAttribute('cx')},${dot.getAttribute('cy')}`)),
    times: 2,
  })
})

test('资金轮动：键盘挪时间，高亮跟到指针下的板块', async ({ page }) => {
  await page.setViewportSize({ width: 1040, height: 600 })
  await openTool(page, 'cn-money-shift')
  const shift = page.getByTestId('money-shift')
  const rows = shift.locator('button.k-twr-row')
  await rows.first().waitFor()
  const point = await pointAt(page, rows.nth(1))
  const lit = shift.locator('.k-twr-row:hover')
  await expect(lit).toHaveCount(1)
  await follows(page, {
    point,
    row: '.k-twr-row',
    step: () => press(page, shift.locator('.k-rs-thumb').last(), 'Shift+ArrowLeft'),
    read: () =>
      lit.evaluateAll((on) => on.map((row) => `${row.getAttribute('title')} ${getComputedStyle(row).backgroundColor}`)),
    times: 2,
  })
})

test('板块轮动：榜单换排序，高亮跟着走', async ({ page }) => {
  await page.setViewportSize({ width: 1140, height: 660 })
  await openTool(page, 'cn-board-rotation', Date.parse('2026-10-22T10:15:00+08:00'))
  const rows = page.locator('.kc-br-rank tbody tr')
  await rows.first().waitFor()
  const point = await pointAt(page, rows.first())
  await follows(page, {
    point,
    row: '.kc-br-rank tbody tr',
    step: (n) =>
      press(page, page.getByRole('button', { name: ['综合', '资金', '活跃'][n % 3]!, exact: true }), 'Enter'),
    read: () => page.locator('.kc-br-rank tr.is-hot').allTextContents(),
    times: 2,
  })
})

test('板块轮动：指着的线被筛掉，别的线不变淡', async ({ page }) => {
  await page.setViewportSize({ width: 1140, height: 660 })
  await openTool(page, 'cn-board-rotation', Date.parse('2026-10-22T10:15:00+08:00'))
  await page.locator('.kc-br-label').first().waitFor()
  const lines = page.locator('.kc-br-line')
  await pointAt(page, page.locator('.kc-br-label text').first())
  await expect(page.locator('.kc-br-line.is-dim')).not.toHaveCount(0)
  const before = await lines.count()
  await press(page, page.getByRole('button', { name: '流出', exact: true }), 'Enter')
  await expect(lines).not.toHaveCount(before)
  await expect(page.locator('.kc-br-line.is-dim')).toHaveCount(0)
})

test('明日连板：指着的票被筛掉，不留着它的高亮', async ({ page }) => {
  await page.setViewportSize({ width: 1040, height: 600 })
  await openTool(page, 'cn-next-seal')
  const items = page.locator('.kc-ns-item')
  await items.first().waitFor()
  for (const [name, key] of [
    ['最晚封板时刻', 'ArrowRight'],
    ['封单占流通盘至少', 'ArrowDown'],
  ] as const)
    for (let n = 0; n < 13; n += 1) await press(page, page.getByRole('slider', { name }), key)
  for (const name of ['含竞价涨停', '含 20% 涨停']) await press(page, page.getByRole('button', { name }), 'Enter')
  await expect(items).toHaveCount(2)
  await pointAt(page, items.nth(1))
  const lit = page.locator('.kc-ns-dot[data-hover], .kc-ns-item[data-hover]')
  await expect(lit).toHaveCount(2)
  await press(page, page.getByRole('button', { name: '含 20% 涨停' }), 'Enter')
  await expect(items).toHaveCount(1)
  await expect(lit).toHaveCount(0)
})

test('自选的财务格：换排序后，小卡换成指针下那一只的', async ({ page }) => {
  await openPanel(page, {
    kind: 'watchlist',
    symbol: null,
    width: 700,
    height: 500,
    time: EVENING,
    columns: [{ id: 'peTtm', visible: true }] as never,
    watchlists: [
      {
        id: 'w',
        name: '自选',
        items: ['004998.XSHE', '605990.XSHG', '004997.XSHE', '605985.XSHG', '309790.XSHE'].map((ref) => ({
          type: 'symbol' as const,
          ref,
        })),
        sort: null,
      },
    ],
  })
  const cells = page.locator('[data-fin="peTtm"]')
  await expect(cells.first()).toHaveText(/\d/, { timeout: 30_000 })
  const card = page.getByTestId('wl-fin-card')
  const point = await pointAt(page, cells.first())
  const old = (await cells.first().textContent())!
  await expect(card).toContainText(old)
  await press(
    page,
    page
      .getByRole('columnheader', { name: /最新价/ })
      .getByRole('button')
      .first(),
    'Enter',
  )
  await expect.poll(() => rowAt(page, point, '[data-fin="peTtm"]')).not.toBe(old)
  await expect(card).toContainText((await rowAt(page, point, '[data-fin="peTtm"]'))!)
})

test('仓位簿横条：指着的仓平掉，剩下的段不变暗', async ({ page }) => {
  await openPanel(page, { kind: 'positions', symbol: 'SIM1USDT-PERP.SIM', width: 1200, height: 600 })
  const act = (action: Record<string, unknown>) =>
    page.evaluate((a) => {
      const w = window as unknown as { e2eAdapter?: (action: never) => { ok: boolean; id?: string } }
      w.e2eAdapter ??= window.panelHarness.ledger.claimAdapter('e2e-hover') as never
      return w.e2eAdapter!(a as never)
    }, action)
  const { id: account } = await act({ type: 'account.create', name: '练习', currency: 'USDT', source: 'sim' })
  const [LONG, SHORT] = ['SIM1USDT-PERP.SIM', 'SIM2USDT-PERP.SIM']
  for (const [ref, base] of [
    [LONG, 'SIM1'],
    [SHORT, 'SIM2'],
  ])
    await act({
      type: 'instrument.upsert',
      spec: { ref, kind: 'linear', base, quote: 'USDT', tickSize: '0.1', contractSize: '1', qtyStep: '0.001' },
    })
  const trade = async (instrument: string, side: string, qty: string, hour: number) => {
    const time = Date.UTC(2026, 9, 1, hour)
    const trades = [{ instrument, side, qty, price: '100', time, fees: [] }]
    expect((await act({ type: 'trade.add', account, trades })).ok).toBe(true)
  }
  await trade(LONG!, 'buy', '8', 1)
  await trade(SHORT!, 'sell', '400', 2)
  const segments = page.locator('.kc-bo-seg')
  await expect(segments).toHaveCount(2, { timeout: 30_000 })
  await pointAt(page, page.getByRole('button', { name: /^多 SIM1/ }))
  await expect(page.locator('.kc-bo-seg.is-dim')).toHaveCount(1)
  await trade(LONG!, 'sell', '8', 3)
  await expect(segments).toHaveCount(1)
  await expect(page.locator('.kc-bo-seg.is-dim')).toHaveCount(0)
})

test('告警提示：点叉关掉一条，后来的照样到时收起', async ({ page }) => {
  const start = Date.UTC(2026, 9, 8, 3)
  await openPanel(page, { kind: 'chart', toasts: true, width: 800, height: 500, time: start })
  await page.evaluate(() => window.panelHarness.toastPrefs({ toastSeconds: 2, autoHide: true, toastMax: 5 }))
  const toasts = page.locator('.kc-toasts [data-slot="toast"]')
  let price = 100
  // 头一批触发当成旧记录不弹，弹出来为止。
  await expect(async () => {
    await page.evaluate((p) => window.panelHarness.fireAlert('SIM1USDT-PERP.SIM', p), (price += 1))
    await expect(toasts.first()).toBeVisible({ timeout: 1000 })
  }).toPass()
  while ((await toasts.count()) > 0) {
    const count = await toasts.count()
    await pointAt(page, toasts.first().getByRole('button').last())
    await page.mouse.down()
    await page.mouse.up()
    await expect(toasts).toHaveCount(count - 1)
  }
  await page.evaluate((p) => window.panelHarness.fireAlert('SIM1USDT-PERP.SIM', p), price + 1)
  await expect(toasts).toHaveCount(1)
  // 新的一条正好弹在指针下（那就该停着），移到提示区外面再算时间。
  await page.mouse.move(20, 20)
  await page.clock.setFixedTime(start + 60_000)
  await expect(toasts).toHaveCount(0)
})

/**
 * 边打字边筛的列表：打字时选中留在第一条（回车加的就是它），鼠标真动了才跟过去。
 * first 是先搜的字，鼠标停到第 at 条上；queries 逐个换着搜，每次指针下都还有一条。
 */
async function typing(
  page: Page,
  { input, rows, first, queries, at }: { input: Locator; rows: Locator; first: string; queries: string[]; at: number },
) {
  await input.fill(first)
  await expect(rows.nth(at)).toBeVisible()
  const point = await pointAt(page, rows.nth(at))
  await expect(rows.nth(at)).toHaveAttribute('aria-selected', 'true')
  const selected = () =>
    rows.evaluateAll((list) => list.findIndex((row) => row.getAttribute('aria-selected') === 'true'))
  const under = () =>
    rows.evaluateAll((list, p) => {
      const target = document.elementFromPoint(p.x, p.y)
      return list.findIndex((row) => row.contains(target))
    }, point)
  for (const query of queries) {
    const count = await rows.count()
    await input.fill(query)
    await expect(rows).not.toHaveCount(count)
    // browser-practice-allow fixed-wait: 查的是「没有发生」：给浏览器时间补派指针事件，旧写法就是这时把选中抢走的
    await page.waitForTimeout(300)
    expect(await selected()).toBe(0)
    const row = await under()
    expect(row).toBeGreaterThan(0)
    await page.mouse.move(point.x + 3, point.y + 1)
    await expect.poll(selected).toBe(row)
    await page.mouse.move(point.x, point.y)
  }
}

for (const [source, first, queries, at] of [
  ['全部指标', 'a', ['r', 'rs', 'ma'], 3],
  ['策略', '', ['rs'], 2],
  ['我的脚本', '', ['a', 'ab', 'b'], 1],
] as const)
  test(`指标库的「${source}」：打字时选中留在第一条，鼠标真动了才跟过去`, async ({ page }) => {
    await page.setViewportSize({ width: 1240, height: 800 })
    await openPanel(page, { kind: 'chart', width: 1100, height: 700, toolbar: true })
    await page.evaluate(async () => {
      for (const name of ['甲a', '乙b', '丙ab', '丁a', '戊b', '己ab'])
        await window.panelHarness.saveScript(name, `//@version=6\nindicator('${name}')\nplot(close)`)
    })
    await page.getByRole('button', { name: /指标/ }).first().click()
    const dialog = page.getByRole('dialog', { name: '指标' })
    await dialog.getByRole('button', { name: source, exact: true }).click()
    const input = dialog.getByRole('textbox', { name: '搜索指标' })
    await typing(page, { input, rows: dialog.getByRole('option'), first, queries: [...queries], at })
  })

test('会话历史：打字时选中留在第一条，鼠标真动了才跟过去', async ({ page }) => {
  await page.addInitScript(() => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      harnessAgent: { connected: 'builtin', url: 'http://127.0.0.1:47331' },
      katanaDesktop: { service: discover, onServiceChanged: () => () => {}, setAppearance: () => {} },
    })
  })
  await openPanel(page, { kind: 'aliceSession', symbol: null, width: 760, height: 640, time: EVENING, toolbar: true })
  const mark = `hv${Date.now().toString(36)}`
  const box = page.getByRole('textbox', { name: '给 Agent 的话' })
  for (const word of ['alpha', 'beta', 'alpha', 'beta']) {
    await box.fill(`${mark} ${word}`)
    await box.press('Enter')
    await expect(page.locator('.kc-chat-log')).toContainText(`Fixture reply to: ${mark} ${word}`, { timeout: 30_000 })
    await page
      .getByRole('button', { name: /新会话|新对话|新建/ })
      .first()
      .click()
  }
  await page.getByRole('button', { name: '历史' }).click()
  const input = page.getByRole('combobox', { name: '搜会话的标题和内容' })
  const rows = page.getByRole('listbox', { name: '历史会话' }).getByRole('option')
  await input.fill(mark)
  await expect(rows).toHaveCount(4, { timeout: 15_000 })
  await typing(page, { input, rows, first: mark, queries: [`${mark} beta`], at: 1 })
})

test('回测交易列表：换排序后，图上标的是指针下那一笔', async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1100 })
  const example = JSON.parse(EXAMPLE_SCRIPTS.find((item) => item.id === 'ma-cross')!.script) as {
    strategy: Record<string, unknown>
  }
  const script = JSON.stringify({
    ...example,
    strategy: { ...example.strategy, initial_capital: 100_000, qty_type: 'fixed', qty_value: 1000 },
  })
  await openPanel(page, {
    kind: 'chart',
    symbol: '004998.XSHE',
    width: 1240,
    height: 420,
    settings: { timeframe: 'D' },
    layers: [{ id: 'l1', ref: 'script', hidden: false, script, params: {} }],
    peer: { kind: 'backtest', symbol: null },
  })
  await page
    .locator('#pane2')
    .getByRole('button', { name: /^交易 \d+$/ })
    .click({ timeout: 60_000 })
  const table = page.locator('#pane2').getByRole('table', { name: /^已平仓/ })
  const rows = table.locator('tbody tr')
  await rows.nth(3).waitFor()
  // 图拉到五年，列表里的每一笔都在图上看得见。
  const chart = page.locator('#pane')
  await chart.getByRole('button', { name: '5Y', exact: true }).click()
  await expect(
    chart
      .getByText('2025', { exact: true })
      .or(chart.getByRole('button', { name: /^W，/ }))
      .first(),
  ).toBeAttached()
  // browser-practice-allow fixed-wait: 图在画布上，周线画完没有元素可等；没画完时两次截图会不一样
  await page.waitForTimeout(2000)
  const point = await pointAt(page, rows.nth(2))
  await follows(page, {
    point,
    row: 'tbody tr',
    step: (n) => press(page, table.getByRole('button', { name: n % 2 ? /^#/ : /^盈亏额/ }), 'Enter'),
    // 标记画在画布上，没有元素可读：比整块图的像素。
    read: async () =>
      createHash('sha1')
        .update(await page.locator('#pane').screenshot({ animations: 'disabled' }))
        .digest('hex'),
    times: 2,
    away: { x: point.x, y: 1095 },
  })
})
