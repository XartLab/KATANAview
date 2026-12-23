// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { FIXED_TIME, openPanel } from './support'

// 按配置接的数据源批量导出导入（#3015，TSP X17）：车道里放两份 A 股的源 → 连接窗「按配置接的数据源 › 导出…」两份都勾、导出 ZIP
// （包里没有 URL 里的密钥）→ 删掉其中一份 → 「导入…」选这个 ZIP → 逐份预览：还在的那份撞名、就地换成建议的标识，删掉的那份直接新建 →
// 导入 2 份 → 结果汇总写明要重新填 token → 从本机服务读回来：三份都在，原来那份的配置一字没变。

const QUOTES = `id: ashare-quotes
name: 自建 A 股行情
datasets:
  cn.indices:
    url: https://quotes.example.invalid/indices?apikey=SECRET123&fmt=json
    response_path: data
    field_map: { code: symbol, pct: changePercent }
    formats: { symbol: suffix, changePercent: percent }
`

const LIMITS = `id: ashare-limits
name: 涨跌停池
datasets:
  cn.indices:
    url: https://pool.example.invalid/limits
    response_path: rows
    field_map: { code: symbol, pct: changePercent }
    formats: { symbol: suffix, changePercent: percent }
`

test.use({ viewport: { width: 1000, height: 900 } })

async function openConnections(page: Page) {
  await page.goto('/agents.html?connections&page=connections&service')
  await page.waitForFunction(() => window.agentsHarness !== undefined)
  const pane = page.getByRole('dialog').getByRole('region', { name: '按配置接的数据源' })
  await expect(pane).toBeVisible()
  return pane
}

const listSources = (page: Page) =>
  page.evaluate(async () => {
    const listed = await window.agentsHarness.customSources()?.list()
    return listed?.ok ? listed.value.map((item) => ({ id: item.id, text: item.text, auth: item.auth })) : null
  })

test('两份导出成 ZIP（不含密钥）→ 删一份 → 导入：撞名的就地换标识，删掉的新建，原有的不变', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, { katanaDesktop: { service: discover, onServiceChanged: () => () => {} } })
  })
  // openPanel 给这个页面建车道（页面里的找服务指向它），再换到连接窗的测试页：初始化脚本跟着页面走。
  await openPanel(page, { kind: 'dataStatus', symbol: null, width: 1100, height: 640, time: FIXED_TIME })
  await openConnections(page)
  await page.waitForFunction(() => window.agentsHarness.customSources() !== null)
  const seeded = await page.evaluate(
    async ([quotes, limits]) => {
      const client = window.agentsHarness.customSources()!
      return [(await client.create(quotes)).ok, (await client.create(limits)).ok]
    },
    [QUOTES, LIMITS],
  )
  expect(seeded).toEqual([true, true])

  // 导出：两份默认都勾，URL 里的 apikey 在导出前就列出来
  let pane = await openConnections(page)
  await expect(pane).toContainText('2 份')
  await pane.getByRole('button', { name: '导出…' }).click()
  const exporting = pane.getByRole('region', { name: '导出数据源配置' })
  await expect(exporting.getByRole('list', { name: '要导出的数据源' }).getByRole('listitem')).toHaveCount(2)
  await expect(exporting).toContainText('会去掉：cn.indices：URL 参数 apikey')
  await expect(exporting.getByRole('status')).toHaveText('已选 2 份 · 将去掉 1 项凭据')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    exporting.getByRole('button', { name: '导出 ZIP' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^katana-sources-\d{4}-\d{2}-\d{2}\.zip$/)
  const zipPath = await download.path()
  const files = unzipSync(new Uint8Array(readFileSync(zipPath)))
  expect(Object.keys(files).sort()).toEqual(['ashare-limits.yaml', 'ashare-quotes.yaml', 'manifest.json'])
  const everything = Object.values(files)
    .map((bytes) => strFromU8(bytes))
    .join('\n')
  expect(everything).not.toContain('SECRET123')
  await expect(pane.getByRole('status')).toContainText('去掉了 1 项凭据')

  // 删掉其中一份
  const removed = await page.evaluate(
    async () => (await window.agentsHarness.customSources()!.remove('ashare-limits')).ok,
  )
  expect(removed).toBe(true)
  pane = await openConnections(page)
  await expect(pane).toContainText('1 份')

  // 导入：逐份预览
  await pane.getByRole('button', { name: '导入…' }).click()
  const importing = pane.getByRole('region', { name: '导入数据源配置' })
  await importing.getByLabel('选择要导入的数据源配置').setInputFiles(zipPath)
  const cards = importing
    .getByRole('list', { name: '要导入的数据源' })
    .getByRole('listitem')
    .filter({ has: page.locator('code') })
  await expect(cards).toHaveCount(2)
  const quotes = cards.filter({ hasText: '自建 A 股行情' })
  const limits = cards.filter({ hasText: '涨跌停池' })
  await expect(limits).toContainText('新建')
  await expect(limits.getByRole('checkbox', { name: '导入 涨跌停池' })).toBeChecked()
  await expect(quotes).toContainText('撞名')
  await expect(quotes).toContainText('导出时去掉了：cn.indices：URL 参数 apikey')
  await expect(quotes.getByRole('checkbox', { name: '导入 自建 A 股行情' })).toBeDisabled()
  await expect(importing.getByRole('status')).toHaveText('已勾 1 份 · 1 份撞名待改')

  // 就地换成建议的标识：马上重新问服务，变成能新建并勾上
  await quotes.getByRole('button', { name: '用 ashare-quotes-2' }).click()
  await expect(quotes.getByLabel('新标识')).toHaveValue('ashare-quotes-2')
  await expect(quotes).toContainText('改名后新建')
  await expect(quotes.getByRole('checkbox', { name: '导入 自建 A 股行情' })).toBeChecked()
  await importing.getByRole('button', { name: '导入 2 份' }).click()

  const result = importing.getByRole('status')
  await expect(result).toContainText('新建了 2 份。已有的数据源、配置与 token 都没动')
  await expect(importing).toContainText('要重新填')

  const after = await listSources(page)
  expect(after?.map((item) => item.id).sort()).toEqual(['ashare-limits', 'ashare-quotes', 'ashare-quotes-2'])
  // 原来那份一字没变；新建的那份没有密钥、改成要 token
  expect(after?.find((item) => item.id === 'ashare-quotes')?.text).toBe(QUOTES)
  const copy = after?.find((item) => item.id === 'ashare-quotes-2')
  expect(copy?.text).not.toContain('SECRET123')
  expect(copy?.auth).toBe('query')
  expect(after?.find((item) => item.id === 'ashare-limits')?.text).toBe(LIMITS)
  expect(errors).toEqual([])
})
