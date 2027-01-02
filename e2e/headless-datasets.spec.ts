// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 无人值守任务不等页面（#3035，TSP R05，决策记录 0064）：只读的数据集工具由本机服务执行，别的工具照旧由页面执行。
// 运行中心的运行详情里每一步标谁执行的：服务执行的标「服务」，读屏全称写按哪一刻页面同步的来源选择取数；页面执行的标「页面」。
// 测试车道里是夹具模型（提示词写 tool:<工具> args:[…] 就调这个工具）与模拟 A 股数据集（2026-09-30 周三北京时间 20:00）。
// 「功能不在就会失败」：服务不认数据集工具（runs.ts 不调 serviceTools），第一次运行的那一步标成「页面」，这条红。

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const BUILTIN = { connected: 'builtin', url: 'http://127.0.0.1:47331' }
const caps = { maxSteps: 5, maxTokens: 10_000, maxDurationSec: 60 }
const spec = (name: string) => ({
  name,
  description: name,
  inputSchema: { type: 'object', properties: { args: { type: 'array', items: {} } } },
})

/** 经页面（跟界面同一个来源与凭据）调服务的接口。 */
async function service(page: Page, path: string, init: { method?: string; body?: unknown } = {}) {
  return page.evaluate(
    async ({ path, method, body }) => {
      const endpoint = await (
        window as unknown as { katanaDiscover: () => Promise<{ url: string; token: string }> }
      ).katanaDiscover()
      const reply = await fetch(`${endpoint.url}${path}`, {
        method: method ?? 'GET',
        headers: {
          Authorization: `Bearer ${endpoint.token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: reply.status, body: (await reply.json()) as Record<string, unknown> }
    },
    { path, method: init.method, body: init.body },
  )
}

test('运行详情里每一步标谁执行的：数据集读由本机服务执行、按页面同步的来源选择；别的工具由页面执行', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript((agent) => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      harnessAgent: agent,
      katanaDesktop: { service: discover, onServiceChanged: () => () => {}, setAppearance: () => {} },
    })
  }, BUILTIN)
  await openPanel(page, { kind: 'runCenter', symbol: null, width: 760, height: 640, time: EVENING })

  // 页面开着：来源选择同步给了服务（每秒看一次，变了才交）。
  await expect
    .poll(async () => (await service(page, '/tasks/dataset-sources')).body.synced !== null, { timeout: 15_000 })
    .toBe(true)

  for (const task of [
    {
      name: '服务读梯队',
      prompt: 'tool:datasets_read args:["cn.ladder",{"date":"2026-09-30"}]',
      tool: 'datasets_read',
    },
    { name: '页面读自选', prompt: 'tool:watchlists', tool: 'watchlists' },
  ]) {
    const made = await service(page, '/tasks', {
      method: 'POST',
      body: {
        name: task.name,
        prompt: task.prompt,
        tools: [spec(task.tool)],
        trigger: { kind: 'manual' },
        missed: 'skip',
        caps,
        push: { mode: 'off', channels: [] },
      },
    })
    expect(made.status).toBe(200)
  }

  const runs = page.getByRole('list', { name: '任务运行' })
  const steps = page.getByRole('table', { name: '运行记录' })

  // 服务执行：跑完后打开记录，那一步的工具名后有「服务」小标签，读屏全称写按哪一刻同步的来源选择。
  // 任务单独一页：先切到「无人值守任务」。
  await page
    .getByRole('radio', { name: '无人值守任务' })
    .or(page.getByRole('tab', { name: '无人值守任务' }))
    .or(page.getByRole('button', { name: '无人值守任务', exact: true }))
    .first()
    .click()
  await page.getByRole('button', { name: '运行 服务读梯队' }).click()
  const first = runs.getByRole('listitem').filter({ hasText: '服务读梯队' })
  await expect(first).toContainText('完成', { timeout: 30_000 })
  await page.getByRole('button', { name: '记录 服务读梯队' }).click()
  const served = steps.getByRole('row').filter({ hasText: 'datasets_read' })
  await expect(served).toHaveCount(1)
  const serviceTag = served.locator('.kc-task-by')
  await expect(serviceTag).toBeVisible()
  await expect(serviceTag).toHaveAttribute('data-by', 'service')
  await expect(serviceTag).toContainText('服务')
  await expect(serviceTag).toContainText(/本机服务执行，按 .+ 页面同步的来源选择取数/)
  await expect(served).toContainText('成功')
  const box = await serviceTag.boundingBox()
  expect(box?.width ?? 0).toBeGreaterThan(8)
  expect(box?.height ?? 0).toBeGreaterThan(8)

  // 页面执行：读自选要用页面里的状态，照旧进页面队列由这个页面执行，标「页面」。
  await page.getByRole('button', { name: '运行 页面读自选' }).click()
  await expect(runs.getByRole('listitem').filter({ hasText: '页面读自选' })).toContainText('完成', { timeout: 30_000 })
  await page.getByRole('button', { name: '记录 页面读自选' }).click()
  const paged = steps.getByRole('row').filter({ hasText: 'watchlists' })
  await expect(paged.locator('.kc-task-by')).toHaveAttribute('data-by', 'page')
  await expect(paged.locator('.kc-task-by')).toContainText('页面执行')
  await expect(paged.locator('.kc-task-by')).toBeVisible()
  await expect(paged).toContainText('成功')
  expect(errors).toEqual([])
})
