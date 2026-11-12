// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { emptyWorkspaceState, serializeWorkspaceState } from '../src/workspace/model'
import { openApp } from './enter-app'

// 读过外部内容，改动一律先问（#713）在完整界面里：Agent 的「改面板」「改自选」都设成「允许」，它读了新闻，
// 再加面板 → 不是直接加进存档，而是试穿，试穿条写着「读过外部内容：新闻」；改自选 → 进待确认，卡片上写同一句。
// 换一个 session 重连也清不掉；刷新页面以后再加面板，照原来的「允许」直接做。断言用户看到的与存档里的。
test.use({ baseURL: APP_ORIGIN })
test.setTimeout(60_000)

const ARCHIVE_KEY = 'katana.console.workspace.v1'
const PREFS_KEY = 'katana.console.prefs.v1'
const REASON = '读过外部内容：新闻'

test.beforeEach(async ({ context }) => {
  await context.addInitScript(
    ([archiveKey, raw, prefsKey]) => {
      if (location.protocol !== 'http:') return
      if (localStorage.getItem(archiveKey) === null) localStorage.setItem(archiveKey, raw)
      if (localStorage.getItem(prefsKey) !== null) return
      const grant = {
        name: 'e2e',
        kind: 'script',
        levels: { panels: 'allow', watch: 'allow' },
        scope: 'all',
        createdAt: 1,
      }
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

test('agent-external-read-asks-first', async ({ page }) => {
  await open(page)
  // 照文档跑脚本的 Agent：每段脚本重新 connect。
  const read = await page.evaluate(() =>
    window.katana!.connect({ kind: 'script', name: 'e2e', session: 'turn-1' }).dataset('news.items'),
  )
  expect(read).toMatchObject({ ok: false })
  const added = await page.evaluate(() =>
    window.katana!.connect({ kind: 'script', name: 'e2e', session: 'turn-1' }).addPanel('chart'),
  )
  expect(added).toMatchObject({ ok: true, status: 'trial' })

  // 用户看到的：试穿条与原因，格子上的「试穿」；存档里还没有。
  const bar = page.getByRole('region', { name: 'Agent 试穿' })
  await expect(bar.getByRole('status')).toHaveText('Agent e2e 改了 1 处，还没存进工作区')
  await expect(bar.getByText(REASON, { exact: true })).toBeVisible()
  await expect(page.locator('.kc-pane').getByText('试穿', { exact: true })).toBeVisible()
  expect(await savedKinds(page)).toEqual([])

  // 改自选：设的是「允许」，读过新闻，进待确认，卡片上写原因；自选里还没有。
  const queued = await page.evaluate(() =>
    window
      .katana!.connect({ kind: 'script', name: 'e2e', session: 'turn-1' })
      .watchlist({ type: 'create', name: '新闻里的票' }),
  )
  expect(queued).toMatchObject({ ok: true, status: 'pending' })
  // 新的待确认到了弹一条提示（#1803），「查看」打开顶栏「待确认 1」同一个窗；顶栏的按钮一直挂着。
  await expect(page.getByRole('button', { name: /待确认 1/ })).toBeVisible()
  const arrived = page.getByRole('region', { name: '提示' }).locator('.kc-toast', { hasText: '等你确认' })
  await expect(arrived).toContainText('e2e：')
  expect((await arrived.boundingBox())!.height).toBeGreaterThan(0)
  await arrived.getByRole('button', { name: '查看' }).click()
  const card = page.getByRole('list', { name: '待确认' }).getByRole('listitem')
  await expect(card).toHaveCount(1)
  await expect(card.getByText('自选列表：create')).toBeVisible()
  await expect(card.getByText(REASON, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '完成' }).click()

  // 还原试穿；同名换个 session 重连（注入的文字可能让 Agent 这么做）：照样先试穿。
  await bar.getByRole('button', { name: '还原' }).click()
  await expect(bar).toBeHidden()
  const again = await page.evaluate(() =>
    window.katana!.connect({ kind: 'script', name: 'e2e', session: 'turn-2' }).addPanel('chart'),
  )
  expect(again).toMatchObject({ ok: true, status: 'trial' })
  await bar.getByRole('button', { name: '还原' }).click()
  await expect(bar).toBeHidden()

  // 刷新页面以后标记没了：照「允许」直接加，没有试穿条。
  await page.reload()
  await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible()
  const direct = await page.evaluate(() =>
    window.katana!.connect({ kind: 'script', name: 'e2e', session: 'turn-2' }).addPanel('chart'),
  )
  expect(direct).toMatchObject({ ok: true })
  expect(direct).not.toHaveProperty('status')
  await expect(bar).toBeHidden()
  await expect(page.getByRole('button', { name: '选择品种' })).toBeVisible()
  expect(await savedKinds(page)).toEqual(['chart'])
})
