// SPDX-License-Identifier: AGPL-3.0-only
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { expect, test, type Page } from '@playwright/test'
import { startService, type Lane, type TestService } from './service-feed-support'

// 本机服务的 MCP（#451，决策记录 0060）的浏览器测试：真的服务进程（开发 / 测试入口）、真的连接窗（agents.html，带真的 window.katana 与运行宿主）。
// 走一遍「连接 → Agent → MCP 令牌：发令牌 → 只显示一次明文、地址与登记命令 → 列表里有它 → 用官方 SDK 的 Client 带这个令牌连 /mcp，
// 页面把工具说明交给服务、tools/call 在页面里经 guard 执行（describe 拿到这个页面的工作区，写被拒）→ 它作为 cli:claude-code 出现在已连上的 Agent 里 →
// 作废（二次确认）→ 同一个令牌再连被拒、列表空」。

test.describe.configure({ mode: 'serial' })

let service: TestService | null = null
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
})

const NOW = Date.parse('2026-10-23T07:30:00Z')

async function openAgentPage(page: Page, lane: Lane) {
  await page.addInitScript(
    (endpoint) => {
      Object.assign(window, {
        katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
      })
    },
    { url: lane.endpoint.url, token: lane.endpoint.token },
  )
  await page.goto('/agents.html?connections&page=agent&service')
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  return page.getByRole('dialog', { name: '连接' })
}

/** Agent 那头：不带 Origin（Node 的 fetch 不加），Bearer 是 MCP 令牌，连的是服务的 /mcp。 */
const connectAgent = async (url: string, token: string) => {
  const client = new Client({ name: 'e2e-agent', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }),
  )
  return client
}

test('发令牌：只显示一次明文、地址与登记命令；Agent 带它调工具在页面里执行；作废后同一个令牌被拒', async ({ page }) => {
  service = await startService()
  const lane = await service.lane(NOW)
  const dialog = await openAgentPage(page, lane)
  const section = dialog.getByRole('region', { name: 'MCP 令牌' })
  await expect(section.getByText('还没有发过令牌。')).toBeVisible()

  // 名字不合规矩发不了：大写、空格都不让点。
  const name = section.getByRole('textbox', { name: 'Agent 的名字' })
  const issue = section.getByRole('button', { name: '发令牌' })
  await expect(issue).toBeDisabled()
  await name.fill('Claude Code')
  await expect(issue).toBeDisabled()
  await name.fill('claude-code')
  await issue.click()

  // 只显示这一次的明文令牌、地址、命令、桌面版地址会变的提醒。
  const issued = section.getByRole('status', { name: '新发的令牌' })
  const token = (await issued.getByTestId('mcp-token').innerText()).trim()
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
  const url = (await issued.getByTestId('mcp-url').innerText()).trim()
  expect(url).toBe(`${lane.endpoint.url}/mcp`)
  await expect(issued.getByTestId('mcp-command')).toHaveText(
    `claude mcp add --transport http --scope user katana ${url} --header "Authorization: Bearer ${token}"`,
  )
  await expect(issued).toContainText('只显示这一次')
  await expect(issued).toContainText('桌面版每次启动')
  // 列表里有它，行里没有明文。
  const row = section.getByRole('listitem').filter({ hasText: 'claude-code' })
  await expect(row).toContainText('还没用过')
  await expect(row).not.toContainText(token)

  // Agent 连上来：页面每秒把工具说明交给服务，等 tools/list 有东西。
  let agent = await connectAgent(url, token)
  await expect
    .poll(async () => (await agent.listTools()).tools.map((tool: { name: string }) => tool.name), { timeout: 20_000 })
    .toContain('describe')
  // 读 A 股数据集的通用工具（#2378）：同一张工具表，自动有 datasets_list 与 datasets_read。
  const names = (await agent.listTools()).tools.map((tool: { name: string }) => tool.name)
  expect(names).toEqual(expect.arrayContaining(['datasets_list', 'datasets_read']))
  // 读：在这个页面里经 guard 执行，拿到这个页面的工作区。
  await expect
    .poll(
      async () => {
        const read = await agent.callTool({ name: 'describe', arguments: { args: [] } })
        return read.isError === true ? 'error' : JSON.stringify(read.content)
      },
      { timeout: 20_000 },
    )
    .toMatch(/workspace/i)
  // 写：默认只能读界面状态，被拒的话原样回来（不是静默成功）。
  const denied = await agent.callTool({ name: 'addPanel', arguments: { args: ['chart'] } })
  expect(denied.isError).toBe(true)
  expect(JSON.stringify(denied.content)).toContain('denied')
  await agent.close()

  // 它作为 cli:claude-code 登记进「已连上的 Agent」，最近使用有了时间；令牌行不再写「还没用过」。
  // 回到这个窗口时列表重读（Agent 是在窗外用的令牌）
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(row).not.toContainText('还没用过')
  await expect(row).toContainText('最近使用')
  const agents = dialog.getByRole('region', { name: '已连上的 Agent' })
  const agentName = agents.getByText('claude-code', { exact: true })
  await expect(agentName).toBeVisible()
  await expect(agents.getByText('命令行 Agent')).toBeVisible()

  // 作废是二次确认：第一下只变成「确认作废」，列表还在。
  await section.getByRole('button', { name: '作废 claude-code' }).click()
  await expect(row).toBeVisible()
  await section.getByRole('button', { name: '确认作废 claude-code？' }).click()
  await expect(section.getByText('还没有发过令牌。')).toBeVisible()
  await expect(issued).toHaveCount(0)
  // 同一个令牌再连：401。
  await expect(connectAgent(url, token)).rejects.toThrow(/401|Unauthorized|unauthorized/)
  // 授权不删：登记还在，要删在 Agent 行里点。
  await expect(agentName).toBeVisible()
})
