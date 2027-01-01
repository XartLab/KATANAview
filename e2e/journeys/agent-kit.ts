// SPDX-License-Identifier: AGPL-3.0-only
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { Locator, Page } from '@playwright/test'
import { expect } from './app'

// 外部 Agent（MCP 客户端）经本机服务接上、人在连接窗里放权限、Agent 提一笔单进「待确认」：J11 与开屏页交班（e2e/gate.spec.ts）共用的步骤。

export const AGENT = 'claude-code'

// 「连接」窗：标题跟着页走（连接、添加交易账户、Agent…），所以按类名认，不按名字。
export const connectionDialog = (page: Page) => page.locator('.kc-conn')
export const pendingEntry = (page: Page) => page.getByRole('button', { name: /^待确认 \d+$/ })
export const pendingDialog = (page: Page) => page.getByRole('dialog', { name: '待确认' })
export const orderRows = (page: Page) =>
  page.getByRole('region', { name: /^订单/ }).getByRole('row', { name: /SIM1USDT/ })

/** 打开「连接」窗并停在某一页（连接 / Agent）。 */
export async function openConnections(page: Page, section: '连接' | 'Agent') {
  await page.getByRole('button', { name: /个连接/ }).click()
  await page.getByRole('button', { name: '管理连接…' }).click()
  const dialog = connectionDialog(page)
  await expect(dialog.getByRole('region', { name: '交易账户' })).toBeVisible()
  if (section === 'Agent') await showAgents(dialog)
  return dialog
}

/** 从连接列表翻到 Agent 那一页（右上角「更多」里）。 */
export async function showAgents(dialog: Locator) {
  await dialog.getByRole('button', { name: '更多', exact: true }).click()
  await dialog.page().getByRole('menuitem', { name: 'Agent' }).click()
}

export async function closeConnections(page: Page) {
  await page.keyboard.press('Escape')
  await expect(connectionDialog(page)).toBeHidden()
}

/** 展开 Agent 那一行的权限（已经展开就不动）。 */
export async function expandPermissions(dialog: Locator) {
  const open = dialog.getByRole('button', { name: `展开 ${AGENT} 的权限` })
  if (await open.isVisible()) await open.click()
  await expect(dialog.getByRole('button', { name: `收起 ${AGENT} 的权限` })).toBeVisible()
}

/** 在展开的那一行里把某一类权限定成某一档。 */
export const setLevel = (dialog: Locator, resource: string, level: '拒绝' | '先问' | '允许') =>
  dialog
    .getByRole('group', { name: `${AGENT}：${resource}` })
    .getByRole('button', { name: level, exact: true })
    .click()

/** Agent 那头：不带 Origin，Bearer 是 MCP 令牌，连的是本机服务的 /mcp（#2301，决策记录 0060）。 */
export async function connectAgent(url: string, token: string) {
  const client = new Client(
    { name: 'e2e-agent', version: '1' },
    { versionNegotiation: { mode: { pin: '2026-07-28' } } },
  )
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }),
  )
  expect(client.getProtocolEra()).toBe('modern')
  expect(client.getNegotiatedProtocolVersion()).toBe('2026-07-28')
  return client
}

/** Agent 调一个工具：工具的返回是一段文字，被拒与出错都回 isError，不抛。 */
export async function call(agent: Client, name: string, ...args: unknown[]) {
  const result = await agent.callTool({ name, arguments: { args } })
  const text = (result.content as { type: string; text: string }[]).map((part) => part.text).join('')
  return { isError: result.isError === true, text }
}

/** 经界面发一个 MCP 令牌并让 Agent 连上：返回已连上的客户端。 */
export async function issueAndConnect(page: Page) {
  const dialog = await openConnections(page, 'Agent')
  const section = dialog.getByRole('region', { name: 'MCP 令牌' })
  await section.getByRole('textbox', { name: 'Agent 的名字' }).fill(AGENT)
  await section.getByRole('button', { name: '发令牌' }).click()
  const issued = section.getByRole('status', { name: '新发的令牌' })
  const token = (await issued.getByTestId('mcp-token').innerText()).trim()
  const url = (await issued.getByTestId('mcp-url').innerText()).trim()
  const agent = await connectAgent(url, token)
  // 信箱工具不依赖工作台；等页面交来 describe 才能读取工作区。
  await expect
    .poll(async () => (await agent.listTools()).tools.some((tool) => tool.name === 'describe'), { timeout: 30_000 })
    .toBe(true)
  // 第一次调用（读界面）以后，连接窗的「已连上的 Agent」里才有它这一行。
  expect((await call(agent, 'describe')).isError).toBe(false)
  return { agent, dialog, token, url }
}

/**
 * 前提都经界面：连接窗里开一个加密的模拟盘账户「练习」；Agent 那一行把「读交易数据」放开成「允许」、「提交订单」设成「先问」（订单最高只能到「先问」）。
 */
export async function openPaperAccountAndGrant(page: Page) {
  const connections = await openConnections(page, '连接')
  await openCryptoPaper(connections)
  await showAgents(connections)
  await expandPermissions(connections)
  await setLevel(connections, '读交易数据', '允许')
  await setLevel(connections, '提交订单', '先问')
  await closeConnections(page)
}

/** 连接窗里「交易账户 › 添加 → 本机模拟」，停在开户表单上；返回那张表。 */
export async function openPaperForm(connections: Locator) {
  await connections.getByRole('button', { name: '添加交易账户' }).click()
  await connections.getByRole('button', { name: '本机模拟', exact: true }).click()
  return connections.page().getByRole('region', { name: '模拟盘', exact: true })
}

/** 「行情数据 › 添加 → 其他 → 模拟行情」：点一下就连上，回到列表。 */
export async function addSimFeed(connections: Locator) {
  await connections.getByRole('button', { name: '添加行情数据' }).click()
  await connections.getByText('其他', { exact: true }).click()
  await connections.getByRole('button', { name: '模拟行情', exact: true }).click()
  await expect(connections.getByRole('listitem', { name: '模拟行情', exact: true })).toBeVisible()
}

export async function openCryptoPaper(connections: Locator, cash?: string) {
  const paper = await openPaperForm(connections)
  await paper.getByRole('textbox', { name: '模拟账户名' }).fill('练习')
  await paper.getByRole('button', { name: '加密', exact: true }).click()
  if (cash !== undefined) await paper.getByRole('textbox', { name: '初始资金' }).fill(cash)
  await paper.getByRole('button', { name: '开户', exact: true }).click()
  await expect(connections.getByRole('listitem', { name: '练习', exact: true })).toBeVisible()
}

/** Agent 提一笔市价单（经 MCP 的 execution_submit，账户是人开的「练习」）。 */
export async function submitOrder(agent: Client, side: 'buy' | 'sell', qty: string) {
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
