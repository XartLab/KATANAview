// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { querySimCnFormula } from '../packages/market/src/sim/index.ts'
import { openPanel } from './support'

// 选股公式（#2733，复盘吧 Z94、tick-stock-panel S03 / S09）：左栏选公式、头上看口径与阈值、展开一行看为什么命中、点一行联动品种、
// 键盘 ↑↓ 换股（联动）与 ← 换交易日、切到卡片视图（迷你日 K）、盯着一条、在策略池里拿掉一条、「回到最近」、空结果里跳到最近一次有命中的那天。
// 数取服务测试车道里的模拟 A 股（packages/market/src/sim/cn-formulas.ts，跟真实源同一份公式），2026-09-30（周三）北京时间 20:00。
// 期望值用同一份夹具函数算（querySimCnFormula），不手抄数；另有不从夹具来的断言（18 条公式、命中上百只、卡片里有蜡烛），夹具空了会红。

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const sim = { now: () => EVENING }

async function open(page: Page) {
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 1200,
    height: 900,
    time: EVENING,
    settings: { tool: 'cn-formula-screen' },
  })
  await expect(page.locator('.kc-fs-rail-item[data-formula]')).toHaveCount(18, { timeout: 60_000 })
}

const railItem = (page: Page, id: string) => page.locator(`.kc-fs-rail-item[data-formula="${id}"]`)
const rows = (page: Page) => page.locator('.kc-fs-results [data-row]')
const symbolActions = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness.actions.flatMap((action) => (action.type === 'symbol' ? [action.symbol] : [])),
  )

test('ashare-tools-formula-screen', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await open(page)
  const counts = (await querySimCnFormula(sim, 'cn.formulaCounts', {})).rows
  const hits = (await querySimCnFormula(sim, 'cn.formulaHits', {})).rows
  expect(hits.length).toBeGreaterThan(100)

  // 左栏：今日命中与比上一交易日跟服务给的一样；增减用中性的「+3」「−2」写。状态胶囊写扫了几只、命中几只。
  const macd = counts.find((row) => row.formula === 'macd-golden')!
  await expect(railItem(page, 'macd-golden').locator('[data-slot="formula-count"]')).toHaveText(String(macd.hits))
  const delta = Number(macd.hits) - Number(macd.prevHits)
  await expect(railItem(page, 'macd-golden').locator('[data-slot="formula-delta"]')).toHaveText(
    delta > 0 ? `+${delta}` : delta < 0 ? `−${-delta}` : '±0',
  )
  await expect(page.locator('.kc-fs-sum')).toContainText(`命中 ${hits.length} 只`)
  await expect(page.locator('.kc-fs-status')).toContainText(`扫描 ${counts[0].scanned} 只`)
  await expect(page.locator('.kc-fs-status')).toContainText('交易日2026-09-30')
  // 合并表按命中条数从多到少：第一行就是服务给的头一只；行内有迷你日 K（蜡烛）。
  await expect(rows(page).first()).toContainText(String(hits[0].name))
  await expect(rows(page).first().locator('.k-mink-candle').first()).toBeVisible()

  // 左栏选一条：头上写这条的名字与一句话口径；展开条件与阈值，能就地改；表筛成命中这一条的票（标签列改写「同时命中」的别的公式）。
  await railItem(page, 'macd-golden').click()
  await expect(railItem(page, 'macd-golden')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.kc-fs-head-name')).toHaveText('MACD 金叉')
  await expect(page.locator('.kc-fs-head-basis')).toContainText('DIF 当天上穿 DEA')
  await page.getByRole('button', { name: /条件与阈值/ }).click()
  await expect(page.getByRole('list', { name: '要同时满足的条件' }).locator('li')).toHaveCount(3)
  // 跟阈值比的条件写成整句，比较符与现在用的阈值补在后面。
  await expect(page.getByRole('list', { name: '要同时满足的条件' }).locator('li').nth(2)).toHaveText(
    '量比（今天 ÷ 前 5 日均量） ≥ 1.5',
  )
  await expect(page.getByRole('spinbutton', { name: '最低量比' })).toHaveValue('1.5')
  await expect(page.locator('.kc-fs-sum')).toContainText(`命中 ${macd.hits} 只`)
  const macdSymbols = hits.filter((row) => String(row.hits).split(',').includes('macd-golden')).map((row) => row.name)
  await expect(rows(page)).toHaveCount(Number(macd.hits))
  for (const name of await rows(page).locator('.kc-an-symbol-name').allInnerTexts())
    expect(macdSymbols).toContain(name.trim())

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
  await page.keyboard.press('Escape')
  await expect(why).toHaveCount(0)

  // 点一行：品种写进联动组（面板发 symbol 动作）；↓ 换到下一只，也联动。
  const symbolOf = (text: string) => String(hits.find((row) => row.name === text)!.symbol)
  await first.locator('.kc-fs-chips').click()
  await expect.poll(() => symbolActions(page)).toContain(symbolOf(name))
  const second = (await rows(page).nth(1).locator('.kc-an-symbol-name').innerText()).trim()
  await page.keyboard.press('ArrowDown')
  await expect.poll(async () => (await symbolActions(page)).at(-1)).toBe(symbolOf(second))

  // 卡片视图：一只一张，迷你日 K 带 MA 与量柱，最后一根（命中那天）有标记；点卡片也联动。
  await page.locator('.kc-fs-toolbar .k-seg').getByRole('button', { name: '卡片' }).click()
  const cardList = page.getByRole('list', { name: '命中的票（卡片）' })
  await expect(cardList.locator('.kc-fs-rcard')).toHaveCount(Number(macd.hits))
  const firstCard = cardList.locator('.kc-fs-rcard').first()
  await expect(firstCard.locator('.k-mink-candle').first()).toBeVisible()
  await expect(firstCard.locator('[data-ma]')).toHaveCount(3)
  await expect(firstCard.locator('[data-slot="mini-k-hit"]')).toHaveCount(1)
  await firstCard.locator('.kc-fs-rcard-main').click()
  await expect
    .poll(async () => (await symbolActions(page)).at(-1))
    .toBe(String(await firstCard.getAttribute('data-symbol')))
  await page.locator('.kc-fs-toolbar .k-seg').getByRole('button', { name: '表格' }).click()

  // 盯着「海龟 20 日突破」：左栏名后出眼睛；今天新命中它的票，标签上标「新」（琥珀色）。
  await railItem(page, 'turtle-20').click()
  await page.getByRole('button', { name: '盯着', exact: true }).click()
  await expect(railItem(page, 'turtle-20').locator('.kc-fs-rail-watched')).toBeVisible()
  await page.locator('.kc-fs-rail-item.is-all').click()
  const freshTurtle = hits.filter((row) => String(row.newHits).split(',').includes('turtle-20')).length
  expect(freshTurtle).toBeGreaterThan(0)
  await expect(page.locator('.kc-fs-status')).toContainText(`盯着的公式新命中 ${freshTurtle} 只`)
  await expect(page.locator('.kc-fs-chip.is-watched[data-formula="turtle-20"]').first()).toBeVisible()

  // 策略池：拿掉「MACD 金叉」，左栏少一条，表里不再有它的标签。
  await page.getByRole('button', { name: /^策略池/ }).click()
  const pool = page.getByRole('dialog', { name: '策略池' })
  await pool.getByRole('checkbox', { name: 'MACD 金叉' }).click()
  await pool.getByRole('button', { name: '完成' }).click()
  await expect(page.locator('.kc-fs-rail-item[data-formula]')).toHaveCount(17)
  await expect(page.locator('.kc-fs-chip[data-formula="macd-golden"]')).toHaveCount(0)
  // 最后：← 换到前一个交易日，联动组的交易日写成 2026-09-29（面板发 set tradeDate），状态胶囊跟着换。
  await rows(page).first().click()
  await page.keyboard.press('ArrowLeft')
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.panelHarness.actions.some(
          (action) => action.type === 'set' && action.key === 'tradeDate' && action.value === '2026-09-29',
        ),
      ),
    )
    .toBe(true)

  await expect(page.locator('.kc-fs-status')).toContainText('交易日2026-09-29')

  // 「回到最近」：清掉联动组的交易日（面板发 set tradeDate 空串），回到 09-30。
  await page.getByRole('button', { name: '回到最近' }).click()
  await expect(page.locator('.kc-fs-status')).toContainText('交易日2026-09-30')
  // 空的时候给出路：「断板反包」09-30 一只都没命中，写最近一次有命中的那天，点了回放过去。
  const broken = counts.find((row) => row.formula === 'broken-recovery')!
  expect(broken.hits).toBe(0)
  await railItem(page, 'broken-recovery').click()
  const empty = page.locator('.kc-fs-empty-state')
  await expect(empty).toContainText('2026-09-30 没有票命中「断板反包」')
  await expect(empty).toContainText('最近一次是 2026-09-29')
  await empty.getByRole('button', { name: '看 2026-09-29' }).click()
  await expect(page.locator('.kc-fs-status')).toContainText('交易日2026-09-29')
  await expect(rows(page)).toHaveCount(Number(broken.prevHits))
  // 同一个量的下限与上限读成一行区间：「为什么命中」与「条件与阈值」都写「1 ≤ 断板天数 ≤ 2」，不分成两条。
  const brokenRow = rows(page).first()
  const brokenName = (await brokenRow.locator('.kc-an-symbol-name').innerText()).trim()
  await brokenRow.getByRole('button', { name: `${brokenName} 为什么命中` }).click()
  const brokenWhy = page.getByRole('region', { name: '断板反包 为什么命中' })
  await expect(brokenWhy.locator('tr[data-range] th')).toHaveText('1 ≤ 断板天数 ≤ 2')
  await expect(brokenWhy.locator('th', { hasText: '断板天数' })).toHaveCount(1)
  await page.getByRole('button', { name: /条件与阈值/ }).click()
  await expect(page.getByRole('list', { name: '要同时满足的条件' }).locator('li')).toContainText([
    '1 ≤ 断板天数 ≤ 2 天',
  ])
  expect(errors).toEqual([])
})

// 先出错、再恢复（#2996 Codex P2）：选一个本机存档里没有的交易日，整格只写原因、结果容器不在；清掉交易日（回到最近）以后数据回来，
// 新出的容器也要量得到宽度——格子缩窄，左栏收成标题位置的下拉，放宽再回来。尺寸观察器只在挂载时绑一次的话，第一次挂载时容器不在、
// 恢复后的容器没人量，窄了也一直挂着 224px 的左栏。（断开数据源不行：连接变了整个分析件重建，会重新挂载，复现不了。）
test('ashare-tools-formula-screen 出错后恢复：窄格照样收起左栏', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width: 1200,
    height: 900,
    time: EVENING,
    settings: { tool: 'cn-formula-screen', tradeDate: '2020-01-02' },
  })
  // 这一行是 FormulaScreenView 自己的出错分支（is-unavailable），不是外层的加载态。
  await expect(page.locator('.kc-an-table-reason.is-unavailable')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('.kc-fs')).toHaveCount(0)
  await page.evaluate(() => window.panelHarness.settings({ tradeDate: '' }))
  await expect(page.locator('.kc-fs-rail-item[data-formula]')).toHaveCount(18, { timeout: 60_000 })

  await page.locator('#pane').evaluate((pane) => (pane.style.width = '560px'))
  await expect(page.locator('.kc-fs-rail')).toHaveCount(0)
  await expect(page.locator('.kc-fs-head [aria-label="选股公式"]')).toBeVisible()
  await page.locator('#pane').evaluate((pane) => (pane.style.width = '1200px'))
  await expect(page.locator('.kc-fs-rail')).toBeVisible()
  expect(errors).toEqual([])
})
