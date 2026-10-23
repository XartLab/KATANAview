// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { emptyWorkspaceState, serializeWorkspaceState } from '../src/workspace/model'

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
  await page.goto('/')
  await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible()
}

const addChart = (page: Page) =>
  page.evaluate(() => window.katana!.connect({ kind: 'script', name: 'e2e' }).addPanel('chart'))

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
