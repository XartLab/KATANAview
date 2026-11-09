// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { emptyWorkspaceState, serializeWorkspaceState } from '../src/workspace/model'
import { openApp } from './enter-app'

// 「Agent 生成 · 未核对」（#712）在完整界面里：Agent 经 window.katana 加的分析工具面板、图表上的图层带一枚常驻的「Agent · 未核对」；
// 人点开它、点「标为已核对」才消失，存档里跟着变，刷新后保持。断言用户看到的（算出来的可见性与尺寸）与存档里的。
test.use({ baseURL: APP_ORIGIN })
test.setTimeout(60_000)

const ARCHIVE_KEY = 'katana.console.workspace.v1'
const PREFS_KEY = 'katana.console.prefs.v1'

test.beforeEach(async ({ context }) => {
  // 两个空格子的工作区起步；这个 Agent 的「改面板」预先设成允许（不试穿，直接存）。
  await context.addInitScript(
    ([archiveKey, raw, prefsKey]) => {
      if (location.protocol !== 'http:') return
      if (localStorage.getItem(archiveKey) === null) localStorage.setItem(archiveKey, raw)
      if (localStorage.getItem(prefsKey) !== null) return
      const grant = { name: 'e2e', kind: 'script', levels: { panels: 'allow' }, scope: 'all', createdAt: 1 }
      localStorage.setItem(
        prefsKey,
        JSON.stringify({ agentPermissions: { version: 1, agents: { 'script:e2e': grant } } }),
      )
    },
    [ARCHIVE_KEY, serializeWorkspaceState(emptyWorkspaceState()), PREFS_KEY] as const,
  )
})

async function open(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openApp(page)
  await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible()
}

/** 用户真看得见：算出来的样式可见、不透明，盒子有面积。 */
async function expectSeen(mark: Locator) {
  await expect(mark).toBeVisible()
  const seen = await mark.evaluate((element) => {
    const style = getComputedStyle(element)
    const box = element.getBoundingClientRect()
    return {
      visibility: style.visibility,
      display: style.display,
      opacity: Number(style.opacity),
      width: box.width,
      height: box.height,
    }
  })
  expect(seen.visibility).toBe('visible')
  expect(seen.display).not.toBe('none')
  expect(seen.opacity).toBeGreaterThan(0.5)
  expect(seen.width).toBeGreaterThan(40)
  expect(seen.height).toBeGreaterThan(10)
}

type Mark = { origin?: { kind: string; agent: string }; verified?: boolean }
type Saved = {
  workspaces: {
    layout: { panes: { widgets: (Mark & { id: string; config: { layers: (Mark & { id: string })[] } })[] }[] }
  }[]
}
const savedWidget = (page: Page, id: string) =>
  page.evaluate(
    ([key, widgetId]) => {
      const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as Saved | null
      return saved?.workspaces
        .flatMap((item) => item.layout.panes.flatMap((pane) => pane.widgets))
        .find((widget) => widget.id === widgetId)
    },
    [ARCHIVE_KEY, id] as const,
  )

// Agent 交的分析工具（决策记录 0011 的 A2UI 定义）：只看涨跌。
const TOOL = {
  title: '只看涨跌',
  components: [
    { id: 'root', component: 'Column', children: ['day'] },
    {
      id: 'day',
      component: 'Readout',
      label: '24 小时涨跌',
      format: 'percent',
      value: { '@call': 'quote', args: { symbol: { '@path': '/symbol' }, field: 'change24h' } },
    },
  ],
}

test('agent-verify-tool-panel', async ({ page }) => {
  await open(page)
  const id = await page.evaluate((definition) => {
    const agent = window.katana!.connect({ kind: 'script', name: 'e2e' })
    const added = agent.addPanel('analysis') as { ok: boolean; widgetId: string }
    // Agent 自己说「已核对」：不认。
    agent.exec(added.widgetId, { type: 'set', key: 'definition', value: definition })
    agent.exec(added.widgetId, { type: 'verify' } as never)
    return added.widgetId
  }, JSON.stringify(TOOL))

  const pane = page
    .locator('.kc-pane')
    .filter({ has: page.locator('.kc-panel-header') })
    .first()
  const mark = page.locator('.kc-panel-header').getByRole('button', { name: 'Agent · 未核对' })
  await expect(mark).toHaveCount(1)
  await expectSeen(mark)
  await expect(pane).toBeVisible()
  expect(await savedWidget(page, id)).toMatchObject({ origin: { kind: 'agent', agent: 'script:e2e' }, verified: false })

  await mark.click()
  const popup = page.getByRole('dialog', { name: 'Agent 生成 · 未核对' })
  await expect(popup).toContainText('Agent script:e2e')
  await popup.getByRole('button', { name: '标为已核对' }).click()
  await expect(mark).toHaveCount(0)
  expect(await savedWidget(page, id)).toMatchObject({ verified: true })

  await page.reload()
  await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible()
  await expect(page.locator('.kc-panel-header').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Agent · 未核对' })).toHaveCount(0)
  expect(await savedWidget(page, id)).toMatchObject({ verified: true })

  // Agent 再改它：回到未核对，标记又出来。
  await page.evaluate((widgetId) => {
    window.katana!.connect({ kind: 'script', name: 'e2e' }).exec(widgetId, { type: 'set', key: 'count', value: 300 })
  }, id)
  await expectSeen(page.locator('.kc-panel-header').getByRole('button', { name: 'Agent · 未核对' }))
})

test('agent-verify-chart-layer', async ({ page }) => {
  await open(page)
  // Agent 加一张图表、往上加一个 RSI：标题栏一枚（面板）、图例里一枚（图层），各核对各的。
  const chartId = await page.evaluate(() => {
    const agent = window.katana!.connect({ kind: 'script', name: 'e2e' })
    const { widgetId } = agent.addPanel('chart') as { ok: boolean; widgetId: string }
    agent.exec(widgetId, { type: 'symbol', symbol: 'SIM1USDT-PERP.SIM' })
    agent.exec(widgetId, { type: 'addLayer', ref: 'rsi' })
    return widgetId
  })
  const headerMark = page.locator('.kc-panel-header').getByRole('button', { name: 'Agent · 未核对' })
  const legendMark = page.locator('.kc-legend').getByRole('button', { name: 'Agent · 未核对' })
  await expectSeen(legendMark)
  await expectSeen(headerMark)

  await legendMark.click()
  await page.getByRole('dialog', { name: 'Agent 生成 · 未核对' }).getByRole('button', { name: '标为已核对' }).click()
  await expect(legendMark).toHaveCount(0)
  await expect(headerMark).toHaveCount(1)
  const saved = await savedWidget(page, chartId)
  expect(saved).toMatchObject({ verified: false })
  expect(saved?.config.layers.at(-1)).toMatchObject({ origin: { agent: 'script:e2e' }, verified: true })
  await page.reload()
  await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible()
  await expectSeen(headerMark)
  await expect(page.locator('.kc-legend').first()).toBeVisible()
  await expect(legendMark).toHaveCount(0)
})
