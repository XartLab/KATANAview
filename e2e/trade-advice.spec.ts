// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel, setTime } from './support'

// 像买卖指令的措辞（#2793，TSP H08）。Agent 用夹具模型（话里写 reply:<文字> 就照这段文字回），测试车道里的服务跑无人值守任务。
// 第一条在对话里：一条含指令措辞的回答被标出，悬停有理由，点计数依次定位；一条只有龙虎榜数据的回答不标、底下没有计数。
// 第二条在收件箱：两个任务各写一份报告，有措辞的那份在列表里带个数小标、正文里标出；只有龙虎榜数据的那份都没有。
// 断言用户看得见的：标出的原文、悬停的理由、计数行的字、定位后焦点落在哪一处。颜色与像素不在这里量（docs/contributing/testing.md）。

const BUILTIN = { connected: 'builtin', url: 'http://127.0.0.1:47331' }
const beijing = (iso: string) => Date.parse(`${iso}+08:00`)

const ADVICE = '短线建议逢低买入，止损位 9.80 元；放量突破可以适当加仓。'
const DRAGON_TIGER = '龙虎榜：机构专用席位净买入 1.2 亿元，买入额 3.45 亿，卖出额 1.02 亿；北向持有市值 1200 亿。'

async function useBuiltin(page: Page) {
  await page.addInitScript((agent) => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      harnessAgent: agent,
      katanaDesktop: { service: discover, onServiceChanged: () => () => {}, setAppearance: () => {} },
    })
  }, BUILTIN)
}

test('对话：含指令措辞的回答标出三处、悬停写理由、点计数依次定位；只有龙虎榜数据的回答不标', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await useBuiltin(page)
  await openPanel(page, {
    kind: 'aliceSession',
    symbol: null,
    width: 760,
    height: 640,
    time: beijing('2026-12-08T20:00:00'),
  })
  const box = page.getByRole('textbox', { name: '给 Agent 的话' })
  const turns = page.locator('.kc-chat-turn')

  await box.fill(`reply:${ADVICE}`)
  await box.press('Enter')
  const first = turns.first()
  await expect(first.getByText('AI 生成，仅供参考，不构成投资建议')).toBeVisible({ timeout: 30_000 })
  // 提示卡关闭时仍挂在正文中。逐字核对可见原文，理由在悬停后另验。
  const answer = first.locator('.kc-chat-text')
  await expect(answer).toBeVisible()
  await expect(answer).toHaveText(ADVICE, { useInnerText: true })
  const marks = first.locator('mark.k-mark')
  await expect(marks).toHaveText(['买入', '止损位', '加仓'])

  // 悬停：写类别与理由。
  await marks.first().hover()
  const reason = page.getByRole('tooltip')
  await expect(reason).toBeVisible()
  await expect(reason).toContainText('像操作指令：「买入」前面有「建议」，是在劝人这样操作')

  // 计数行：点一下到第一处（焦点落在那一处、行尾写理由），再点到第二处。
  const counter = first.getByRole('button', { name: /这条回答里有 3 处像买卖指令的措辞/ })
  await counter.click()
  await expect(counter).toContainText('第 1 / 3 处')
  await expect(marks.first()).toBeFocused()
  await expect(first.getByRole('status').filter({ hasText: '「买入」前面有「建议」' })).toBeVisible()
  await counter.click()
  await expect(counter).toContainText('第 2 / 3 处')
  await expect(marks.nth(1)).toBeFocused()
  await expect(first.getByRole('status').filter({ hasText: '像价位或仓位指令：「止损位」' })).toBeVisible()

  // 只有龙虎榜数据：净买入、买入额、北向持有都是数据名词，一处不标，底下没有计数行。
  await box.fill(`reply:${DRAGON_TIGER}`)
  await box.press('Enter')
  const second = turns.nth(1)
  await expect(second.getByText('AI 生成，仅供参考，不构成投资建议')).toBeVisible({ timeout: 30_000 })
  await expect(second.locator('.kc-chat-text')).toHaveText(DRAGON_TIGER)
  await expect(second.locator('mark.k-mark')).toHaveCount(0)
  await expect(second.getByRole('button', { name: /像买卖指令的措辞/ })).toHaveCount(0)
  expect(errors).toEqual([])
})

/** 经页面（跟界面同一个来源与凭据）往服务建任务，等同在运行中心里填表保存（同 review-flow.spec.ts）。 */
async function createTask(page: Page, name: string, reply: string) {
  const body = JSON.stringify({
    name,
    prompt: `reply:${reply}`,
    missed: 'skip',
    push: { mode: 'off', channels: [] },
    caps: { maxSteps: 10, maxTokens: 10_000, maxDurationSec: 60 },
    trigger: { kind: 'cron', cron: '30 15 * * 1-5', timezone: 'Asia/Shanghai' },
  })
  const status = await page.evaluate(async (payload) => {
    const endpoint = await (
      window as unknown as { katanaDiscover: () => Promise<{ url: string; token: string }> }
    ).katanaDiscover()
    const reply = await fetch(`${endpoint.url}/tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${endpoint.token}`, 'Content-Type': 'application/json' },
      body: payload,
    })
    return reply.status
  }, body)
  expect(status).toBe(200)
}

test('收件箱：有指令措辞的报告在列表里带个数小标、正文里标出；只有龙虎榜数据的报告都没有', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await useBuiltin(page)
  await openPanel(page, { kind: 'inbox', symbol: null, width: 900, height: 600, time: beijing('2026-12-08T15:20:00') })
  await createTask(page, '盘后措辞报告', ADVICE)
  await createTask(page, '盘后龙虎榜报告', DRAGON_TIGER)
  await setTime(page, beijing('2026-12-08T15:29:00'))
  await setTime(page, beijing('2026-12-08T15:30:00'))

  const list = page.getByRole('list', { name: '收件箱' })
  const flagged = list.getByRole('button', { name: /盘后措辞报告/ })
  const plain = list.getByRole('button', { name: /盘后龙虎榜报告/ })
  await expect(flagged).toBeVisible({ timeout: 30_000 })
  await expect(plain).toBeVisible({ timeout: 30_000 })
  // 小标在那一行的按钮里：读屏读到的名字里带个数，看得见的是图标加数字。
  await expect(flagged).toHaveAccessibleName(/3 处像买卖指令的措辞/)
  await expect(flagged.locator('.kc-inbox-advice')).toHaveText('3')
  await expect(plain).not.toHaveAccessibleName(/像买卖指令的措辞/)
  await expect(plain.locator('.kc-inbox-advice')).toHaveCount(0)

  await flagged.click()
  const doc = page.getByRole('article', { name: /盘后措辞报告/ })
  await expect(doc.locator('mark.k-mark')).toHaveText(['买入', '止损位', '加仓'])
  const counter = doc.getByRole('button', { name: /这份报告里有 3 处像买卖指令的措辞/ })
  await counter.click()
  await expect(doc.locator('mark.k-mark').first()).toBeFocused()

  await plain.click()
  const other = page.getByRole('article', { name: /盘后龙虎榜报告/ })
  await expect(other).toContainText('机构专用席位净买入 1.2 亿元')
  await expect(other.locator('mark.k-mark')).toHaveCount(0)
  await expect(other.getByRole('button', { name: /像买卖指令的措辞/ })).toHaveCount(0)
  expect(errors).toEqual([])
})
