// SPDX-License-Identifier: AGPL-3.0-only
import { createServer, type Server } from 'node:http'
import { expect, test, type Page } from '@playwright/test'
import { laneClient, type Lane } from './lanes'
import { SERVICE_URL } from './local-service-support'
import { openPanel } from './support'

// 自带助手的模型凭据库（#1915）：在「连接 → Agent」里加一条指向 OpenAI 兼容服务的凭据（本机的夹具服务，不连外网），选它，对话面板的回复由它流式写出来。
// 判据：夹具服务收到的是凭据里的 key 和模型（证明走的是这条凭据，不是服务的夹具模型）；key 只在填表那一次 PUT 里出现：
// 之后的每个响应、对话页面的全部流量、两个页面的存储里都查不到它。

test.use({ viewport: { width: 1000, height: 760 } })

/** 页面里任何地方出现它都是泄露（填表那一次 PUT 的请求体除外）。 */
const KEY_SENTINEL = 'sk-e2e-credential-sentinel-do-not-leak-1234'

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
const made: Lane[] = []
let fixture: Server | null = null

test.afterEach(async () => {
  await Promise.all(made.splice(0).map((lane) => lanes.remove(lane).catch(() => {})))
  await new Promise<void>((resolve) => (fixture ? fixture.close(() => resolve()) : resolve()))
  fixture = null
})

type Seen = { authorization: string | undefined; model: string }

/** OpenAI 兼容的夹具服务：只认 POST /v1/chat/completions，回三段流式文字；记下收到的 Authorization 与模型。 */
async function startFixture(seen: Seen[]): Promise<string> {
  fixture = createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404).end()
      return
    }
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')))
    request.on('end', () => {
      seen.push({ authorization: request.headers.authorization, model: (JSON.parse(body) as { model: string }).model })
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
      const frame = (delta: Record<string, unknown>, finish: string | null = null) =>
        `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'fixture-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
      const pieces = ['Compatible ', 'endpoint ', 'says hello']
      let at = 0
      const timer = setInterval(() => {
        if (at < pieces.length)
          response.write(frame({ ...(at === 0 ? { role: 'assistant' } : {}), content: pieces[at] }))
        else {
          response.write(frame({}, 'stop'))
          response.end('data: [DONE]\n\n')
          clearInterval(timer)
        }
        at += 1
      }, 80)
    })
  })
  await new Promise<void>((resolve) => fixture!.listen(0, '127.0.0.1', resolve))
  const address = fixture.address()
  return `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/v1`
}

/** 记下页面发出的每个请求（含请求体）与每个服务响应的正文。 */
function recordTraffic(page: Page) {
  const requests: { method: string; url: string; line: string }[] = []
  const responses: string[] = []
  page.on('request', (request) => {
    requests.push({
      method: request.method(),
      url: request.url(),
      line: `${request.method()} ${request.url()} ${JSON.stringify(request.headers())} ${request.postData() ?? ''}`,
    })
  })
  page.on('response', (response) => {
    if (response.url().includes('/chat/') && !response.url().endsWith('/events'))
      void response.text().then(
        (text) => responses.push(text),
        () => {},
      )
  })
  return { requests, responses }
}

const storageOf = (page: Page) =>
  page.evaluate(async () => {
    const keep = (store: Storage) =>
      Object.entries(store)
        .map(([key, value]) => `${key}=${value}`)
        .join(' ')
    const dump: string[] = [keep(localStorage), keep(sessionStorage)]
    for (const database of await indexedDB.databases()) dump.push(database.name ?? '')
    return dump.join('\n')
  })

test('builtin-credential-added-selected-streams', async ({ page, context }) => {
  const seen: Seen[] = []
  const endpoint = await startFixture(seen)

  // 页面一：连接窗里加凭据。
  const lane = await lanes.create(Date.UTC(2026, 10, 14, 3))
  made.push(lane)
  await page.addInitScript((service) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(service), onServiceChanged: () => () => {} },
    })
  }, lane.endpoint)
  const setup = recordTraffic(page)
  await page.goto('/agents.html?connections&page=agent')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '连接 自带助手' }).click()
  const credentials = dialog.getByRole('group', { name: '自带助手的模型凭据' })
  await credentials.getByRole('button', { name: '添加模型凭据' }).click()
  const form = credentials.getByRole('form', { name: '添加模型凭据' })
  await form.getByRole('combobox', { name: '供应商' }).click()
  await page.getByRole('option', { name: 'Custom' }).click()
  await form.getByLabel('模型', { exact: true }).fill('fixture-model')
  await form.getByRole('textbox', { name: '地址' }).fill(endpoint)
  await form.getByLabel('API key（可不填）').fill(KEY_SENTINEL)
  await form.getByRole('button', { name: '保存' }).click()

  // 列表里这一行：名称、模型、地址的主机、key 只剩末四位。
  const row = credentials.getByRole('listitem').filter({ hasText: 'fixture-model' })
  await expect(row).toBeVisible()
  await expect(row).toContainText('••••1234')
  await expect(row).not.toContainText(KEY_SENTINEL)
  await row.getByRole('radio').check()
  await expect
    .poll(() => page.evaluate(() => window.agentsHarness.controller.store.state.prefs.agent.credential))
    .toBe('custom')

  // key 只在那一次 PUT 的请求体里；之后的响应与存储里都没有。
  const carriers = setup.requests.filter((request) => request.line.includes(KEY_SENTINEL))
  expect(carriers.map((request) => `${request.method} ${new URL(request.url).pathname}`)).toEqual([
    'PUT /chat/credentials/custom',
  ])
  expect(setup.responses.join('\n')).not.toContain(KEY_SENTINEL)
  expect(await storageOf(page)).not.toContain(KEY_SENTINEL)

  // 页面二：对话面板选这条凭据，回复由夹具服务流式写出来。
  const chatPage = await context.newPage()
  const traffic = recordTraffic(chatPage)
  await chatPage.addInitScript(
    (agent) => {
      const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
      Object.assign(window, {
        harnessAgent: agent,
        katanaDesktop: { service: discover, onServiceChanged: () => () => {} },
      })
    },
    { connected: 'builtin', url: 'http://127.0.0.1:47331', credential: 'custom' },
  )
  await openPanel(chatPage, { kind: 'aliceSession', symbol: null, width: 520, height: 520 })
  await chatPage.getByRole('textbox', { name: '给 Agent 的话' }).fill('hello compatible')
  await chatPage.keyboard.press('Enter')
  await expect(chatPage.locator('.kc-chat-text').last()).toContainText('Compatible endpoint says hello', {
    timeout: 10_000,
  })
  // 不是服务自带的夹具模型：回的是夹具服务的话，不是 “Fixture reply”。
  await expect(chatPage.locator('.kc-chat-text').last()).not.toContainText('Fixture reply')
  // 夹具服务收到的是凭据里的 key 与模型：证明走的是这条凭据。
  expect(seen[0]).toEqual({ authorization: `Bearer ${KEY_SENTINEL}`, model: 'fixture-model' })

  expect(traffic.requests.length).toBeGreaterThan(0)
  expect(traffic.requests.map((request) => request.line).join('\n')).not.toContain(KEY_SENTINEL)
  expect(traffic.responses.join('\n')).not.toContain(KEY_SENTINEL)
  expect(await storageOf(chatPage)).not.toContain(KEY_SENTINEL)

  // 收尾：删掉这条凭据，服务里的保险箱不留给别的用例。
  await row.getByRole('button', { name: /删除/ }).click()
  await expect(row).toHaveCount(0)
})
