// SPDX-License-Identifier: AGPL-3.0-only
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { FIXED_TIME, openPanel } from './support'

// 自定义扩展表（#3034）：连接窗里「添加」→「自定义 API…」→ 贴一份带 tables 的 YAML →「试取一次」，
// 看到清洗后的行（代码统一成「代码.场所」、北交所 920 / 8 / 4 开头都认、列头带单位、数字列右对齐）与「清洗了什么」
// （上游几行、留下几行、代码认不出几行，点开是原样）。只试取，不保存。
// 上游是这个用例自己起的本机假接口（同币安、网络设置的用例的做法，不连外网），回的是服务清洗金样例的第一条（tables.golden.json），
// 所以期望的行与统计跟单测对的是同一份。

type GoldenCase = { yaml: string; payload: unknown; expected: { rows: { symbol: string }[] } }
const GOLDEN = JSON.parse(
  readFileSync(new URL('../packages/service/src/exchanges/custom/tables.golden.json', import.meta.url), 'utf8'),
) as { cases: GoldenCase[] }
const CASE = GOLDEN.cases[0]

let upstream: Server
let port = 0
test.beforeAll(async () => {
  upstream = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify(CASE.payload))
  })
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  port = (upstream.address() as AddressInfo).port
})
test.afterAll(async () => {
  await new Promise((resolve) => upstream.close(resolve))
})

test.use({ viewport: { width: 1000, height: 900 } })

test('贴一份带 tables 的配置，试取一次：清洗后的行带单位，清洗统计写清丢了什么', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, { katanaDesktop: { service: discover, onServiceChanged: () => () => {} } })
  })
  // openPanel 给这个页面建车道（页面里的找服务指向它），再换到连接窗的测试页：初始化脚本跟着页面走（同 import-preview.spec.ts）。
  await openPanel(page, { kind: 'dataStatus', symbol: null, width: 1100, height: 640, time: FIXED_TIME })
  await page.goto('/agents.html?connections&page=connections&service')
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '添加', exact: true }).click()
  await dialog.getByRole('button', { name: '自定义 API…' }).click()

  const editor = dialog.getByRole('region', { name: '添加自定义数据源' })
  await editor
    .getByLabel('配置（YAML）')
    .fill(CASE.yaml.replace('http://127.0.0.1:9/factors', `http://127.0.0.1:${port}/factors`))
  // 只有 tables 的配置：试取的目标就是这张扩展表。
  await expect(editor.getByRole('combobox', { name: '试取的数据集' })).toContainText('扩展表 dailyFactors')
  await editor.getByRole('button', { name: '试取一次' }).click()

  const table = editor.getByRole('table', { name: '试取结果' })
  await expect(table).toBeVisible()
  await expect(editor.getByRole('status')).toContainText('每日因子：清洗后 7 行，下面是前 5 行')
  await expect(editor.getByRole('status')).toContainText('ext.factorFeed.dailyFactors')
  await expect(table.getByRole('columnheader')).toHaveText(['代码', '综合分 (分)'])
  const shown = CASE.expected.rows.slice(0, 5).map((row) => row.symbol)
  expect(shown).toContain('920992.BJSE')
  for (const symbol of shown) await expect(table).toContainText(symbol)
  // 数字列右对齐、等宽数字（算出来的样式，不只看类名）。
  const score = table.getByRole('cell', { name: '91', exact: true })
  await expect(score).toHaveCSS('text-align', 'right')
  await expect(score).toHaveCSS('font-variant-numeric', 'tabular-nums')
  await expect(editor.getByText('这张表不全：清洗时丢了 4 行，原因见下面「清洗了什么」')).toBeVisible()

  const cleaning = editor.getByRole('region', { name: '清洗了什么' })
  await expect(cleaning).toContainText('上游 11 行')
  await expect(cleaning).toContainText('留下 7 行')
  const unrecognized = cleaning.locator('li[data-reason="symbol_unrecognized"]')
  await expect(unrecognized).toContainText('代码认不出')
  await expect(unrecognized).toContainText('3 行')
  const samples = unrecognized.getByRole('list', { name: '前 3 条原样' })
  await expect(samples).toBeHidden()
  await unrecognized.getByText('代码认不出').click()
  await expect(samples).toBeVisible()
  await expect(samples).toContainText('ABC')
  await expect(cleaning.locator('li[data-reason="symbol_normalized"]')).toContainText('7 行')
  expect(errors).toEqual([])
})
