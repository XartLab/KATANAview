// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 自带对话（#1915 第二刀）：对话面板接「自带助手」，模型跑在本机服务里（测试车道上是夹具模型，不连外网），页面经 SSE 收流式回复。
// 判据：流式写出来（先半截后整句）；调只读工具走 window.katana 的 guard；页面的网络请求、响应与存储里查不到服务环境里的 API key。

const BUILTIN = { connected: 'builtin', url: 'http://127.0.0.1:47331' }
/** 服务进程的环境里放的假 key（playwright.config.ts）：页面里任何地方出现它都是泄露。 */
const KEY_SENTINEL = 'sk-ant-e2e-sentinel-do-not-leak'

const input = (page: Page) => page.getByRole('textbox', { name: '给 Agent 的话' })

async function openChat(page: Page) {
  await page.addInitScript((agent) => {
    // 应用共用的找服务走桌面桥：交出测试车道的地址（跟 connections.spec 一样）。
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      harnessAgent: agent,
      katanaDesktop: { service: discover, onServiceChanged: () => () => {} },
    })
  }, BUILTIN)
  await openPanel(page, { kind: 'aliceSession', symbol: null, width: 520, height: 520 })
}

/** 记下页面发出的每个请求（地址、头、请求体）与收到的每个服务响应的正文。 */
function recordTraffic(page: Page) {
  const seen: string[] = []
  page.on('request', (request) => {
    seen.push(`${request.method()} ${request.url()} ${JSON.stringify(request.headers())} ${request.postData() ?? ''}`)
  })
  page.on('response', (response) => {
    if (response.url().includes('/chat/') && !response.url().endsWith('/events'))
      void response.text().then(
        (text) => seen.push(text),
        () => {},
      )
  })
  return seen
}

test('builtin-chat-streams', async ({ page }) => {
  const traffic = recordTraffic(page)
  await openChat(page)
  await expect(page.getByRole('heading', { name: '问 自带助手 点什么' })).toBeVisible()
  await input(page).fill('hello builtin')
  await page.keyboard.press('Enter')
  await expect(page.locator('.kc-chat-user')).toHaveText('hello builtin')
  // 字是一段一段写出来的：先看到写了一半（带光标），再看到整句。
  await expect(page.locator('.kc-chat-caret')).toHaveCount(1)
  await expect(page.locator('.kc-chat-text').last()).toContainText('Fixture reply to: hello builtin', {
    timeout: 10_000,
  })
  await expect(page.locator('.kc-chat-caret')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '发送' })).toBeVisible()

  // 页面发出的请求、收到的响应、存的东西里都没有服务环境里的 key。
  const stored = await page.evaluate(async () => {
    const keep = (store: Storage) =>
      Object.entries(store)
        .map(([key, value]) => `${key}=${value}`)
        .join(' ')
    const dump: string[] = [keep(localStorage), keep(sessionStorage)]
    for (const database of await indexedDB.databases()) dump.push(database.name ?? '')
    return dump.join('\n')
  })
  expect(traffic.length).toBeGreaterThan(0)
  expect(traffic.join('\n')).not.toContain(KEY_SENTINEL)
  expect(stored).not.toContain(KEY_SENTINEL)
  // 页面确实在跟服务的对话接口说话（不是空转）。
  expect(traffic.some((line) => line.includes('/chat/sessions'))).toBe(true)
})

test('builtin-chat-reads-through-the-guard', async ({ page }) => {
  await openChat(page)
  // 夹具模型被要求调 watchlists 这个只读工具：页面经 window.katana 的 guard 执行，结果交回，模型把它说出来。
  await input(page).fill('tool:watchlists')
  await page.keyboard.press('Enter')
  await expect(page.locator('.kc-chat-text').last()).toContainText('tool result:', { timeout: 10_000 })
  const step = page.locator('.kc-chat-step.is-done')
  await expect(step).toContainText('watchlists')
})
