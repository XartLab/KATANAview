// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Browser, type Page } from '@playwright/test'
import { openPanel } from './support'

// 会话历史（#3022，TSP H06）：会话清单以本机服务为准。两个浏览器上下文扮两台设备（各自的本地存储，同一个本机服务），
// 测试入口的自带助手是夹具模型，pace:<毫秒> 让回答一段一段慢慢写，能在写到一半时从另一处打开。
// 断言用户看得见的：另一台设备的「历史」里有这个会话、正在写的亮灯；回车打开后接着收到写完，回答只出现一次；
// 搜内容带出命中的那一段；改名两边都变；删除先弹确认、写明删的是服务里的，删了另一台设备上开着它的面板说「会话没了」。

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const BUILTIN = { connected: 'builtin', url: 'http://127.0.0.1:47331' }

async function openDevice(browser: Browser) {
  const context = await browser.newContext({ locale: 'zh-CN' })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript((agent) => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      harnessAgent: agent,
      katanaDesktop: { service: discover, onServiceChanged: () => () => {}, setAppearance: () => {} },
    })
  }, BUILTIN)
  await openPanel(page, { kind: 'aliceSession', symbol: null, width: 760, height: 640, time: EVENING, toolbar: true })
  return { page, errors, close: () => context.close() }
}

const history = (page: Page) => page.getByRole('button', { name: '历史' })
const listbox = (page: Page) => page.getByRole('listbox', { name: '历史会话' })
const search = (page: Page) => page.getByRole('combobox', { name: '搜会话的标题和内容' })

test('会话历史跨设备：另一处列得出、正在写的接着收完；搜内容、改名、删前确认', async ({ browser }) => {
  test.setTimeout(120_000)
  const mark = `h06-${Date.now().toString(36)}`
  const first = await openDevice(browser)
  const second = await openDevice(browser)
  try {
    // 第一台：问一句，回答分三段、每段隔 1.5 秒。
    const box = first.page.getByRole('textbox', { name: '给 Agent 的话' })
    await box.fill(`${mark} 封单强弱怎么排 pace:1500`)
    await box.press('Enter')
    await expect(first.page.locator('.kc-chat-log')).toContainText('Fixture', { timeout: 30_000 })

    // 第二台（没有第一台的本地存储）：历史里有这个会话，标题是第一句话，正在写的亮灯。
    await history(second.page).click()
    const row = listbox(second.page).getByRole('option', { name: new RegExp(mark) })
    await expect(row).toBeVisible({ timeout: 15_000 })
    await expect(row.getByRole('img', { name: '正在写回答' })).toBeVisible()
    await expect(row).toContainText('正在写')

    // 搜索框里 ↓ 选到它、回车打开：写到一半的接上，写完的完整一份、只出现一次。
    await search(second.page).fill(mark)
    await expect(listbox(second.page).getByRole('option')).toHaveCount(1)
    await search(second.page).press('ArrowDown')
    await search(second.page).press('Enter')
    const reply = `Fixture reply to: ${mark} 封单强弱怎么排 pace:1500`
    const log = second.page.locator('.kc-chat-log')
    await expect(log).toContainText(reply, { timeout: 30_000 })
    await expect(second.page.getByText('AI 生成，仅供参考，不构成投资建议')).toHaveCount(1, { timeout: 30_000 })
    expect((await log.innerText()).split(reply).length - 1).toBe(1)
    await expect(first.page.locator('.kc-chat-log')).toContainText(reply)

    // 搜内容（Agent 的回答里才有的字）：带出命中的那一段并标亮。
    await history(second.page).click()
    await search(second.page).fill(`reply to: ${mark}`)
    const hit = listbox(second.page).getByRole('option', { name: new RegExp(mark) })
    await expect(hit.locator('mark')).toHaveText(`reply to: ${mark}`, { timeout: 15_000 })

    // 改名（F2）：第一台的历史里也变了。
    await search(second.page).press('ArrowDown')
    await search(second.page).press('F2')
    const title = second.page.getByRole('textbox', { name: '新标题' })
    await title.fill(`${mark} 早盘复盘`)
    await title.press('Enter')
    await expect(listbox(second.page).getByRole('option', { name: `${mark} 早盘复盘` })).toBeVisible()
    await history(first.page).click()
    await search(first.page).fill(mark)
    await expect(listbox(first.page).getByRole('option', { name: `${mark} 早盘复盘` })).toBeVisible({
      timeout: 15_000,
    })
    // 第一台的面板开着这个会话：行上写「本面板」。
    await expect(listbox(first.page).getByRole('option', { name: `${mark} 早盘复盘` })).toContainText('本面板')

    // 删除：先确认，写明删的是本机服务里的、所有设备都没了；删了列表里没有，第一台的清单跟着变空。
    await search(second.page).fill(mark)
    await second.page.getByRole('button', { name: `删除：${mark} 早盘复盘` }).click()
    const dialog = second.page.getByRole('dialog', { name: '删除这个会话？' })
    await expect(dialog).toContainText('所有浏览器和设备上都看不到了')
    await dialog.getByRole('button', { name: '删除', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(second.page.getByText(`没有搜到「${mark}」`)).toBeVisible()
    await expect(first.page.getByText(`没有搜到「${mark}」`)).toBeVisible({ timeout: 15_000 })
    expect([...first.errors, ...second.errors]).toEqual([])
  } finally {
    await first.close()
    await second.close()
  }
})
