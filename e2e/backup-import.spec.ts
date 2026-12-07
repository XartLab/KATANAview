// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { FIXED_TIME, openPanel } from './support'

// 备份与导入中心（#2777，TSP Y07、Y08）：设置 › 备份与导入里生成备份 → 清空本机（测试页的存档在内存里，重开页面就空了；
// 车道里的任务删掉）→ 导入同一个 ZIP → 工作区、自选、告警、任务都回来。再导一次是同名冲突，选「两个都留」另起一个；
// 导入记录里整批撤回，那一个又没了。只断言用户看得到的与从第二个地方（控制器、本机服务）读回来的。

test.use({ viewport: { width: 1200, height: 900 } })

const TASK = {
  name: '盘后复盘',
  prompt: '收盘后写复盘',
  credential: null,
  tools: [],
  writes: false,
  trigger: { kind: 'afterClose' as const },
  missed: 'skip' as const,
  caps: { maxSteps: 8, maxTokens: 20000, maxDurationSec: 300 },
  enabled: true,
}

async function openSettings(page: Page) {
  await page.goto('/agents.html?service&settings=backup')
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  const dialog = page.getByRole('dialog', { name: '设置' })
  await expect(dialog.getByRole('heading', { name: '备份', exact: true })).toBeVisible()
  return dialog
}

const state = (page: Page) =>
  page.evaluate(async () => {
    const { controller, tasks } = window.agentsHarness
    const { workspace, prefs } = controller.store.state
    return {
      workspaces: workspace.workspaces.map((item) => item.name),
      symbols: prefs.watchlists.flatMap((list) =>
        list.items.flatMap((item) => (item.type === 'symbol' ? [item.ref] : [])),
      ),
      alerts: prefs.alerts.alerts.map((alert) => `${alert.symbol} ${alert.condition} ${alert.price}`),
      tasks: ((await tasks.list())?.tasks ?? []).map((task) => task.name),
    }
  })

test('备份 → 清空本机 → 导入同一个包：东西都回来；再导一次逐条选「两个都留」；整批撤回', async ({ page }) => {
  // 一条走完备份、清空、两次导入、撤回，中间三次开页面：默认 30 秒在 CI 的分片上不够（2026-12-07 run 47838989441 重跑，
  // 光开设置页等 agentsHarness 就用满 30 秒）。照 data-status、ashare-watch 等同样经车道开页面的长流程给 120 秒。
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, { katanaDesktop: { service: discover, onServiceChanged: () => () => {} } })
  })
  // openPanel 给这个页面建车道（页面里的找服务指向它），再换到设置窗口的测试页：初始化脚本跟着页面走。
  await openPanel(page, { kind: 'dataStatus', symbol: null, width: 1100, height: 640, time: FIXED_TIME })
  let dialog = await openSettings(page)

  // 本机有东西：一个叫「复盘台」的工作区、两只自选、一条告警、一个任务
  await page.evaluate(async (task) => {
    const { controller, tasks } = window.agentsHarness
    // 任务先放：备份页在本机存档变了时重读各类的条数，那时任务已经在服务里了
    await tasks.create(task)
    const id = controller.createWorkspace('ws-review')!
    controller.renameWorkspaceTab(id, '复盘台')
    controller.watchlistAction({
      type: 'add',
      list: controller.store.state.prefs.watchlists[0].id,
      symbols: ['600519.XSHG', '300750.XSHE'],
    })
    controller.alertAction({ type: 'create', symbol: '600519.XSHG', condition: 'above', price: 1800 })
  }, TASK)
  const before = await state(page)
  expect(before.tasks).toEqual(['盘后复盘'])

  // 备份：密钥默认不勾；任务那一类读到服务里的 1 条
  const categories = dialog.getByRole('list', { name: '备份的类别' })
  await expect(categories.getByRole('checkbox', { name: /密钥与令牌/ })).not.toBeChecked()
  await expect(categories.getByRole('listitem').filter({ hasText: '无人值守任务' })).toContainText('1 条')
  const downloading = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '生成备份…' }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toMatch(/^katana-backup-\d{8}-\d{4}\.zip$/)
  const zip = readFileSync((await download.path())!)
  await expect(dialog.getByRole('status').filter({ hasText: '已生成' })).toBeVisible()

  // 清空本机：任务从车道里删掉；测试页的存档在内存里，重开页面就是一台空的本机
  await page.evaluate(async () => {
    const { tasks } = window.agentsHarness
    for (const task of (await tasks.list())?.tasks ?? []) await tasks.remove(task.id)
  })
  dialog = await openSettings(page)
  expect(await state(page)).toMatchObject({ symbols: [], alerts: [], tasks: [] })
  expect((await state(page)).workspaces).not.toContain('复盘台')

  // 导入：先出预览，预览不写任何东西
  const input = dialog.getByLabel('选择要导入的文件')
  await input.setInputFiles({ name: 'katana-backup.zip', mimeType: 'application/zip', buffer: zip })
  const preview = dialog.getByRole('region', { name: '导入预览' })
  await expect(preview).toBeVisible()
  const summary = preview.getByRole('table', { name: '各类条数' })
  await expect(summary.getByRole('row', { name: /无人值守任务/ })).toContainText('1')
  expect((await state(page)).tasks).toEqual([])
  await preview.getByRole('button', { name: /^导入 \d+ 条$/ }).click()
  await expect(dialog.getByRole('status').filter({ hasText: '已从 katana-backup.zip 导入' })).toBeVisible()
  const restored = await state(page)
  expect(restored.workspaces).toContain('复盘台')
  expect(restored.symbols).toEqual(['600519.XSHG', '300750.XSHE'])
  expect(restored.alerts).toEqual(['600519.XSHG above 1800'])
  expect(restored.tasks).toEqual(['盘后复盘'])

  // 再导一次：内容一样的（自选、告警、任务）跳过，同名的工作区是冲突，「复盘台」选「两个都留」
  await dialog.getByRole('button', { name: '再导一个' }).click()
  await input.setInputFiles({ name: 'again.zip', mimeType: 'application/zip', buffer: zip })
  const conflicts = preview.getByRole('region', { name: '工作区与布局的冲突' })
  const review = conflicts.getByRole('listitem').filter({ hasText: '复盘台' })
  await expect(review.getByRole('button', { name: '保留现有' })).toHaveAttribute('aria-pressed', 'true')
  await review.getByRole('button', { name: '两个都留' }).click()
  await expect(review.getByRole('button', { name: '两个都留' })).toHaveAttribute('aria-pressed', 'true')
  await preview.getByRole('button', { name: /^导入 \d+ 条$/ }).click()
  await expect(dialog.getByRole('status').filter({ hasText: '已从 again.zip 导入' })).toBeVisible()
  expect((await state(page)).workspaces).toContain('复盘台 (2)')

  // 导入记录：最新的一批在上面，整批撤回（点两次）
  const history = dialog.getByRole('list', { name: '导入记录' })
  const latest = history.getByRole('listitem').filter({ hasText: 'again.zip' })
  await latest.getByRole('button', { name: '撤回 again.zip' }).click()
  await latest.getByRole('button', { name: '确认撤回 again.zip' }).click()
  await expect(latest).toContainText('已撤回')
  const after = await state(page)
  expect(after.workspaces).not.toContain('复盘台 (2)')
  // 只撤那一批：第一次导入回来的东西还在
  expect(after.workspaces).toContain('复盘台')
  expect(after.tasks).toEqual(['盘后复盘'])
  expect(errors).toEqual([])
})
