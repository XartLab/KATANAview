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
      katanaDesktop: { service: discover, onServiceChanged: () => () => {}, setAppearance: () => {} },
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
  // 数据口径（#2773）：合规行下面一行，按这一轮的调用记录写数据集编号与来源。
  const basis = page.locator('.kc-chat-basis')
  await expect(basis).toContainText('数据口径')
  await expect(basis).toContainText('cn.ladder')
  // 来源写界面名（模拟源是「模拟行情」），不写编号 sim
  await expect(basis).toContainText('模拟行情')
  await expect(basis).not.toContainText('（sim')
  expect(errors).toEqual([])
})

// 按品种查遍数据集（#2773，TSP H02 / H07）：一个 datasets_lookup 扫全部带代码列的表。代码写成 sh605990（模拟 A 股里 2026-09-30 三连板的那只）。
// 断言用户看得见的：足迹写几张表有、几张没扫；点开结果里每张表带编号、来源、数据时刻；回答下面的「数据口径」由调用记录写、
// 多于 3 个折叠成「等 N 个」点开看全部；没调用数据集工具的回答没有这一行。
test('会话里按品种查遍数据集：足迹写几张表有，回答下面的数据口径由调用记录生成、能展开', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openSession(page)
  const box = page.getByRole('textbox', { name: '给 Agent 的话' })
  const disclaimer = page.getByText('AI 生成，仅供参考，不构成投资建议')
  const basis = page.locator('.kc-chat-basis')

  // 先问一句不调工具的：有合规行，没有数据口径行。
  await box.fill('你好')
  await box.press('Enter')
  await expect(disclaimer).toHaveCount(1, { timeout: 30_000 })
  await expect(basis).toHaveCount(0)

  await box.fill('tool:datasets_lookup args:["sh605990"] reply:605990 今天在涨停池，3 连板。')
  await box.press('Enter')
  const step = page.locator('details.kc-chat-step').filter({ hasText: 'datasets_lookup' })
  await expect(step.locator('.kc-chat-step-summary')).toHaveText('sh605990', { timeout: 30_000 })
  const facts = step.locator('.kc-chat-step-facts')
  await expect(facts).toHaveText(/^\d+ 张表有 · \d+ 张没扫 · /, { timeout: 30_000 })

  await step.locator('summary').click()
  const result = JSON.parse(await step.locator('pre').last().innerText()) as {
    symbol: string
    tables: { dataset: string; source: { provider: string }; asOf: number; rows: { symbol: string }[] }[]
    skipped: { dataset: string; why: string }[]
  }
  expect(result.symbol).toBe('605990.XSHG')
  const limitUp = result.tables.find((table) => table.dataset === 'cn.limitUp')
  expect(limitUp?.rows.map((row) => row.symbol)).toEqual(['605990.XSHG'])
  expect(typeof limitUp?.asOf).toBe('number')
  expect(result.tables.length).toBeGreaterThan(3)
  // 外部内容不扫，列在没扫的里面
  expect(result.skipped).toContainEqual(expect.objectContaining({ dataset: 'cn.news', why: 'external' }))
  await expect(facts).toHaveText(new RegExp(`^${result.tables.length} 张表有 · ${result.skipped.length} 张没扫`))

  // 数据口径：在合规行下面；先露 3 个，其余折叠成「等 N 个」，点开看全部。
  await expect(disclaimer).toHaveCount(2, { timeout: 30_000 })
  await expect(basis).toHaveCount(1)
  const ids = result.tables.map((table) => table.dataset)
  const [disclaimerBox, basisBox] = [await disclaimer.last().boundingBox(), await basis.boundingBox()]
  expect(basisBox!.y).toBeGreaterThan(disclaimerBox!.y)
  await expect(basis).toContainText(ids[0])
  await expect(basis).not.toContainText(ids.at(-1)!)
  const more = basis.getByRole('button', { name: `等 ${ids.length - 3} 个` })
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await more.click()
  await expect(basis.getByRole('button', { name: '收起' })).toHaveAttribute('aria-expanded', 'true')
  for (const id of ids) await expect(basis).toContainText(id)
  expect(errors).toEqual([])
})
