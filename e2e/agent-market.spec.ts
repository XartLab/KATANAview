// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// Agent 的品种搜索与 K 线（#3105，TSP O06 / H02）：会话里让自带助手（测试入口里是夹具模型）调 market_search 与 market_bars，
// 取的是测试车道里的模拟行情（2026-09-30 周三北京时间 20:00，收盘后）。模拟 A 股里没有 600519，问它要回「目录里没有」，不回空表冒充；
// 有数的那只用模拟沪主板 605990。断言用户看得见的：工具足迹一行写工具名、参数摘要、根数与耗时；点开是带连接、数据时刻、
// 每根涨跌幅与涨跌停标记的结果。结果成形的逐字核对在 packages/market/src/agent-market.test.ts。

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const BUILTIN = { connected: 'builtin', url: 'http://127.0.0.1:47331' }

async function openSession(page: Page) {
  await page.addInitScript((agent) => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      harnessAgent: agent,
      katanaDesktop: { service: discover, onServiceChanged: () => () => {}, setAppearance: () => {} },
    })
  }, BUILTIN)
  await openPanel(page, { kind: 'aliceSession', symbol: null, width: 760, height: 640, time: EVENING })
}

/** 一次工具调用的足迹：按 summary 里的工具名与参数摘要认（结果里的文字也会提到别的工具名，不按整段文字筛）。 */
const step = (page: Page, tool: string, summary: string) =>
  page
    .locator('details.kc-chat-step')
    .filter({ has: page.locator('summary code').getByText(tool, { exact: true }) })
    .filter({ has: page.locator('.kc-chat-step-summary').getByText(summary, { exact: true }) })

/** 发一句话，等这一轮写完（回答底部的固定提示行到第 turn 条）：上一轮还在写时回车不发送。 */
async function ask(page: Page, text: string, turn: number) {
  const box = page.getByRole('textbox', { name: '给 Agent 的话' })
  await box.fill(text)
  await box.press('Enter')
  await expect(page.getByText('AI 生成，仅供参考，不构成投资建议')).toHaveCount(turn, { timeout: 30_000 })
}

test('会话里问「600519 最近 20 天」与 605990：足迹写工具、参数与根数，结果带连接、数据时刻与涨跌停标记', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openSession(page)

  // 600519：模拟行情的目录里没有它，回原因（ok: false），足迹照样一行写工具与参数。
  await ask(page, 'tool:market_bars args:["600519",{"count":20}] 600519 最近 20 天', 1)
  const missing = step(page, 'market_bars', '600519')
  await expect(missing).toHaveCount(1, { timeout: 30_000 })
  await missing.locator('summary').click()
  await expect(missing.locator('pre').filter({ hasText: '"ok":false' })).toContainText('品种目录里没有 600519.XSHG')

  // 先搜：sh605990 的写法认成 605990.XSHG，带名称与取数的连接。
  await ask(page, 'tool:market_search args:["sh605990"] 搜一下 605990', 2)
  const search = step(page, 'market_search', 'sh605990')
  await expect(search).toHaveCount(1, { timeout: 30_000 })
  await search.locator('summary').click()
  const found = search.locator('pre').filter({ hasText: '"results"' })
  await expect(found).toContainText('"symbol":"605990.XSHG"')
  await expect(found).toContainText('"name":"模拟沪主板"')
  await expect(found).toContainText('"name":"模拟行情"')

  // 再取最近 20 根日线：足迹尾上写「20 行 · 耗时」；点开是带连接、数据时刻的结果，最新一根是 2026-09-30，每根带涨跌幅与涨跌停标记。
  await ask(page, 'tool:market_bars args:["605990",{"count":20}] 605990 最近 20 天', 3)
  const bars = step(page, 'market_bars', '605990')
  await expect(bars).toHaveCount(1, { timeout: 30_000 })
  await expect(bars.locator('.kc-chat-step-facts')).toHaveText(/^20 行 · \d+(ms|\.\ds|s)$/, { timeout: 30_000 })
  await bars.locator('summary').click()
  const result = bars.locator('pre').filter({ hasText: '"rowCount"' })
  await expect(result).toBeVisible()
  const parsed = JSON.parse(await result.innerText()) as {
    ok: boolean
    symbol: string
    connection: { name: string }
    asOf: number
    bars: { time: string; changePct: unknown; limit: unknown }[]
  }
  expect(parsed).toMatchObject({ ok: true, symbol: '605990.XSHG', period: '1d', connection: { name: '模拟行情' } })
  expect(parsed.bars).toHaveLength(20)
  expect(parsed.bars.at(-1)?.time).toBe('2026-09-30')
  expect(parsed.asOf).toBe(Date.UTC(2026, 8, 30))
  for (const bar of parsed.bars) {
    expect(typeof bar.changePct).toBe('number')
    expect(['up', 'down', 'broken', null]).toContain(bar.limit)
  }
  expect(errors).toEqual([])
})
