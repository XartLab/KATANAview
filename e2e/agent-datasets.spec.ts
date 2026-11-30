// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// Agent 读 A 股数据集（#2378，TSP 第 14 节）：会话里让自带助手（测试入口里是夹具模型）调通用的 datasets_read，
// 读的是测试车道里的模拟 A 股数据集 cn.ladder（2026-09-30 周三北京时间 20:00）。
// 断言用户看得见的：工具足迹一行写数据集编号、行数与耗时；点开能看到带数据集编号、来源、数据时刻的结果；回答写完后底部有固定提示行。
// MCP 那一头（同一个令牌 tools/list 看得到 datasets_read）在 e2e/mcp-agent.spec.ts 里。

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const BUILTIN = { connected: 'builtin', url: 'http://127.0.0.1:47331' }

async function openSession(page: Page) {
  await page.addInitScript((agent) => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      harnessAgent: agent,
      katanaDesktop: { service: discover, onServiceChanged: () => () => {} },
    })
  }, BUILTIN)
  await openPanel(page, { kind: 'aliceSession', symbol: null, width: 760, height: 640, time: EVENING })
}

test('会话里读连板梯队：足迹写数据集编号、行数、耗时，结果带来源与数据时刻，回答底部有固定提示', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openSession(page)

  const box = page.getByRole('textbox', { name: '给 Agent 的话' })
  await box.fill('tool:datasets_read args:["cn.ladder",{"date":"2026-09-30"}] 今天连板梯队怎么样')
  await box.press('Enter')

  // 工具足迹：一行，调用 datasets_read，摘要是数据集编号，尾上有行数与耗时。
  const step = page.locator('details.kc-chat-step').filter({ hasText: 'datasets_read' })
  await expect(step).toBeVisible({ timeout: 30_000 })
  await expect(step.locator('.kc-chat-step-summary')).toHaveText('cn.ladder')
  const facts = step.locator('.kc-chat-step-facts')
  await expect(facts).toHaveText(/^\d+ 行 · \d+(ms|\.\ds|s)$/, { timeout: 30_000 })
  const rows = Number((await facts.innerText()).split(' ')[0])
  expect(rows).toBeGreaterThan(0)

  // 点开：结果是带数据集编号、来源、数据时刻、行数的 JSON，行里有连板的票。
  await step.locator('summary').click()
  const result = step.locator('pre').last()
  const text = await result.innerText()
  const parsed = JSON.parse(text) as Record<string, unknown>
  expect(parsed).toMatchObject({ ok: true, trust: 'platform', dataset: 'cn.ladder', rowCount: rows, totalRows: rows })
  expect(parsed.source).toMatchObject({ provider: expect.any(String) })
  expect(typeof parsed.asOf).toBe('number')
  expect(typeof parsed.availableAt).toBe('number')
  expect((parsed.rows as { tier: number }[]).some((row) => row.tier >= 2)).toBe(true)

  // 回答写完：底部固定一行提示（界面写的，不是模型写的）；写的过程中不出。
  const disclaimer = page.getByText('AI 生成，仅供参考，不构成投资建议')
  await expect(disclaimer).toHaveCount(1, { timeout: 30_000 })
  await expect(disclaimer).toBeVisible()
  expect(errors).toEqual([])
})
