// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect as expectPage, type Browser, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { warmUp } from '../../ui/browser-test-support'

// 用真实输入框测试提交、切换会话和回填之间的时序。
const fixture = `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '@lingui/react'
import { i18n } from '/src/i18n/i18n.ts'
import { ChatThread } from '/src/panels/alice-session/ChatThread.tsx'
import { PanelHostContext } from '/src/panels/kit/host.ts'

// host 故意没有 agentGrant：选区文字的发送不再查单独的读授权（用户点选发送即授权）。
const host = { store: {} }
let conversation = 'ws1/s1'
let opening = false
let held = null
const calls = []
function send(text) {
  calls.push(text)
  if (window.__holdSend) return new Promise((resolve, reject) => { held = { resolve, reject } })
  return Promise.reject(new Error('网络断了'))
}
function view() {
  return h(I18nProvider, { i18n },
    h(PanelHostContext.Provider, { value: host },
      h(ChatThread, {
        items: [], busy: false, conversation, opening, panelId: 'chat1', backendId: 'sim',
        recipient: 'claude-code', placeholder: '写点什么', onSend: send, onStop: async () => {},
      })))
}
let root = null
function mount() {
  const holder = document.createElement('div')
  document.getElementById('root').append(holder)
  root = createRoot(holder)
  root.render(view())
}
window.chatTest = {
  calls,
  switchTo: (next, opensFromFirstMessage = false) => { conversation = next; opening = opensFromFirstMessage; root.render(view()) },
  remount: () => { root.unmount(); mount() },
  hold: () => { window.__holdSend = true },
  settleHeld: (message) => {
    const pending = held
    held = null
    window.__holdSend = false
    if (message) pending?.reject(new Error(message))
    else pending?.resolve()
  },
}
mount()
`

let server: ViteDevServer
let browser: Browser
let origin: string

beforeAll(async () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  server = await createServer({
    root,
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'chat-thread-test-fixture',
        resolveId: (id) => (id === '/__chat_thread_test__.js' ? '\0chat-thread-test.js' : undefined),
        load: (id) => (id === '\0chat-thread-test.js' ? fixture : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__chat_thread_test__') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await vite.transformIndexHtml(
                '/__chat_thread_test__',
                '<div id="root"></div><script type="module" src="/__chat_thread_test__.js"></script>',
              ),
            )
          })
        },
      },
    ],
  })
  await server.listen()
  origin = server.resolvedUrls!.local[0]
  // Windows 上单独的 headless_shell 可能在创建进程时返回 EFTYPE。使用同版 Playwright 完整 Chromium 的无头模式。
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
  await warmUp(browser, server, '/__chat_thread_test__')
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

const inputOf = (page: Page) => page.locator('[data-agent-input]')
const draftText = (page: Page) =>
  inputOf(page)
    .locator('.cm-line')
    .evaluateAll((lines) =>
      lines.map((line) => (line.querySelector('.cm-placeholder') ? '' : line.textContent)).join('\n'),
    )
async function replaceDraft(page: Page, text: string) {
  await inputOf(page).click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(text)
}
const callsOf = (page: Page) => page.evaluate('window.chatTest.calls')
const holdSend = (page: Page) => page.evaluate('window.chatTest.hold()')
const settleHeld = (page: Page, message?: string) =>
  page.evaluate(`window.chatTest.settleHeld(${message ? JSON.stringify(message) : 'undefined'})`)

async function sendHeld(page: Page, text: string) {
  await holdSend(page)
  await replaceDraft(page, text)
  await page.getByRole('button', { name: '发送' }).click()
  await expectPage.poll(() => callsOf(page)).toHaveLength(1)
}

it('keeps the submitted text (whitespace intact) ahead of text typed while the send is pending', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}__chat_thread_test__`)
    await sendHeld(page, '你好  \n')
    expect(await callsOf(page)).toEqual(['你好  \n'])
    await replaceDraft(page, '  后续  ')
    await settleHeld(page, '网络断了')
    await expectPage.poll(() => draftText(page)).toBe('你好  \n\n  后续  ')
    await expectPage(page.getByRole('alert')).toHaveText('网络断了')
  } finally {
    await page.close()
  }
}, 120_000)

it('routes a failed send back to the original conversation draft and alert, never the new one', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}__chat_thread_test__`)
    await sendHeld(page, '旧问题')
    await page.evaluate(`window.chatTest.switchTo('ws1/s2')`)
    await page.waitForTimeout(150)
    await inputOf(page).click()
    await page.keyboard.type('新会话的草稿')
    await expectPage.poll(() => draftText(page)).toBe('新会话的草稿')
    await settleHeld(page, '发送失败')
    // 新会话里刚打的字不能被冲掉，alert 也不能带过来。
    await expectPage.poll(() => draftText(page)).toBe('新会话的草稿')
    await expectPage(page.getByRole('alert')).toHaveCount(0)
    // 回到原会话：失败的字和 alert 一起回来。
    await page.evaluate(`window.chatTest.switchTo('ws1/s1')`)
    await expectPage.poll(() => draftText(page)).toBe('旧问题')
    await expectPage(page.getByRole('alert')).toHaveText('发送失败')
    // 再回新会话：自己的草稿还在，alert 不跟着。
    await page.evaluate(`window.chatTest.switchTo('ws1/s2')`)
    await expectPage.poll(() => draftText(page)).toBe('新会话的草稿')
    await expectPage(page.getByRole('alert')).toHaveCount(0)
  } finally {
    await page.close()
  }
}, 120_000)

it('restores into a remounted thread when the send fails after history-away navigation', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}__chat_thread_test__`)
    await sendHeld(page, '挂着的问题')
    await page.evaluate('window.chatTest.remount()')
    await expectPage.poll(() => draftText(page)).toBe('')
    await replaceDraft(page, '重挂载后输入')
    await settleHeld(page, '断线')
    await expectPage.poll(() => draftText(page)).toBe('挂着的问题\n重挂载后输入')
    await expectPage(page.getByRole('alert')).toHaveText('断线')
  } finally {
    await page.close()
  }
}, 120_000)

it('keeps text typed while the first message is opening its new conversation', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}__chat_thread_test__`)
    await page.evaluate(`window.chatTest.switchTo('', false)`)
    await sendHeld(page, '第一句')
    await replaceDraft(page, '接着打')
    await settleHeld(page)
    await page.evaluate(`window.chatTest.switchTo('ws1/created', true)`)
    await expectPage.poll(() => draftText(page)).toBe('接着打')
    expect(await callsOf(page)).toEqual(['第一句'])
  } finally {
    await page.close()
  }
}, 120_000)

it('restores the first message when opening a new conversation fails', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}__chat_thread_test__`)
    await page.evaluate(`window.chatTest.switchTo('')`)
    await sendHeld(page, '第一句')
    await replaceDraft(page, '接着打')
    await settleHeld(page, '开会话失败')
    await expectPage.poll(() => draftText(page)).toBe('第一句\n接着打')
    await expectPage(page.getByRole('alert')).toHaveText('开会话失败')
  } finally {
    await page.close()
  }
}, 120_000)

it('sends panel context to the chosen recipient without a separate read grant, and clears on success', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}__chat_thread_test__`)
    await sendHeld(page, '正常发送')
    await settleHeld(page)
    await expectPage.poll(() => draftText(page)).toBe('')
    await expectPage(page.getByRole('alert')).toHaveCount(0)
    expect(await callsOf(page)).toEqual(['正常发送'])
  } finally {
    await page.close()
  }
}, 120_000)
