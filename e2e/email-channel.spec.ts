// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test as base } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'
import { withMailService, type FakeSmtp } from './mail-service.mjs'
import { FIXED_TIME } from './support'

// 邮件推送渠道（#3089）：在「设置 › 推送渠道」里加一个邮件渠道，保存时发测试邮件，本机的假收件端收到、界面写成功；
// 授权码错时写认证失败的人话、不留这个渠道、表单不清空。断言用户看到的（列表行、提示）与收件端真收到的信。

const test = base.extend<{ smtp: FakeSmtp; openRelay: boolean; authDelayMs: number }>({
  baseURL: APP_ORIGIN,
  viewport: { width: 1280, height: 860 },
  /** 假收件端不要求登录（内网或本机的邮件服务器）。 */
  openRelay: [false, { option: true }],
  /** 收件端回登录结果前停多久：失败那条用它让页面在测试发送期间至少刷新一次渠道列表（轮询 1 秒一次）。 */
  authDelayMs: [0, { option: true }],
  smtp: async ({ page, openRelay, authDelayMs }, use) => {
    await withMailService(
      APP_ORIGIN,
      FIXED_TIME,
      async (endpoint, smtp) => {
        await page.addInitScript((service) => {
          Object.assign(window, {
            katanaDesktop: {
              service: () => Promise.resolve(service),
              onServiceChanged: () => () => {},
              setAppearance: () => {},
            },
          })
        }, endpoint)
        await use(smtp)
      },
      { authOptional: openRelay, authDelayMs },
    )
  },
})

async function openMailForm(page: import('@playwright/test').Page, smtp: FakeSmtp, password: string | null) {
  await openApp(page)
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  await dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '推送渠道' }).click()
  await dialog.getByLabel('添加哪一类渠道').getByText('邮件', { exact: true }).click()
  const form = dialog.getByRole('form', { name: '添加邮件渠道' })
  // 预设填好服务器与端口：QQ 邮箱是 smtp.qq.com:465、SSL。
  await expect(form.getByLabel('发信服务器')).toHaveValue('smtp.qq.com')
  await expect(form.getByLabel('端口')).toHaveValue('465')
  await form.getByRole('radio', { name: '其他邮箱' }).click()
  await form.getByLabel('发信服务器').fill('127.0.0.1')
  await form.getByLabel('加密方式').getByText('不加密', { exact: true }).click()
  await form.getByLabel('端口').fill(String(smtp.port))
  await form.getByLabel('发件邮箱').fill('bot@example.test')
  if (password === null) {
    // 不要登录的服务器：打开「不需要登录」，用户名与授权码两栏收起。
    await form.getByRole('switch', { name: /不需要登录/ }).click()
    await expect(form.getByLabel('授权码')).toHaveCount(0)
  } else await form.getByLabel('授权码').fill(password)
  await form.getByLabel('收件人').fill('me@example.test；desk@example.test')
  await expect(form).toContainText('发给 2 个地址')
  return { dialog, form }
}

test('邮件渠道：保存并发测试邮件，假收件端收到，列表里出现这个渠道', async ({ page, smtp }) => {
  const { dialog, form } = await openMailForm(page, smtp, 'right-code')
  await form.getByRole('button', { name: '保存并发测试邮件' }).click()
  await expect(dialog.getByRole('status')).toContainText('已保存，测试邮件已发到 2 个收件人')
  const mail = await smtp.waitFor(1)
  expect(mail.subject).toBe('[KATANA] 测试邮件：通知渠道连通性测试')
  expect(mail.to).toEqual(['me@example.test', 'desk@example.test'])
  expect(mail.user).toBe('bot@example.test')
  const row = dialog
    .getByRole('group', { name: '通知渠道' })
    .getByRole('listitem')
    .filter({ hasText: 'b***@example.test' })
  await expect(row).toContainText(`127.0.0.1:${smtp.port} → 2 个收件人`)
  await expect(form).toHaveCount(0)
})

test.describe('测试发送要一会儿', () => {
  // 回认证失败前停 2.5 秒：这期间页面会刷新渠道列表，没测通的渠道不在里面，表单也不能收起、丢掉填的内容。
  test.use({ authDelayMs: 2500 })
  test('邮件渠道：授权码错，写认证失败的人话，不留渠道、表单不清空', async ({ page, smtp }) => {
    const { dialog, form } = await openMailForm(page, smtp, 'wrong-code')
    await form.getByRole('button', { name: '保存并发测试邮件' }).click()
    const alert = form.getByRole('alert')
    await expect(alert).toContainText('测试邮件没发出去，没有保存')
    await expect(alert).toContainText('认证失败：用户名或授权码不对')
    await expect(alert).not.toContainText('wrong-code')
    expect(smtp.received).toEqual([])
    await expect(form.getByLabel('发件邮箱')).toHaveValue('bot@example.test')
    await expect(dialog.getByRole('group', { name: '通知渠道' }).getByRole('listitem')).toHaveCount(0)
  })
})

test.describe('不要求登录的服务器', () => {
  test.use({ openRelay: true })
  test('邮件渠道：「不需要登录」打开后不填授权码也能保存，收件端收到、没有登录', async ({ page, smtp }) => {
    const { dialog, form } = await openMailForm(page, smtp, null)
    await form.getByRole('button', { name: '保存并发测试邮件' }).click()
    await expect(dialog.getByRole('status')).toContainText('已保存，测试邮件已发到 2 个收件人')
    const mail = await smtp.waitFor(1)
    expect(mail.user).toBeNull()
    expect(mail.to).toEqual(['me@example.test', 'desk@example.test'])
  })
})
