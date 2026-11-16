// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'

// 按事件的提示音（#744）：整个应用里「设置 › 声音」有「按事件」一节，每个事件一行（开关、选音、试听）；
// 订单类事件等交易接入，不出行。关掉「数据源断开」以后刷新页面仍是关的（存进个人偏好）。不听声音，只看界面。

test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

async function openSoundPage(page: Page) {
  await page.getByRole('button', { name: '打开菜单' }).click()
  // 主菜单只有一项「设置…」（#1832），页在对话框左边的页列表里
  await page.getByRole('menuitem', { name: '设置…' }).click()
  await page
    .getByRole('dialog', { name: '设置' })
    .getByRole('navigation', { name: '设置页' })
    .getByRole('button', { name: '声音' })
    .click()
  const events = page.getByRole('dialog', { name: '设置' }).getByRole('region', { name: '按事件' })
  await expect(events).toBeVisible()
  return events
}

test('sound-events: 设置 › 声音 里每个事件一行；关掉「数据源断开」，刷新后仍是关的', async ({ page }) => {
  await openApp(page)
  await expect(page).toHaveURL(/#\/w\//)
  let events = await openSoundPage(page)

  const names = ['价格提醒', 'Smart Tape 提醒', '数据源连上', '数据源断开', '本机服务连上', '本机服务断开']
  for (const name of names) {
    const toggle = events.getByRole('switch', { name, exact: true })
    await expect(toggle).toBeVisible()
    await expect(toggle).toBeChecked()
    await expect(events.getByRole('combobox', { name: `${name}的声音` })).toBeVisible()
    await expect(events.getByRole('button', { name: `试听${name}` })).toBeEnabled()
  }
  // 行从上到下照事件表的顺序；订单类（下单、成交、撤单、拒单）等交易接入，没有开关。
  expect(await events.getByRole('switch').evaluateAll((nodes) => nodes.map((node) => node.ariaLabel))).toEqual(names)
  // 默认的音：断开是紧急警告，恢复是确认，磁带提醒按每条提醒自己的音高。
  await expect(events.getByRole('combobox', { name: '数据源断开的声音' })).toHaveText('紧急警告')
  await expect(events.getByRole('combobox', { name: '数据源连上的声音' })).toHaveText('确认')
  await expect(events.getByRole('combobox', { name: 'Smart Tape 提醒的声音' })).toHaveText('按提醒自己的音高')

  // 关掉「数据源断开」：开关拨到关，这一行的试听跟着不能点。
  const off = events.getByRole('switch', { name: '数据源断开', exact: true })
  await off.click()
  await expect(off).not.toBeChecked()
  await expect(events.getByRole('button', { name: '试听数据源断开' })).toBeDisabled()
  // 「数据源连上」改成告警音。
  await events.getByRole('combobox', { name: '数据源连上的声音' }).click()
  await page.getByRole('option', { name: '提醒', exact: true }).click()
  await expect(events.getByRole('combobox', { name: '数据源连上的声音' })).toHaveText('提醒')

  await page.reload()
  await expect(page).toHaveURL(/#\/w\//)
  events = await openSoundPage(page)
  await expect(events.getByRole('switch', { name: '数据源断开', exact: true })).not.toBeChecked()
  await expect(events.getByRole('switch', { name: '数据源连上', exact: true })).toBeChecked()
  await expect(events.getByRole('combobox', { name: '数据源连上的声音' })).toHaveText('提醒')
})
