// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, SIM1, openPanel } from './support'

// 告警面板（#40）：四条不同状态的告警与两条触发记录。告警走测试台里跟应用同一个告警纯函数，所以停止、恢复、删除都会真改；
// 建告警窗是外壳的，测试台只记下面板要打开它。时间固定，「创建」「最近触发」的时刻每次一样（测试台的时区是 UTC）。

const MINUTE = 60_000
const alert = (id: string, symbol: string, status: string, patch: Record<string, unknown> = {}) => ({
  id,
  symbol,
  condition: 'above',
  price: 100_000,
  repeat: 'once',
  expiresAt: null,
  note: '',
  status,
  createdAt: FIXED_TIME - 60 * MINUTE,
  armedAt: FIXED_TIME - 60 * MINUTE,
  triggeredAt: null,
  ...patch,
})
const BOOK = {
  alerts: [
    alert('a', SIM1, 'active', { note: '突破前高', expiresAt: FIXED_TIME + 24 * 60 * MINUTE }),
    alert('b', 'SIM2USDT-PERP.SIM', 'triggered', {
      condition: 'below',
      price: 5_400,
      createdAt: FIXED_TIME - 50 * MINUTE,
      triggeredAt: FIXED_TIME - 5 * MINUTE,
    }),
    alert('c', 'SIM3USDT.SIM', 'stopped', { repeat: 'every', price: 2_500, createdAt: FIXED_TIME - 40 * MINUTE }),
    alert('d', 'SIM4USDT.SIM', 'expired', {
      price: 0.3,
      createdAt: FIXED_TIME - 30 * MINUTE,
      expiresAt: FIXED_TIME - 10 * MINUTE,
    }),
  ],
  log: [
    {
      id: 't2',
      alert: 'b',
      symbol: 'SIM2USDT-PERP.SIM',
      condition: 'below',
      price: 5_400,
      at: FIXED_TIME - 5 * MINUTE,
      last: 5_399.5,
    },
    {
      id: 't1',
      alert: 'x',
      symbol: SIM1,
      condition: 'above',
      price: 95_000,
      at: FIXED_TIME - 20 * MINUTE,
      last: 95_000.8,
    },
  ],
}
const rows = (page: Page) => page.locator('.kc-alerts-row')
const status = (page: Page, i: number) => rows(page).nth(i).locator('.kc-alerts-status')

test('alerts', async ({ page }) => {
  // 新建的在前：过期（SIM4）、停止（SIM3）、已触发（SIM2）、生效（SIM1）。
  await openPanel(page, { kind: 'alerts', symbol: SIM1, group: 'A', alerts: BOOK, width: 760, height: 280 })
  await expect(rows(page)).toHaveCount(4)
  await expect(page.locator('.kc-alerts-status')).toHaveText(['已过期', '已停止', '已触发', '生效'])
  await expect(rows(page).nth(3).locator('.kc-alerts-num')).toHaveText('上穿 100,000.0')
})

test('alerts-actions', async ({ page }) => {
  await openPanel(page, { kind: 'alerts', symbol: null, group: 'A', alerts: BOOK, width: 760 })
  // 停止生效的、恢复停止的、删掉过期的。
  await rows(page)
    .nth(3)
    .getByRole('button', { name: /^停止/ })
    .click()
  await expect(status(page, 3)).toHaveText('已停止')
  await rows(page)
    .nth(1)
    .getByRole('button', { name: /^恢复/ })
    .click()
  await expect(status(page, 1)).toHaveText('生效')
  // 过了到期时间的恢复不了：下面说一句（带上是哪个品种）；告警一变这句就撤掉。
  await rows(page)
    .nth(0)
    .getByRole('button', { name: /^恢复/ })
    .click()
  await expect(page.locator('.kc-alerts-message')).toHaveText('SIM4USDT：已经过了到期时间，先改一个新的到期时间')
  await rows(page)
    .nth(0)
    .getByRole('button', { name: /^删除/ })
    .click()
  await expect(rows(page)).toHaveCount(3)
  await expect(page.locator('.kc-alerts-message')).toHaveText('')
  // 点一行在联动的图上打开那个品种，那一行标出来；行尾的按钮不算。双击、编辑按钮打开编辑窗。
  await rows(page).nth(1).click()
  await expect(rows(page).nth(1)).toHaveClass(/is-opened/)
  await rows(page)
    .nth(2)
    .getByRole('button', { name: /^编辑/ })
    .click()
  await rows(page).nth(0).dblclick()
  expect(await page.evaluate(() => window.panelHarness.actions)).toEqual([
    { type: 'symbol', symbol: 'SIM2USDT-PERP.SIM' },
    { type: 'symbol', symbol: 'SIM3USDT.SIM' },
  ])
  expect(await page.evaluate(() => window.panelHarness.dialogs)).toEqual([
    { type: 'alert', id: 'a' },
    { type: 'alert', id: 'c' },
  ])
  // 品种名是按钮，键盘也能打开。
  await rows(page).nth(2).getByRole('button', { name: 'SIM1USDT.P', exact: true }).press('Enter')
  await expect(rows(page).nth(2)).toHaveClass(/is-opened/)
  // 存下来的（按建的先后）：SIM1 停了、SIM2 还是已触发、SIM3 恢复了，SIM4 删了。
  expect(await page.evaluate(() => window.panelHarness.alerts().alerts.map((item) => [item.id, item.status]))).toEqual([
    ['a', 'stopped'],
    ['b', 'triggered'],
    ['c', 'active'],
  ])
})

test('alerts-filter', async ({ page }) => {
  // 按状态筛（工具条上的「状态」，测试台不画工具条，直接给设置）；筛着时页签写「显示的 / 全部」。
  await openPanel(page, { kind: 'alerts', symbol: null, alerts: BOOK, settings: { status: 'active' } })
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).first().locator('.kc-alerts-open')).toHaveText('SIM1USDT.P')
  await expect(page.getByRole('button', { name: '提醒 1 / 4' })).toBeVisible()
})

test('alerts-filter-empty', async ({ page }) => {
  // 筛到一条都没有：说清是被筛选挡住了，一下回到全部。
  await openPanel(page, {
    kind: 'alerts',
    symbol: null,
    alerts: { alerts: BOOK.alerts.slice(0, 3), log: [] },
    settings: { status: 'expired' },
  })
  await expect(page.getByText('没有「已过期」的提醒')).toBeVisible()
  await expect(page.getByText('一共 3 条提醒，都被状态筛选挡住了。')).toBeVisible()
  await page.getByRole('button', { name: '看全部' }).click()
  await expect(rows(page)).toHaveCount(3)
})

test('alerts-log', async ({ page }) => {
  await openPanel(page, { kind: 'alerts', symbol: null, group: 'A', alerts: BOOK, width: 760, height: 220 })
  await page.getByRole('button', { name: '触发记录 2' }).click()
  await expect(rows(page)).toHaveCount(2)
  // 成交价按品种精度（SIM2 两位）。
  await expect(rows(page).first().locator('.kc-alerts-num')).toHaveText('5,399.50')
  // 点一条记录也在联动的图上打开那个品种。
  await rows(page).first().click()
  expect(await page.evaluate(() => window.panelHarness.actions)).toEqual([
    { type: 'symbol', symbol: 'SIM2USDT-PERP.SIM' },
  ])
  await page.getByRole('button', { name: '清空记录' }).click()
  await expect(page.getByText('还没有触发记录')).toBeVisible()
})

// 两个工作区里的三台智能磁带：提醒存成磁带的图层（#36），告警面板把它们列在「磁带提醒」页，每条一个开关。
const tape = (id: string, symbol: string | null, layers: unknown[], patch: Record<string, unknown> = {}) => ({
  id,
  kind: 'smartTape',
  symbol,
  group: 'A',
  config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers, template: null },
  ...patch,
})
const WORKSPACES = [
  {
    id: 'w1',
    name: '盯盘',
    widgets: [
      tape('t1', SIM1, [
        {
          id: 'a1',
          ref: 'alert',
          hidden: false,
          params: { mode: 'cumulative', min: 50_000, sound: true, tone: 'mid' },
        },
        { id: 'a2', ref: 'alert', hidden: true, params: { mode: 'bestBid', min: 1, max: 3, color: '#3aa0ff' } },
      ]),
      {
        id: 'c1',
        kind: 'chart',
        symbol: SIM1,
        group: 'A',
        config: {
          settings: {},
          columns: [],
          toolbar: { hidden: [], order: [] },
          layers: [{ id: 'ma', ref: 'ma', hidden: false }],
          template: null,
        },
      },
    ],
  },
  {
    id: 'w2',
    name: '复盘',
    widgets: [
      tape(
        't2',
        'SIM2USDT-PERP.SIM',
        [{ id: 'b1', ref: 'alert', hidden: false, params: { mode: 'ask', min: 2, max: 10 } }],
        { title: '大单' },
      ),
      tape('t3', null, [{ id: 'c1', ref: 'alert', hidden: false, params: { mode: 'bid', min: 100_000 } }]),
    ],
  },
]

test('alerts-tape', async ({ page }) => {
  await openPanel(page, {
    kind: 'alerts',
    symbol: SIM1,
    group: 'A',
    alerts: BOOK,
    workspaces: WORKSPACES,
    width: 760,
    height: 220,
  })
  await page.getByRole('button', { name: 'Smart Tape 提醒 4' }).click()
  await expect(rows(page)).toHaveCount(4)
  const switches = page.getByRole('switch')
  await expect(switches).toHaveCount(4)
  await expect(switches.nth(0)).toBeChecked()
  await expect(switches.nth(1)).not.toBeChecked()
  // 磁带在哪：改过名的带名字，同一工作区几台没改名的带第几台；没选品种的写出来。
  await expect(page.locator('.kc-alerts-symbol small')).toHaveText(['盯盘', '盯盘', '复盘 · 大单', '复盘 · 磁带 2'])
  await expect(rows(page).nth(3).locator('.kc-alerts-symbol b')).toHaveText('未选品种')
  // 开关改的是那台磁带的图层（跟在磁带里开关一样）；点开关不算点这一行。
  await page.getByRole('switch', { name: '启用：盯盘 SIM1USDT.P 2. 买一挂单量 1–3' }).click()
  await page.getByRole('switch', { name: '启用：复盘 · 大单 SIM2USDT.P 1. Ask（主动买） 2–10' }).click()
  await expect(switches.nth(1)).toBeChecked()
  await expect(switches.nth(2)).not.toBeChecked()
  expect(await page.evaluate(() => window.panelHarness.layers())).toEqual({
    t1: [expect.objectContaining({ id: 'a1', hidden: false }), expect.objectContaining({ id: 'a2', hidden: false })],
    c1: [expect.objectContaining({ id: 'ma', hidden: false })],
    t2: [expect.objectContaining({ id: 'b1', hidden: true })],
    t3: [expect.objectContaining({ id: 'c1', hidden: false })],
  })
  expect(await page.evaluate(() => window.panelHarness.actions)).toEqual([])
  // 点一行在联动的图上打开那台磁带的品种；没选品种的那台点了不动。
  await rows(page).nth(3).click()
  await rows(page).nth(2).click()
  expect(await page.evaluate(() => window.panelHarness.actions)).toEqual([
    { type: 'symbol', symbol: 'SIM2USDT-PERP.SIM' },
  ])
})

test('alerts-tape-empty', async ({ page }) => {
  await openPanel(page, { kind: 'alerts', symbol: null })
  await page.getByRole('button', { name: 'Smart Tape 提醒 0' }).click()
  await expect(page.getByText('还没有 Smart Tape 提醒')).toBeVisible()
  await expect(page.getByText('Smart Tape 提醒在它的磁带面板开着时才看', { exact: false })).toBeVisible()
})

test('alerts-empty', async ({ page }) => {
  // 没有告警：说明从哪里建；没选品种时「新建告警…」先打开品种搜索。
  await openPanel(page, { kind: 'alerts', symbol: null })
  await expect(page.getByText('还没有提醒')).toBeVisible()
  await page.getByRole('button', { name: '新建提醒…' }).click()
  expect(await page.evaluate(() => window.panelHarness.dialogs)).toEqual([{ type: 'instruments' }])
})

test('alerts-toast-position', async ({ page }) => {
  // 弹出提示的位置与条数（#747，设置 › 告警）：设到左上后触发一条，提示框整个落在视口左上四分之一；最多 2 条时连发 3 条只留 2 条。
  // 测试台的时间是固定的，提示不会按时长收起，留下几条只看条数上限。
  await openPanel(page, { kind: 'alerts', symbol: null, toasts: true })
  // 提示框 340 宽：视口要比两倍宽，「左上四分之一」才放得下。
  await page.setViewportSize({ width: 1280, height: 800 })
  const toasts = page.locator('.kc-toast')
  // 提示的容器是常驻的 live region（assertive，对应 main 上 Base UI 的 priority: 'high'）：先在场、里面还没有条目，新插入的条目才会被读屏器播报。
  const live = page.getByRole('region', { name: '提示' })
  await expect(live).toHaveAttribute('aria-live', 'assertive')
  await expect(live).toHaveAttribute('aria-relevant', 'additions')
  await expect(toasts).toHaveCount(0)
  await page.evaluate(() => window.panelHarness.toastPrefs({ toastPosition: 'top-left' }))
  await page.evaluate((symbol) => window.panelHarness.fireAlert(symbol, 100_000), SIM1)
  await expect(toasts).toHaveCount(1)
  await expect(live.locator('.kc-toast')).toHaveCount(1)
  await expect(toasts.first()).toBeVisible()
  // 等弹出动画走完再量（连续两次量到的一样）。
  let last = ''
  for (let same = 0; same < 3;) {
    const box = JSON.stringify(await toasts.first().evaluate((node) => node.getBoundingClientRect()))
    same = box === last ? same + 1 : 0
    last = box
    await page.waitForTimeout(60)
  }
  const box = JSON.parse(last) as DOMRect
  const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  expect(box.width).toBeGreaterThan(0)
  expect(box.height).toBeGreaterThan(0)
  expect(box.left).toBeGreaterThanOrEqual(0)
  expect(box.top).toBeGreaterThanOrEqual(0)
  expect(box.right).toBeLessThanOrEqual(view.width / 2)
  expect(box.bottom).toBeLessThanOrEqual(view.height / 2)

  await page.evaluate(() => window.panelHarness.toastPrefs({ toastMax: 2 }))
  await page.evaluate((symbol) => window.panelHarness.fireAlert(symbol, 101_000), SIM1)
  await page.evaluate((symbol) => window.panelHarness.fireAlert(symbol, 102_000), SIM1)
  await expect(toasts).toHaveCount(2)
  // 留下的是最新的两条（新的在上面）。
  await expect(page.locator('.kc-toast-title')).toHaveText([/102,?000/, /101,?000/])
})
