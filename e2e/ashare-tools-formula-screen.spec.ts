// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { querySimCnFormula } from '../packages/market/src/sim/index.ts'
import { openPanel } from './support'

// 选股公式（#2733，复盘吧 Z94、tick-stock-panel S03 / S09）：打开工具、点卡片筛成单条、展开一行看为什么命中、点一行联动品种、盯着一条、
// 在策略池里拿掉一条。数取服务测试车道里的模拟 A 股（packages/market/src/sim/cn-formulas.ts，跟真实源同一份公式），2026-09-30（周三）北京时间 20:00。
// 期望值用同一份夹具函数算（querySimCnFormula），不手抄数；另有不从夹具来的断言（18 张卡片、命中上百只、筛完每行都带那条公式），夹具空了会红。

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const sim = { now: () => EVENING }

async function open(page: Page) {
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 760,
    height: 900,
    time: EVENING,
    settings: { tool: 'cn-formula-screen' },
  })
  await expect(page.locator('.kc-fs-card')).toHaveCount(18, { timeout: 60_000 })
}

const card = (page: Page, id: string) => page.locator(`.kc-fs-card[data-formula="${id}"]`)
const rows = (page: Page) => page.locator('.kc-fs-table [data-row]')

test('ashare-tools-formula-screen', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await open(page)
  const counts = (await querySimCnFormula(sim, 'cn.formulaCounts', {})).rows
  const hits = (await querySimCnFormula(sim, 'cn.formulaHits', {})).rows
  expect(hits.length).toBeGreaterThan(100)

  // 卡片：今日命中与比上一交易日跟服务给的一样；增减用中性的「+3」「−2」写。
  const macd = counts.find((row) => row.formula === 'macd-golden')!
  await expect(card(page, 'macd-golden').locator('[data-slot="formula-count"]')).toHaveText(String(macd.hits))
  const delta = Number(macd.hits) - Number(macd.prevHits)
  await expect(card(page, 'macd-golden').locator('[data-slot="formula-delta"]')).toHaveText(
    delta > 0 ? `+${delta}` : delta < 0 ? `−${-delta}` : '±0',
  )
  await expect(page.locator('.kc-fs-sum')).toContainText(`命中 ${hits.length} 只`)
  // 合并表按命中条数从多到少：第一行就是服务给的头一只。
  await expect(rows(page).first()).toContainText(String(hits[0].name))

  // 点卡片：表筛成命中这一条的票，每一行都带这条公式的标签；再点「全部」回来。
  await card(page, 'macd-golden').locator('.kc-fs-card-main').click()
  await expect(card(page, 'macd-golden').locator('.kc-fs-card-main')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.kc-fs-sum')).toContainText(`「MACD 金叉」命中 ${macd.hits} 只`)
  const shown = await rows(page).count()
  expect(shown).toBeGreaterThan(0)
  for (let at = 0; at < shown; at++)
    await expect(rows(page).nth(at).locator('.kc-fs-chip[data-formula="macd-golden"]')).toBeVisible()

  // 展开第一行：为什么命中——这条公式的每个条件都写实际值与阈值，命中的全是 ✓。
  const first = rows(page).first()
  const name = (await first.locator('.kc-an-symbol-name').innerText()).trim()
  await first.getByRole('button', { name: `${name} 为什么命中` }).click()
  const why = page.getByRole('region', { name: 'MACD 金叉 为什么命中' })
  await expect(why).toBeVisible()
  await expect(why.locator('tr')).toHaveCount(3)
  await expect(why.locator('tr').first()).toContainText('今天 DIF > DEA')
  await expect(why.getByLabel('满足')).toHaveCount(3)
  await expect(why.locator('.kc-fs-why-num').first()).toHaveText(/^-?\d+\.\d{3}$/)

  // 点一行：品种写进联动组（面板发 symbol 动作），写的是这一行的代码。
  const symbol = String(hits.find((row) => row.name === name)!.symbol)
  await first.locator('.kc-fs-chips').click()
  await expect
    .poll(() =>
      page.evaluate(
        (want) => window.panelHarness.actions.some((action) => action.type === 'symbol' && action.symbol === want),
        symbol,
      ),
    )
    .toBe(true)

  // 盯着「海龟 20 日突破」：卡片名后出眼睛；今天新命中它的票，标签上标「新」（琥珀色）。
  await page.locator('.kc-fs-all').click()
  await card(page, 'turtle-20').hover()
  await card(page, 'turtle-20')
    .getByRole('button', { name: /^盯着「海龟 20 日突破」/ })
    .click()
  await expect(card(page, 'turtle-20')).toHaveAttribute('data-watched', 'true')
  const freshTurtle = hits.filter((row) => String(row.newHits).split(',').includes('turtle-20')).length
  expect(freshTurtle).toBeGreaterThan(0)
  await expect(page.locator('.kc-fs-sum')).toContainText(`盯着的新命中 ${freshTurtle}`)
  await expect(page.locator('.kc-fs-chip.is-watched[data-formula="turtle-20"]').first()).toBeVisible()

  // 策略池：拿掉「MACD 金叉」，卡片少一张，表里不再有它的标签。
  await page.getByRole('button', { name: /^策略池/ }).click()
  const pool = page.getByRole('dialog', { name: '策略池' })
  await pool.getByRole('checkbox', { name: 'MACD 金叉' }).click()
  await pool.getByRole('button', { name: '完成' }).click()
  await expect(page.locator('.kc-fs-card')).toHaveCount(17)
  await expect(page.locator('.kc-fs-chip[data-formula="macd-golden"]')).toHaveCount(0)
  expect(errors).toEqual([])
})
