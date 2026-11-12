// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { emptyWorkspaceState, serializeWorkspaceState } from '../src/workspace/model'
import { openApp } from './enter-app'
import { tokenColor } from './token-color'

// 试穿（#658，决策记录 0037）在完整界面里：Agent 的「改面板」是「先问」时，它加的格子立刻画出来、带「试穿」标记，
// 顶上一条「接受 / 还原」；存档里没有。还原就没了、刷新也没有；接受才存，刷新后还在。断言用户看到的与存档里的。
test.use({ baseURL: APP_ORIGIN })
test.setTimeout(60_000)

const ARCHIVE_KEY = 'katana.console.workspace.v1'
const PREFS_KEY = 'katana.console.prefs.v1'

test.beforeEach(async ({ context }) => {
  // 两个空格子的工作区起步；预先在存储里把这个 Agent 的「改面板」设成先问（跟用户在设置里选是同一份数据）。
  await context.addInitScript(
    ([archiveKey, raw, prefsKey]) => {
      if (location.protocol !== 'http:') return
      if (localStorage.getItem(archiveKey) === null) localStorage.setItem(archiveKey, raw)
      if (localStorage.getItem(prefsKey) !== null) return
      const grant = { name: 'e2e', kind: 'script', levels: { panels: 'ask' }, scope: 'all', createdAt: 1 }
      localStorage.setItem(
        prefsKey,
        JSON.stringify({ agentPermissions: { version: 1, agents: { 'script:e2e': grant } } }),
      )
    },
    [ARCHIVE_KEY, serializeWorkspaceState(emptyWorkspaceState()), PREFS_KEY] as const,
  )
})

type Saved = { workspaces: { layout: { panes: { widgets: { kind: string }[] }[] } }[] }
const savedKinds = (page: Page) =>
  page.evaluate((key) => {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as Saved | null
    return saved?.workspaces.flatMap((item) => item.layout.panes.flatMap((pane) => pane.widgets.map((w) => w.kind)))
  }, ARCHIVE_KEY)

async function open(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openApp(page)
  await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible()
}

const addChart = (page: Page) =>
  page.evaluate(() => window.katana!.connect({ kind: 'script', name: 'e2e' }).addPanel('chart'))

test('agent-hand: Agent 写过的格子四角亮起琥珀括号、一道扫描线扫过，过一会儿自己退掉；连着写不重放、退掉以后再写从头放', async ({
  page,
}) => {
  await open(page)
  await expect(page.locator('.kc-pane-agent')).toHaveCount(0)
  const added = (await addChart(page)) as { ok: boolean; status: string; widgetId?: string }
  expect(added).toMatchObject({ ok: true, status: 'trial' })

  // 只有 Agent 加的那一格亮，原来的空格子不亮。
  const hand = page.locator('.kc-pane-agent')
  await expect(hand).toHaveCount(1)
  await expect(hand).toBeVisible()
  // 四个角各一个括号，琥珀色（tokens.css 的 --signal-amber，按当前主题取），贴着格子的四角；扫描线跟格子一样宽。
  const corners = hand.locator('i')
  await expect(corners).toHaveCount(4)
  const amber = await tokenColor(page, '--signal-amber')
  for (const corner of await corners.all()) await expect(corner).toHaveCSS('border-top-color', amber)
  const pane = page.locator('.kc-pane').filter({ has: hand })
  const [paneBox, handBox, scanBox] = await Promise.all([
    pane.boundingBox(),
    hand.boundingBox(),
    hand.locator('b').boundingBox(),
  ])
  expect(handBox?.width).toBe(paneBox?.width)
  expect(handBox?.height).toBe(paneBox?.height)
  expect(scanBox?.width).toBe(paneBox?.width)
  // 括号扣上以后停在角上（动画放完，位移归零）。
  await expect
    .poll(() => corners.first().evaluate((el) => getComputedStyle(el).transform))
    .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/)
  if (process.env.AGENT_HAND_SHOT) await page.screenshot({ path: process.env.AGENT_HAND_SHOT })
  const first = await hand.getAttribute('data-agent-touch')

  // 连着写（这一层还在时 Agent 又改了一下）：号变了，但括号不从头放（还是原来那几个元素、位移还是零），只把停留续上。
  const write = (hidden: boolean) =>
    page.evaluate(
      ([widgetId, hide]) =>
        window
          .katana!.connect({ kind: 'script', name: 'e2e' })
          .exec(widgetId as string, { type: 'tool', id: 'screenshot', hidden: hide as boolean }),
      [added.widgetId!, hidden] as const,
    )
  await corners.first().evaluate((el) => el.setAttribute('data-seen', 'yes'))
  expect(await write(true)).toMatchObject({ ok: true })
  await expect.poll(() => hand.getAttribute('data-agent-touch')).not.toBe(first)
  await expect(corners.first()).toHaveAttribute('data-seen', 'yes')
  await expect(hand).toHaveAttribute('data-beat', 'odd')
  await expect(hand).toHaveCSS('animation-name', 'kc-pane-agent-linger-again')
  expect(await corners.first().evaluate((el) => getComputedStyle(el).transform)).toMatch(
    /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/,
  )

  // 过一会儿自己退掉：停留放完，这一层卸掉。
  await expect(hand).toHaveCount(0, { timeout: 8000 })

  // 退掉以后再写一次：是新的一串，从头放，又看得见。
  expect(await write(false)).toMatchObject({ ok: true })
  await expect(hand).toBeVisible()
  await expect(hand).toHaveAttribute('data-beat', 'even')
  await expect(corners.first()).not.toHaveAttribute('data-seen', 'yes')
})

test('agent-settle: 接受后那一格盖上橙色的「已接受」、括号换成信号橙；还原留下来的格子盖琥珀色的「已还原」', async ({
  page,
}) => {
  await open(page)
  const bar = page.getByRole('region', { name: 'Agent 试穿' })
  // 先由人开一张图（不是试穿）：之后 Agent 改它，还原时这一格还在，看得到「已还原」。
  await page.getByRole('button', { name: '选择一个面板' }).first().click()
  await page.getByRole('menuitem', { name: '图表', exact: true }).click()
  await expect(page.getByRole('button', { name: '选择品种' })).toBeVisible()
  const widgetId = await page.evaluate(() => {
    const agent = window.katana!.connect({ kind: 'script', name: 'e2e' })
    const all = JSON.stringify(agent.describe())
    return /"id":"([^"]+)","kind":"chart"/.exec(all)?.[1] ?? /"kind":"chart","id":"([^"]+)"/.exec(all)?.[1] ?? ''
  })
  expect(widgetId).not.toBe('')
  const hide = () =>
    page.evaluate(
      (id) =>
        window
          .katana!.connect({ kind: 'script', name: 'e2e' })
          .exec(id, { type: 'tool', id: 'screenshot', hidden: true }),
      widgetId,
    )
  const hand = page.locator('.kc-pane-agent')
  const stamp = hand.locator('em')

  // 试穿条从顶栏下面滑进来。
  expect(await hide()).toMatchObject({ ok: true, status: 'trial' })
  await expect(bar).toBeVisible()
  // 入场是过渡（能打断），动的是位移和透明度；落定以后回到原位。
  await expect(bar).toHaveCSS('transition-property', 'transform, opacity')
  await expect
    .poll(() => bar.evaluate((el) => getComputedStyle(el).transform))
    .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/)
  await expect(hand).toHaveClass(/is-touch/)
  await expect(stamp).toHaveCount(0)

  // 还原：格子还在，盖琥珀色的「已还原」，没有扫描线。
  await bar.getByRole('button', { name: '还原' }).click()
  await expect(bar).toBeHidden()
  await expect(hand).toHaveClass(/is-revert/)
  await expect(stamp).toHaveText('已还原')
  await expect(stamp).toHaveCSS('color', await tokenColor(page, '--signal-amber'))
  await expect(hand.locator('b')).toHaveCount(0)
  if (process.env.AGENT_REVERT_SHOT) await page.screenshot({ path: process.env.AGENT_REVERT_SHOT })

  // 再来一次，这回接受：章是信号橙的「已接受」，四个括号也换成信号橙；章落定以后不再缩放。
  expect(await hide()).toMatchObject({ ok: true, status: 'trial' })
  await bar.getByRole('button', { name: '接受' }).click()
  await expect(bar).toBeHidden()
  await expect(hand).toHaveClass(/is-accept/)
  await expect(stamp).toHaveText('已接受')
  const orange = await tokenColor(page, '--signal-orange')
  await expect(stamp).toHaveCSS('color', orange)
  for (const corner of await hand.locator('i').all()) await expect(corner).toHaveCSS('border-top-color', orange)
  await expect.poll(() => stamp.evaluate((el) => getComputedStyle(el).scale)).toMatch(/^(none|1)$/)
  // 章在格子里、水平居中。
  const [paneBox, stampBox] = await Promise.all([
    page.locator('.kc-pane').filter({ has: hand }).boundingBox(),
    stamp.boundingBox(),
  ])
  const paneMid = (paneBox?.x ?? 0) + (paneBox?.width ?? 0) / 2
  const stampMid = (stampBox?.x ?? 0) + (stampBox?.width ?? 0) / 2
  expect(Math.abs(paneMid - stampMid)).toBeLessThanOrEqual(1)
  if (process.env.AGENT_ACCEPT_SHOT) await page.screenshot({ path: process.env.AGENT_ACCEPT_SHOT })
  // 过一会儿整层淡掉、卸掉。
  await expect(hand).toHaveCount(0, { timeout: 6000 })
})

test('agent-trial-revert', async ({ page }) => {
  await open(page)
  const bar = page.getByRole('region', { name: 'Agent 试穿' })
  await expect(bar).toBeHidden()
  expect(await addChart(page)).toMatchObject({ ok: true, status: 'trial' })

  // 画出来了：格子头上有「试穿」，顶上一条写改了几处；存档里还没有。
  await expect(bar.getByRole('status')).toHaveText('Agent e2e 改了 1 处，还没存进工作区')
  const mark = page.locator('.kc-pane').getByText('试穿', { exact: true })
  await expect(mark).toBeVisible()
  await expect(page.getByRole('button', { name: '选择品种' })).toBeVisible()
  expect(await savedKinds(page)).toEqual([])

  await bar.getByRole('button', { name: '还原' }).click()
  await expect(bar).toBeHidden()
  await expect(mark).toBeHidden()
  await expect(page.getByRole('button', { name: '选择品种' })).toBeHidden()
  await page.reload()
  await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible()
  await expect(page.getByRole('button', { name: '选择品种' })).toBeHidden()
  expect(await savedKinds(page)).toEqual([])
})

test('agent-trial-accept', async ({ page }) => {
  await open(page)
  expect(await addChart(page)).toMatchObject({ ok: true, status: 'trial' })
  const bar = page.getByRole('region', { name: 'Agent 试穿' })
  await bar.getByRole('button', { name: '接受' }).click()
  await expect(bar).toBeHidden()
  await expect(page.locator('.kc-pane').getByText('试穿', { exact: true })).toBeHidden()
  expect(await savedKinds(page)).toEqual(['chart'])
  await page.reload()
  await expect(page.getByRole('button', { name: '选择品种' })).toBeVisible()
})

// 一次交出整个工作区（#659）：Agent 交一份三格的规格（左自选，右上图表、右下盘口，同一联动组）→ 试穿 → 接受 →
// 刷新后三格都在；联动生效：给图表换品种，三格都跟着。
test('agent-trial-whole-workspace', async ({ page }) => {
  await open(page)
  const desk = {
    name: '复盘台',
    layout: {
      split: 'row',
      ratio: 0.3,
      children: [
        { panels: [{ kind: 'watchlist', group: 'A' }] },
        {
          split: 'column',
          children: [{ panels: [{ kind: 'chart', group: 'A' }] }, { panels: [{ kind: 'dom', group: 'A' }] }],
        },
      ],
    },
  }
  const result = await page.evaluate(
    (spec) => window.katana!.connect({ kind: 'script', name: 'e2e' }).setWorkspace(spec),
    desk,
  )
  expect(result).toMatchObject({ ok: true, status: 'trial' })
  const bar = page.getByRole('region', { name: 'Agent 试穿' })
  await expect(page.locator('.kc-pane').getByText('试穿', { exact: true })).toHaveCount(3)
  const tabs = page.getByRole('navigation', { name: '工作区' })
  await expect(tabs.getByText('复盘台')).toBeVisible()
  expect(await savedKinds(page)).toEqual([])
  await bar.getByRole('button', { name: '接受' }).click()
  await expect(bar).toBeHidden()

  await page.reload()
  await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible()
  expect(await savedKinds(page)).toEqual(['watchlist', 'chart', 'dom'])
  await expect(tabs.getByText('复盘台')).toBeVisible()
  await expect(page.locator('.kc-pane')).toHaveCount(3)
  // 联动：给图表换品种（又是一次试穿），三格看的都是它。
  const symbols = await page.evaluate(() => {
    const agent = window.katana!.connect({ kind: 'script', name: 'e2e' })
    const panes = agent.describe().workspaces[0].panes
    agent.exec(panes[1].widgets[0].id, { type: 'symbol', symbol: 'BTCUSDT.BINANCE' })
    return agent.describe().workspaces[0].panes.map((pane) => pane.widgets[0].symbol)
  })
  expect(symbols).toEqual(['BTCUSDT.BINANCE', 'BTCUSDT.BINANCE', 'BTCUSDT.BINANCE'])
  await expect(page.getByRole('button', { name: /BTCUSDT/ }).first()).toBeVisible()
})
