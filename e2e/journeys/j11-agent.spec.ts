// SPDX-License-Identifier: AGPL-3.0-only
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Locator, Page } from '@playwright/test'
import { chart, expect, openAndConnect, test } from './app'

// J11 和 Agent 协作（docs/product/journeys.md，产品稿场景 6、10）：参考 Claude Code 的权限、GitHub 的 suggested changes。
// 从全新的浏览器起，连上模拟行情，开一个模拟盘账户；外部 Agent（测试里起一个 MCP 客户端，不连外网、不用真模型）经本机服务的 /mcp 接上，
// 默认只能读界面；人放开「读交易数据」、把「提交订单」设成「先问」以后，Agent 提的单只进顶栏的「待确认」，订单表里什么都没有，
// 人接受才发出、拒绝就作废；收回权限，还没执行的提案作废，已经发出的订单继续在订单表里。
// 断言的都是用户看到的：连接窗里 Agent 那一行的字、待确认的卡片、订单表里的行。

const AGENT = 'claude-code'

const connectionDialog = (page: Page) => page.getByRole('dialog', { name: '连接管理' })
const pendingEntry = (page: Page) => page.getByRole('button', { name: /^待确认 \d+$/ })
const pendingDialog = (page: Page) => page.getByRole('dialog', { name: '待确认' })
const orderRows = (page: Page) => page.getByRole('region', { name: /^订单/ }).getByRole('row', { name: /SIM1USDT/ })

/** 打开「连接」窗并停在某一页（连接 / Agent）。 */
async function openConnections(page: Page, section: '连接' | 'Agent') {
  await page.getByRole('button', { name: /个连接/ }).click()
  await page.getByRole('button', { name: '管理连接…' }).click()
  const dialog = connectionDialog(page)
  await dialog.getByRole('navigation', { name: '连接分类' }).getByRole('button', { name: section }).click()
  return dialog
}

async function closeConnections(page: Page) {
  await page.keyboard.press('Escape')
  await expect(connectionDialog(page)).toBeHidden()
}

/** 展开 Agent 那一行的权限（已经展开就不动）。 */
async function expandPermissions(dialog: Locator) {
  const open = dialog.getByRole('button', { name: `展开 ${AGENT} 的权限` })
  if (await open.isVisible()) await open.click()
  await expect(dialog.getByRole('button', { name: `收起 ${AGENT} 的权限` })).toBeVisible()
}

/** 在展开的那一行里把某一类权限定成某一档。 */
const setLevel = (dialog: Locator, resource: string, level: '拒绝' | '先问' | '允许') =>
  dialog
    .getByRole('group', { name: `${AGENT}：${resource}` })
    .getByRole('button', { name: level, exact: true })
    .click()

/** Agent 那头：不带 Origin，Bearer 是 MCP 令牌，连的是本机服务的 /mcp（#2301，决策记录 0060）。 */
async function connectAgent(url: string, token: string) {
  const client = new Client({ name: 'e2e-agent', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }),
  )
  return client
}

/** Agent 调一个工具：工具的返回是一段文字，被拒与出错都回 isError，不抛。 */
async function call(agent: Client, name: string, ...args: unknown[]) {
  const result = await agent.callTool({ name, arguments: { args } })
  const text = (result.content as { type: string; text: string }[]).map((part) => part.text).join('')
  return { isError: result.isError === true, text }
}

/** 经界面发一个 MCP 令牌并让 Agent 连上：返回已连上的客户端。 */
async function issueAndConnect(page: Page) {
  const dialog = await openConnections(page, 'Agent')
  const section = dialog.getByRole('region', { name: 'MCP 令牌' })
  await section.getByRole('textbox', { name: 'Agent 的名字' }).fill(AGENT)
  await section.getByRole('button', { name: '发令牌' }).click()
  const issued = section.getByRole('status', { name: '新发的令牌' })
  const token = (await issued.getByTestId('mcp-token').innerText()).trim()
  const url = (await issued.getByTestId('mcp-url').innerText()).trim()
  const agent = await connectAgent(url, token)
  // 页面每秒把工具说明交给服务：等 tools/list 有东西，Agent 才算接上。
  await expect.poll(async () => (await agent.listTools()).tools.length, { timeout: 30_000 }).toBeGreaterThan(0)
  // 第一次调用（读界面）以后，连接窗的「已连上的 Agent」里才有它这一行。
  expect((await call(agent, 'describe')).isError).toBe(false)
  return { agent, dialog, token, url }
}

/**
 * 前提都经界面：连接窗里开一个加密的模拟盘账户「练习」；Agent 那一行把「读交易数据」放开成「允许」、「提交订单」设成「先问」（订单最高只能到「先问」）。
 */
async function openPaperAccountAndGrant(page: Page) {
  const connections = await openConnections(page, '连接')
  const paper = connections.getByRole('region', { name: '模拟盘' })
  await paper.getByRole('textbox', { name: '模拟盘账户名' }).fill('练习')
  await paper.getByRole('combobox', { name: '模拟盘市场' }).click()
  await page.getByRole('option', { name: '加密' }).click()
  await paper.getByRole('button', { name: '开模拟盘账户' }).click()
  await expect(paper.getByText('练习')).toBeVisible()
  await connections.getByRole('navigation', { name: '连接分类' }).getByRole('button', { name: 'Agent' }).click()
  await expandPermissions(connections)
  await setLevel(connections, '读交易数据', '允许')
  await setLevel(connections, '提交订单', '先问')
  await closeConnections(page)
}

/** Agent 提一笔市价单（经 MCP 的 execution_submit，账户是人开的「练习」）。 */
async function submitOrder(agent: Client, side: 'buy' | 'sell', qty: string) {
  const accounts = await call(agent, 'ledger_read', { kind: 'accounts' })
  const account = (JSON.parse(accounts.text) as { id: string; name: string }[]).find((item) => item.name === '练习')!
  return call(agent, 'execution_submit', {
    account: account.id,
    instrument: 'SIM1USDT-PERP.SIM',
    side,
    type: 'market',
    qty,
  })
}

test('J11 和 Agent 协作', async ({ page, lane }) => {
  void lane
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  let agent: Client | null = null

  try {
    await test.step('1. Agent 经 MCP 接上。', async () => {
      await openAndConnect(page)
      const connected = await issueAndConnect(page)
      agent = connected.agent
      const { dialog, url } = connected
      // 地址是本机服务的 /mcp；Agent 能读界面：describe 拿到这个页面的工作区与当前图表的品种。
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/)
      const described = await call(agent, 'describe')
      expect(described.isError).toBe(false)
      expect(described.text).toContain('SIM1USDT-PERP.SIM')
      // 新连上的 Agent 默认只能读界面：读交易数据被拒，连接窗里它那一行写着「命令行 Agent」「默认只能读界面」和被拒的次数。
      const denied = await call(agent, 'ledger_read', { kind: 'accounts' })
      expect(denied.isError).toBe(true)
      expect(denied.text).toContain('没有「读交易数据」的权限')
      const row = dialog.getByRole('group', { name: `${AGENT} 的权限` })
      await expect(row).toContainText('命令行 Agent')
      await expect(row).toContainText('默认只能读界面')
      await expect(row).toContainText('被拒 1 次')
      await closeConnections(page)
    })

    await test.step('2. 指着图问 Agent。', async () => {
      // 对话面板的 Agent 是自带助手（测试入口里是夹具模型）：连上它，在图上右键「问 Agent」，十字光标下那根 K 线与可见范围写进输入框，不自动发送。
      const dialog = await openConnections(page, 'Agent')
      const list = dialog.getByRole('list', { name: '对话面板的 Agent' })
      await list.getByRole('button', { name: '连接 自带助手' }).click()
      await expect(list.getByRole('button', { name: '断开 自带助手' })).toBeVisible()
      await closeConnections(page)
      const plot = chart(page).locator('.kc-chart-plot')
      const box = (await plot.boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' })
      await page.getByRole('menuitem', { name: /^问 Agent/ }).click()
      const input = page.getByRole('textbox', { name: '给 Agent 的话' })
      await expect(input).toHaveValue(
        /^\[图表\] SIM1USDT\.P 5m · .*\n开 [\d.]+ 高 [\d.]+ 低 [\d.]+ 收 [\d.]+ 量 [\d.]+/,
      )
      // 起点随价格轴宽度变：KatanaUI 0.4.0 换成系统字体栈（KatanaUI #73），价格轴窄了，同一个绘图区多放下一根 5 分钟柱（18:25 → 18:20）。
      await expect(input).toHaveValue(/可见范围：2026-10-07 18:20 – 2026-10-08 03:00/)
      // 发出去：这段话进了对话，Agent 回了话。
      await input.press('Enter')
      await expect(page.getByText(/Fixture reply to: \[图表\] SIM1USDT\.P 5m/)).toBeVisible({ timeout: 30_000 })
    })

    await test.step('3. Agent 提一笔单，进待确认，并画在图上。', async () => {
      // 前提都经界面：开一个加密的模拟盘账户；人把「读交易数据」放开成「允许」、「提交订单」设成「先问」（订单最高只能到「先问」）。
      await openPaperAccountAndGrant(page)
      // 提单之前：订单表里什么都没有，顶栏也没有「待确认」。
      await page.getByRole('tab', { name: /^订单/ }).click()
      await expect(orderRows(page)).toHaveCount(0)
      await expect(pendingEntry(page)).toBeHidden()

      // Agent 提一笔市价买单：它得到的回话是「等人确认后才会下单」。
      const submitted = await submitOrder(agent!, 'buy', '0.01')
      expect(submitted.isError).toBe(false)
      expect(submitted.text).toContain('已提交，等人确认后才会下单')

      // 顶栏出现「待确认 1」，卡片写着谁提的、什么单；订单表里还是什么都没有。
      await expect(pendingEntry(page)).toHaveText('待确认 1')
      await pendingEntry(page).click()
      const card = pendingDialog(page).getByRole('listitem').filter({ hasText: AGENT })
      await expect(card).toContainText('订单')
      await expect(card).toContainText('买入 0.01 SIM1USDT-PERP.SIM')
      await expect(card).toContainText('命令行 Agent')
      await pendingDialog(page).getByRole('button', { name: '完成' }).click()
      await expect(orderRows(page)).toHaveCount(0)
      // 「画在图上」那一半走不了（产品稿：一条虚线订单线、带接受 / 拒绝），见下面的 fixme。
    })

    await test.step('4. 人接受了才发出。', async () => {
      // 接受：待确认清空，记录写着「已接受：已下单」，订单表里多一行挂单，来源写着是 Agent 提的、人确认的。
      await pendingEntry(page).click()
      const dialog = pendingDialog(page)
      await dialog.getByRole('listitem').filter({ hasText: AGENT }).getByRole('button', { name: '接受' }).click()
      await expect(dialog.getByText('没有待确认的东西。')).toBeVisible()
      await expect(dialog.getByRole('list', { name: '最近处理的' })).toContainText('已接受：已下单')
      await dialog.getByRole('button', { name: '完成' }).click()
      await expect(pendingEntry(page)).toBeHidden()
      await expect(orderRows(page)).toHaveCount(1)
      await expect(orderRows(page).first()).toContainText('挂单')
      await expect(orderRows(page).first()).toContainText('练习')
      await expect(orderRows(page).first()).toContainText('买入市价')
      await expect(orderRows(page).first()).toContainText('Agent 提交，人工确认')

      // 拒绝：再提一笔，人拒绝，什么都没发出，订单表还是那一行。
      const again = await submitOrder(agent!, 'sell', '0.02')
      expect(again.isError).toBe(false)
      await expect(pendingEntry(page)).toHaveText('待确认 1')
      await pendingEntry(page).click()
      await dialog.getByRole('button', { name: '拒绝' }).click()
      await expect(dialog.getByRole('list', { name: '最近处理的' })).toContainText('没有执行：人拒绝了')
      await dialog.getByRole('button', { name: '完成' }).click()
      await expect(pendingEntry(page)).toBeHidden()
      await expect(orderRows(page)).toHaveCount(1)
    })

    await test.step('5. 收回 Agent 的权限：还没执行的提案作废，已发出的订单继续跟踪（场景 6）。', async () => {
      // 再提一笔留在待确认里，然后人在连接窗里把「提交订单」收回成「拒绝」。
      const third = await submitOrder(agent!, 'buy', '0.03')
      expect(third.isError).toBe(false)
      await expect(pendingEntry(page)).toHaveText('待确认 1')
      const dialog = await openConnections(page, 'Agent')
      await expandPermissions(dialog)
      await setLevel(dialog, '提交订单', '拒绝')
      await expect(
        dialog.getByRole('group', { name: `${AGENT}：提交订单` }).getByRole('button', { name: '拒绝' }),
      ).toHaveAttribute('aria-pressed', 'true')
      await closeConnections(page)
      // 没执行的那一笔作废：待确认空了，没有发出去；Agent 再提被拒；之前发出的那一笔订单还在订单表里，还能追踪、撤单。
      await expect(pendingEntry(page)).toBeHidden()
      const refused = await submitOrder(agent!, 'buy', '0.04')
      expect(refused.isError).toBe(true)
      expect(refused.text).toContain('没有「提交订单」的权限')
      await expect(orderRows(page)).toHaveCount(1)
      await expect(orderRows(page).first()).toContainText('挂单')
      await expect(orderRows(page).first().getByRole('button', { name: '追踪' })).toBeVisible()
      await expect(orderRows(page).first().getByRole('button', { name: '撤单' })).toBeVisible()
    })
  } finally {
    await (agent as Client | null)?.close()
  }

  expect(errors).toEqual([])
})

// 第 3 步的后一半做不了：待确认里的订单没有画在图上。产品稿「Agent」一节写的是一条虚线订单线、带「接受 / 拒绝」按钮、可拖动改价，
// 图表没有读待确认队列里的订单（#2326）。主测试里第 3 步只走了「进待确认」那一半。做完把下面的断言并进主测试第 3 步，删掉这条。
test.fixme('J11 第 3 步起：Agent 提的单没有画在图上 #2326', async ({ page, lane }) => {
  void lane
  test.setTimeout(120_000)
  await openAndConnect(page)
  const { agent } = await issueAndConnect(page)
  try {
    await closeConnections(page)
    await openPaperAccountAndGrant(page)
    await test.step('3. Agent 提一笔单，进待确认，并画在图上。', async () => {
      expect((await submitOrder(agent, 'buy', '0.01')).isError).toBe(false)
      await expect(pendingEntry(page)).toHaveText('待确认 1')
      // 图上一条虚线订单线，带「接受」「拒绝」；在图上点「接受」与在待确认里点一样，订单发出。
      const line = chart(page).getByRole('group', { name: /待确认的订单/ })
      await expect(line).toContainText('买入 0.01')
      await line.getByRole('button', { name: '接受' }).click()
      await expect(pendingEntry(page)).toBeHidden()
    })
  } finally {
    await agent.close()
  }
})

// 第 6 步做不了：Agent 提不了工具（没有「提一个工具」这个操作），自然也没有「Agent 关掉后还能从我的工具打开」「缺依赖时写明缺什么」。
// 「列目录、描述数据集、提工具，待确认里预览」是 #446，「我的工具」入口是 #1011。操作名等 #446 定，这里先按「名字里带 tool」断言。
test.fixme('J11 第 6 步起：Agent 提不了工具，没有存下来的工具可打开 #446', async ({ page, lane }) => {
  void lane
  test.setTimeout(120_000)
  await openAndConnect(page)
  const { agent } = await issueAndConnect(page)
  try {
    await closeConnections(page)
    await test.step('6. Agent 做的工具，Agent 关掉后还能打开；缺依赖时说清楚缺什么（场景 10）。', async () => {
      const names = (await agent.listTools()).tools.map((tool) => tool.name)
      expect(names.some((name) => /tool/i.test(name))).toBe(true)
    })
  } finally {
    await agent.close()
  }
})
