// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'

/** 新建 › 从模板新建…：在模板库里按名字新建一个工作区。 */
export async function newFromTemplate(page: Page, name: string) {
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '从模板新建…' }).click()
  const cards = page.getByRole('dialog', { name: '模板库' }).getByRole('list', { name: '模板' })
  await cards.getByRole('button', { name, exact: true }).click()
}

/** 盯着实时成交的用例要一分钟一根：在图上直接敲 1，回车。 */
export async function toOneMinute(page: Page) {
  const chart = page.getByRole('region', { name: /（窗格 1）$/ })
  await chart.locator('.kc-chart-plot').click()
  await page.keyboard.type('1')
  await page.keyboard.press('Enter')
  await chart.getByRole('button', { name: '1m，改时间框架' }).waitFor()
}
