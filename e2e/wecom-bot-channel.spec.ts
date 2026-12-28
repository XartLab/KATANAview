// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test as base, type Page } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'
import { FIXED_TIME } from './support'
import { withWecomBotService, type FakeWecomBot } from './wecom-bot-service.mjs'

// 企业微信智能机器人渠道（#3104）：在「设置 › 推送渠道」里填 BotID 与 Secret、连上（本机假服务端按官方帧格式应答），
// 会话进来后勾上，保存时测试消息只发到勾的会话；Secret 错写「凭证不对」、测试消息被拒不存、被别处挤下线写明且能重新连接。
// 断言用户看到的（状态那句话、会话表、列表行、提示）与假服务端真收到的帧。

const test = base.extend<{ bot: FakeWecomBot }>({
  baseURL: APP_ORIGIN,
  viewport: { width: 1280, height: 860 },
  bot: async ({ page }, use) => {
    await withWecomBotService(APP_ORIGIN, FIXED_TIME, async (endpoint, bot) => {
      await page.addInitScript((service) => {
        Object.assign(window, {
          katanaDesktop: {
            service: () => Promise.resolve(service),
            onServiceChanged: () => () => {},
            setAppearance: () => {},
          },
        })
      }, endpoint)
      await use(bot)
    })
  },
})

async function openBotForm(page: Page, secret: string) {
  await openApp(page)
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  await dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '推送渠道' }).click()
  await dialog.getByLabel('添加哪一类渠道').getByText('智能机器人', { exact: true }).click()
  const form = dialog.getByRole('form', { name: '添加企业微信智能机器人' })
  await form.getByLabel('BotID').fill('katana-bot')
  await form.getByLabel('Secret').fill(secret)
  await form.getByRole('button', { name: '连接' }).click()
  return { dialog, form }
}

async function connectAndPick(page: Page, bot: FakeWecomBot) {
  const { dialog, form } = await openBotForm(page, 'right-secret')
  await expect(form.getByText('已连上', { exact: true })).toBeVisible()
  await expect(form).toContainText('还没有会话')
  // 用户在企业微信里给机器人发话：一个单聊、一个群。
  bot.say({ type: 'single', userid: 'zhangsan' })
  bot.say({ type: 'group', chatid: 'wrkGroup01', userid: 'lisi' })
  const chats = form.getByRole('list', { name: '会话' })
  await expect(chats.getByRole('listitem')).toHaveCount(2)
  await expect(chats).toContainText('zhangsan')
  await expect(chats).toContainText('wrkGroup01')
  const save = form.getByRole('button', { name: '保存并发测试消息' })
  await expect(save).toBeDisabled()
  await chats.getByRole('checkbox', { name: '群 wrkGroup01' }).click()
  await expect(form).toContainText('将发给 1 个会话')
  return { dialog, form, save }
}

test('智能机器人：连上、会话进来、勾一个，保存时测试消息只发到勾的会话，列表写已连上', async ({ page, bot }) => {
  const { dialog, form, save } = await connectAndPick(page, bot)
  await save.click()
  await expect(dialog.getByRole('status')).toContainText('已保存，测试消息已发到 1 个会话')
  const sent = await bot.waitFor(1)
  expect(sent.chatid).toBe('wrkGroup01')
  expect(sent.msgtype).toBe('markdown')
  expect(sent.content).toContain('[测试] KATANA 通知渠道连通性测试')
  expect(bot.sent).toHaveLength(1)
  // 草稿那条连接直接转正，没有再订阅一次（再订阅会自己挤自己）。
  expect(bot.subscribes).toBe(1)
  await expect(form).toHaveCount(0)
  const row = dialog.getByRole('group', { name: '通知渠道' }).getByRole('listitem').filter({ hasText: 'katana-bot' })
  await expect(row).toContainText('已连上')
  await expect(row).toContainText('发给 1 个会话（共记下 2 个）')
  // 存好以后在行里改勾选：再勾上单聊，行里写发给 2 个会话。
  await row.getByRole('button', { name: '选会话' }).click()
  await row.getByRole('checkbox', { name: '单聊 zhangsan' }).click()
  await expect(row).toContainText('发给 2 个会话（共记下 2 个）')
  // 页面上任何地方都不出现 Secret。
  await expect(page.locator('body')).not.toContainText('right-secret')
})

test('智能机器人：Secret 错，写「凭证不对」，不能保存，什么都没存', async ({ page, bot }) => {
  const { dialog, form } = await openBotForm(page, 'wrong-secret')
  await expect(form).toContainText('凭证不对：BotID 或 Secret 有误')
  await expect(form.getByRole('button', { name: '保存并发测试消息' })).toBeDisabled()
  expect(bot.subscribes).toBe(0)
  await expect(dialog.getByText('还没有渠道，要人处理的事现在只进通知中心。')).toBeVisible()
})

test('智能机器人：测试消息被企业微信拒收，写原因，不存，表单不动', async ({ page, bot }) => {
  const { dialog, form, save } = await connectAndPick(page, bot)
  bot.sendErrcode = 93006
  await save.click()
  const alert = form.getByRole('alert')
  await expect(alert).toContainText('测试消息没发出去，没有保存')
  await expect(alert).toContainText('errcode 93006')
  await expect(form.getByLabel('BotID')).toHaveValue('katana-bot')
  await expect(form.getByRole('checkbox', { name: '群 wrkGroup01' })).toBeChecked()
  await expect(dialog.getByText('还没有渠道，要人处理的事现在只进通知中心。')).toBeVisible()
})

test('智能机器人：连上后改了 BotID，旧草稿作废、会话与勾选清掉，要重新连接才能保存', async ({ page, bot }) => {
  const { dialog, form, save } = await connectAndPick(page, bot)
  await form.getByLabel('BotID').fill('another-bot')
  await expect(save).toHaveCount(0)
  await expect(form.getByRole('list', { name: '会话' })).toHaveCount(0)
  await expect(form.getByRole('button', { name: '连接', exact: true })).toBeEnabled()
  await expect(dialog.getByText('还没有渠道，要人处理的事现在只进通知中心。')).toBeVisible()
})

test('智能机器人：重新连接还没回来时，旧草稿没了也不解锁；改不了 BotID，存的还是这个机器人', async ({ page, bot }) => {
  const { form } = await connectAndPick(page, bot)
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  let reached = () => {}
  const connected = new Promise<void>((resolve) => (reached = resolve))
  await page.route('**/monitor/wecom-bot/connect', async (route) => {
    const response = await route.fetch()
    reached()
    await held
    await route.fulfill({ response })
  })
  // 旧草稿晚到的「没了」：点重新连接之后，凡是还去问旧草稿的都答 404。
  const polls: string[] = []
  await page.route('**/monitor/wecom-bot/drafts/*', async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    polls.push(route.request().url())
    await route.fulfill({ status: 404, json: { error: 'not_found' } })
  })
  await form.getByRole('button', { name: '重新连接' }).click()
  await connected
  // 旧草稿被作废，不再轮询它：等过一轮轮询，输入框仍锁着。
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 2500)))
  await expect(form.getByLabel('BotID')).toBeDisabled()
  await expect(form.getByLabel('Secret')).toBeDisabled()
  expect(polls.length).toBeLessThanOrEqual(1)
  await page.unroute('**/monitor/wecom-bot/drafts/*')
  release()
  await expect(form.getByText('已连上', { exact: true })).toBeVisible()
  await expect(form.getByLabel('BotID')).toHaveValue('katana-bot')
})

test('智能机器人：被别处挤下线，列表写明、不自动抢回；点重新连接后又连上', async ({ page, bot }) => {
  const { dialog, save } = await connectAndPick(page, bot)
  await save.click()
  await expect(dialog.getByRole('status')).toContainText('已保存')
  const row = dialog.getByRole('group', { name: '通知渠道' }).getByRole('listitem').filter({ hasText: 'katana-bot' })
  await expect(row).toContainText('已连上')
  bot.kick()
  await expect(row).toContainText('被别处挤下线（不自动抢回）')
  // 不自动抢回（隔一段时间仍不重连由单测 wecom-bot.test.ts 量）：这里看到的是没有连着、行里没有「重连中」。
  expect(bot.online()).toBe(false)
  await expect(row).not.toContainText('重连中')
  await row.getByRole('button', { name: '重新连接' }).click()
  await expect(row).toContainText('已连上')
  expect(bot.online()).toBe(true)
})
