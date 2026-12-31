// SPDX-License-Identifier: AGPL-3.0-only
// Playwright 和独立 Node 启动器共用。此处不引入测试 runner、Agent 或原生模块。
import { expect, type Locator, type Page } from '@playwright/test'

export const connectionDialog = (page: Page) => page.locator('.kc-conn')

/** 连接窗里「交易账户 › 添加 → 本机模拟」，停在开户表单上；返回那张表。 */
export async function openPaperForm(connections: Locator) {
  await connections.getByRole('button', { name: '添加交易账户' }).click()
  await connections.getByRole('button', { name: '本机模拟', exact: true }).click()
  return connections.page().getByRole('region', { name: '模拟盘', exact: true })
}

/** 「行情数据 › 添加 → 其他 → 模拟行情」：点一下就连上，回到列表。 */
export async function addSimFeed(connections: Locator) {
  await connections.getByRole('button', { name: '添加行情数据' }).click()
  await connections.getByText('其他', { exact: true }).click()
  await connections.getByRole('button', { name: '模拟行情', exact: true }).click()
  await expect(connections.getByRole('listitem', { name: '模拟行情', exact: true })).toBeVisible()
}
