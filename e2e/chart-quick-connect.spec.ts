// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openPanel } from './support'

// 首屏的图表（#352 P0-1）：服务连着、一个数据源都没连、没选品种时，空态里有「连接模拟行情」一键按钮；
// 点一下连上，图表（连同它的联动组）直接打开这个数据源的第一个品种，不用先去连接窗。已经连着数据源的图表不出这个按钮。

test('chart-quick-connect: 一键连接并打开第一个品种', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openPanel(page, { kind: 'chart', symbol: null, linked: false, width: 640, height: 400 })
  const state = page.locator('#pane .kc-panel-state')
  await expect(state).toContainText('连接行情，开始看图')
  await state.getByRole('button', { name: '连接模拟行情' }).click()
  await expect
    .poll(() => page.evaluate(() => window.panelHarness.actions.filter((action) => action.type === 'symbol')))
    .toHaveLength(1)
  await expect(state).toHaveCount(0)
  expect(errors).toEqual([])
})

test('chart-quick-connect: 数据源已连着时没有这个按钮', async ({ page }) => {
  await openPanel(page, { kind: 'chart', symbol: null, width: 640, height: 400 })
  const state = page.locator('#pane .kc-panel-state')
  await expect(state).toContainText('选择一个品种开始看图')
  await expect(state.getByRole('button', { name: /^连接/ })).toHaveCount(0)
})

test('chart-quick-connect: 没连任何数据源时，别的格子只写一句状态，不放按钮；唯一的主按钮在图表里', async ({
  page,
}) => {
  await openPanel(page, { kind: 'dom', symbol: null, connect: false, linked: false, width: 400, height: 400 })
  const state = page.locator('#pane .kc-panel-state')
  await expect(state).toContainText('连上行情后显示')
  await expect(state.getByRole('button')).toHaveCount(0)
  // 状态标签（「未连接」「未激活」这类跟标题重复的小字）不再画。
  await expect(page.locator('#pane .kc-state-tag')).toHaveCount(0)
})

test('chart-quick-connect: 账户表没有账户时主按钮是「连接交易账户」，补录成交一直是文字链接，连没连数据源都一样', async ({
  page,
}) => {
  // #1452 起账户空态的主入口是连接交易账户（账户来自连接），手动补录降成小链接；它不再跟数据源连没连走。
  for (const connect of [false, true]) {
    await openPanel(page, { kind: 'accounts', symbol: null, connect, width: 640, height: 320 })
    const state = page.locator('#pane .kc-panel-state')
    await expect(state).toContainText('还没有连接交易账户')
    await expect(state.locator('.k-btn.pri')).toHaveText('连接交易账户')
    await expect(state.getByRole('button', { name: /^补录成交/ })).toHaveClass(/lnk/)
  }
})
