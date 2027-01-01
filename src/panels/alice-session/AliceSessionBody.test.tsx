// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect as expectPage, type Browser, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { SERVICE_PROTOCOL } from '../../connections/service/local-service'
import { warmUp } from '../../ui/browser-test-support'

// 整个对话面板（MCP 收件人）走真实的会话设置往返：新对话、历史重开、同名换发。服务由 page.route 扮演。
const fixture = `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { i18n } from '/src/i18n/i18n.ts'
import { AliceSessionBody } from '/src/panels/alice-session/AliceSessionBody.tsx'
import { PanelHostContext } from '/src/panels/kit/host.ts'

const agent = (createdAt) => ({ connected: 'mcp', url: '', credential: null, mcp: { name: 'desk', createdAt } })
const instance = { id: 'chat1', kind: 'aliceSession', config: { settings: { session: '', view: '' } } }
const workspaces = () => [{ id: 'w1', layout: { panes: [{ widgets: [structuredClone(instance)] }] } }]
const store = createStore({ prefs: { agent: agent(100) }, workspace: { workspaces: workspaces() } })
const host = { store }
const root = createRoot(document.getElementById('root'))
function set(key, value) {
  instance.config.settings[key] = value
  store.setState((state) => ({ ...state, workspace: { workspaces: workspaces() } }))
  render()
}
function render() {
  const current = structuredClone(instance)
  const ctx = {
    instance: current, settings: current.config.settings, workspaceId: 'w1',
    dispatch: (action) => set(action.key, action.value), openDialog: () => {},
  }
  root.render(h(I18nProvider, { i18n }, h(PanelHostContext.Provider, { value: host }, h(AliceSessionBody, { ctx }))))
}
window.panelTest = {
  set,
  reissue: (createdAt) => {
    store.setState((state) => ({ ...state, prefs: { agent: agent(createdAt) } }))
    render()
  },
}
render()
`

const SERVICE = 'http://127.0.0.1:9'
let server: ViteDevServer
let browser: Browser
let origin: string

beforeAll(async () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  server = await createServer({
    root,
    cacheDir: 'node_modules/.vite-alice-session-test',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'alice-session-test-fixture',
        resolveId: (id) => (id === '/__alice_session_test__.js' ? '\0alice-session-test.js' : undefined),
        load: (id) => (id === '\0alice-session-test.js' ? fixture : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__alice_session_test__') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await vite.transformIndexHtml(
                '/__alice_session_test__',
                '<div id="root"></div><script type="module" src="/__alice_session_test__.js"></script>',
              ),
            )
          })
        },
      },
    ],
  })
  await server.listen()
  origin = server.resolvedUrls!.local[0]
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
  await warmUp(browser, server, '/__alice_session_test__')
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

/** 开一页面板：记下发出去的每个请求（方法与路径）。 */
async function openPanel() {
  const page = await browser.newPage()
  const requests: string[] = []
  await page.addInitScript((url) => {
    Object.assign(window, {
      katanaDesktop: {
        service: () => Promise.resolve({ url, token: 'test-token' }),
        onServiceChanged: () => () => {},
        setAppearance: () => {},
      },
    })
  }, SERVICE)
  await page.route(`${SERVICE}/**`, async (route) => {
    const request = route.request()
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET,POST,DELETE',
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    const url = new URL(request.url())
    requests.push(`${request.method()} ${url.pathname}`)
    const session = { wsId: 'desk', sessionId: 'A' }
    const reply = (body: unknown) =>
      route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname === '/health')
      return reply({ ok: true, service: 'katana-service', version: 'test', protocol: SERVICE_PROTOCOL })
    if (url.pathname === '/mcp/chat' && request.method() === 'POST') return reply({ session })
    if (url.pathname === '/mcp/chat')
      return reply({
        sessions: [
          {
            session,
            title: '对话甲',
            titled: false,
            createdAt: 1,
            updatedAt: 1,
            messages: 1,
            phase: 'idle',
            agent: 'mcp:desk',
            match: null,
          },
        ],
      })
    if (url.pathname === '/mcp/chat/A')
      return reply({
        snapshot: {
          agent: 'mcp:desk',
          phase: 'idle',
          messages: [{ role: 'user', content: '第一句', timestamp: 1 }],
          streamingMessage: null,
          requests: [],
          error: null,
          revision: 1,
        },
      })
    return route.fulfill({ status: 404, headers: cors })
  })
  await page.goto(`${origin}__alice_session_test__`)
  return { page, requests }
}

const inputOf = (page: Page) => page.locator('textarea[data-agent-input]')
const set = (page: Page, key: string, value: string) =>
  page.evaluate(`window.panelTest.set(${JSON.stringify(key)}, ${JSON.stringify(value)})`)
const newChat = async (page: Page) => {
  await set(page, 'session', '')
  await set(page, 'view', '')
}
async function sendFirst(page: Page) {
  await inputOf(page).fill('第一句')
  await page.getByRole('button', { name: '发送' }).click()
  await expectPage(page.getByRole('log')).toContainText('第一句')
  await expectPage(inputOf(page)).toHaveValue('')
}
async function reopenFromHistory(page: Page) {
  await set(page, 'view', 'history')
  await page.getByRole('option', { name: '对话甲' }).click()
}

it('每段对话的草稿只属于它自己：从历史重开刚开好的会话，不拿新对话的草稿盖掉它', async () => {
  const { page, requests } = await openPanel()
  try {
    await sendFirst(page)
    await inputOf(page).fill('草稿甲')
    await newChat(page)
    await expectPage(inputOf(page)).toHaveValue('')
    await inputOf(page).fill('草稿乙')
    await reopenFromHistory(page)
    await expectPage(inputOf(page)).toHaveValue('草稿甲')
    await newChat(page)
    await expectPage(inputOf(page)).toHaveValue('草稿乙')
    expect(requests.filter((r) => r.startsWith('POST'))).toEqual(['POST /mcp/chat'])
  } finally {
    await page.close()
  }
}, 120_000)

it('同名换发令牌后，面板直接是能打字的新对话，不去读旧会话', async () => {
  const { page, requests } = await openPanel()
  try {
    await sendFirst(page)
    requests.length = 0
    await page.evaluate('window.panelTest.reissue(200)')
    await expectPage(page.getByRole('heading', { name: '问 MCP · desk 点什么' })).toBeVisible()
    await expectPage(inputOf(page)).toBeEditable()
    await page.waitForTimeout(500)
    expect(requests.filter((r) => r.endsWith('/mcp/chat/A'))).toEqual([])
  } finally {
    await page.close()
  }
}, 120_000)
