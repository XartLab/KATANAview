// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { openPanel, setTime } from './support'

// 台账：T+1 可卖与按账户导出成交（#2788，TSP 对齐表 P07、P08）。走本机服务的测试车道：开 A 股模拟盘账户、市价买入 100 股，
// 仓位表「仓位 / 可卖」写「多 100 / 0」并标 T+1、悬停写清锁定量；拨到下一个交易日（周五买、周一）可卖恢复，网关也收下这 100 股的卖单
// （下单校验与仓位表读同一个函数），挂着的卖单占用可卖、格里换成「挂单」；交易表「导出 CSV」的行数与台账一致、带 BOM、时间写北京时间。

const at = (text: string) => Date.parse(`${text}+08:00`)
const STOCK = '605990.XSHG'
const FRIDAY = at('2026-10-09T10:30:00')
const MONDAY = at('2026-10-12T10:30:00')

type Outcome = { ok: boolean; message?: string; order?: { id: string } }

const command = (page: Page, run: string, input: unknown) =>
  page.evaluate(
    ([name, arg]) => {
      const execution = window.panelHarness.execution as unknown as Record<string, (value: unknown) => Promise<unknown>>
      return execution[name as string](arg)
    },
    [run, input] as const,
  ) as Promise<Outcome>

async function paperAccount(page: Page): Promise<string> {
  const opened = await command(page, 'openPaperAccount', {
    name: 'A股模拟',
    market: 'ashare',
    initialCash: '1000000',
    currency: 'CNY',
  })
  expect(opened.ok, opened.message).toBe(true)
  let id = ''
  await expect(async () => {
    const accounts = (await page.evaluate(() => window.panelHarness.ledgerQuery({ kind: 'accounts' }))) as {
      id: string
      source: string
    }[]
    id = accounts.find((account) => account.source === 'paper')?.id ?? ''
    expect(id).not.toBe('')
  }).toPass()
  return id
}

/** 下单：模拟盘要先收到这个品种的实时行情（算涨跌停要昨收），没到时网关拒并写「稍等」，重试到收下为止。 */
async function place(page: Page, request: Record<string, unknown>) {
  await expect(async () => {
    const result = await command(page, 'place', request)
    expect(result.ok, result.message).toBe(true)
  }).toPass({ timeout: 20_000 })
}

const sizeCell = (page: Page) =>
  page.locator('#pane .kc-dt-row').filter({ hasText: '605990' }).locator('[data-col="size"]')

test('模拟盘今日买入可卖为 0 并写明 T+1，下一个交易日恢复；导出 CSV 的行数与台账一致', async ({ page }) => {
  test.setTimeout(120_000)
  await openPanel(page, {
    kind: 'positions',
    symbol: null,
    time: FRIDAY,
    toolbar: true,
    width: 900,
    height: 360,
    displayZone: 'Asia/Shanghai',
    settings: { view: 'symbolAccount' },
    peer: { kind: 'trades', symbol: null },
  })
  const account = await paperAccount(page)
  await place(page, { account, instrument: STOCK, side: 'buy', type: 'market', qty: '100' })
  // 市价单在下一笔行情成交：拨一分钟让模拟行情推一笔
  await setTime(page, FRIDAY + 60_000)
  await expect(sizeCell(page)).toContainText('多 100 / 0')
  await expect(sizeCell(page)).toContainText('T+1')
  await expect(sizeCell(page)).toHaveAttribute('title', /今日买入 T\+1 锁定 100/)
  // 同一天卖被网关按同一个函数拒
  const refused = await command(page, 'check', { account, instrument: STOCK, side: 'sell', type: 'market', qty: '100' })
  expect(refused.ok).toBe(false)

  // 下一个交易日（周五买、周一卖）：仓位表的「今天」每分钟换一次，这里重开页面读新的一天
  await setTime(page, MONDAY)
  await page.reload()
  await page.waitForFunction(() => window.serviceHarness?.ready() === true, undefined, { timeout: 20_000 })
  await expect(sizeCell(page)).toHaveText(/^多 100$/)
  // 网关收下 100 股的限价卖单（挂在远高于现价处不成交）：挂单占用可卖，格里写「挂单」
  const price = await page.evaluate(async (ref) => {
    const orders = (await window.panelHarness.ledgerQuery({ kind: 'trades' })) as {
      instrument: string
      price: string
    }[]
    return orders.find((trade) => trade.instrument === ref)!.price
  }, STOCK)
  await place(page, {
    account,
    instrument: STOCK,
    side: 'sell',
    type: 'limit',
    qty: '100',
    price: (Math.round(Number(price) * 105) / 100).toFixed(2),
  })
  await expect(sizeCell(page)).toContainText('多 100 / 0')
  await expect(sizeCell(page)).toContainText('挂单')
  await expect(sizeCell(page)).toHaveAttribute('title', /挂单占用 100/)

  // 交易表「导出 CSV」：先看行数与区间，再下载；行数与台账里这个账户的成交一致
  const ledgerRows = (await page.evaluate(
    (id) => window.panelHarness.ledgerQuery({ kind: 'trades', account: id }),
    account,
  )) as unknown[]
  await page.locator('#pane2').getByRole('button', { name: '导出 CSV' }).click()
  const dialog = page.getByRole('dialog', { name: '导出成交 CSV' })
  await expect(dialog.getByRole('status')).toContainText(`将导出 ${ledgerRows.length} 行，区间 2026-10-09 – 2026-10-09`)
  // 文件名写在对话框里（下载的文件名在 Linux 上随系统语言：不是 UTF-8 的环境里 Chromium 把非 ASCII 的名字换成 download，所以只核对话框）
  await expect(dialog.getByRole('status')).toContainText('A股模拟 成交台账 2026-10-09_2026-10-09.csv')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: '下载 CSV' }).click(),
  ])
  const text = await readFile(await download.path(), 'utf8')
  expect(text.charCodeAt(0)).toBe(0xfeff)
  const lines = text.slice(1).trimEnd().split('\r\n')
  expect(lines[0]).toBe('账户,品种,方向,数量,价格,时间（北京时间）,手续费,手续费币种,备注')
  expect(lines).toHaveLength(ledgerRows.length + 1)
  expect(lines[1]).toMatch(/^A股模拟,605990,买入,100,[\d.]+,2026-10-09 10:3\d:\d\d,[\d.]+,CNY,$/)
})
