// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import {
  DEFAULT_AUCTION_RULES,
  scoreAuction,
  type AuctionBase,
  type AuctionInput,
} from '../packages/market/src/cn-auction-score.ts'
import { querySimCnAuctionBase, querySimCnAuctionScored } from '../packages/market/src/sim/index.ts'
import { openPanel } from './support'

// 竞价评分（#2762，TSP A02「追高风险标记」、复盘吧 Z92「竞价牛」）：四档家数、点一档只看那一档、最低分滑块、点一行展开分项并联动、
// 规则徽记的悬停原文与开关、规则编辑（改权重、另存、恢复默认）、导出 CSV、09:25 之前写「竞价未结束」、没存快照的往日写原因。
// 数取服务测试车道里的模拟 A 股（packages/market/src/sim/cn-auction-base.ts），2026-09-30（周三）北京时间 20:00。
// 期望值用同一份夹具与同一份纯函数算（不手抄数）；另有不从夹具来的断言（四档都非空、最强那只是一字连板），夹具空了会红。

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')
const MORNING = Date.parse('2026-09-30T09:10:00+08:00')
const sim = { now: () => EVENING }

async function expected() {
  const auction = await querySimCnAuctionScored(sim, { date: '2026-09-30' })
  const base = await querySimCnAuctionBase(sim, { date: '2026-09-30' })
  const rows = auction.rows.map((row) => ({
    ...(row as AuctionInput),
    changePercent: typeof row.changePercent === 'number' ? row.changePercent / 100 : null,
  }))
  const bases = new Map(base.rows.map((row) => [String(row.symbol), row as unknown as AuctionBase]))
  return scoreAuction(rows, bases, DEFAULT_AUCTION_RULES, '2026-09-30')
}

async function open(page: Page, time = EVENING, settings: Record<string, unknown> = {}, width = 980) {
  await openPanel(page, {
    kind: 'analysis',
    symbol: null,
    width,
    height: 760,
    time,
    toolbar: true,
    settings: { tool: 'cn-auction-score', ...settings },
  })
}

const tierChip = (page: Page, tier: string) => page.locator(`.kc-as-tier[data-tier="${tier}"]`)
const rows = (page: Page) => page.locator('.kc-as-row:not(.is-head)')
const scores = async (page: Page) => (await rows(page).locator('.kc-as-score').allInnerTexts()).map(Number)

test('ashare-auction-score', async ({ page }) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { scored, idle } = await expected()
  await open(page)

  // 四档家数跟纯函数算的一样，四档都有票；数据不足、无竞价成交单列。
  await expect(rows(page).first()).toBeVisible({ timeout: 60_000 })
  for (const tier of ['strong', 'firm', 'watch', 'weak'] as const) {
    const count = scored.filter((row) => row.tier === tier).length
    expect(count).toBeGreaterThan(0)
    await expect(tierChip(page, tier).locator('.kc-as-tier-count')).toHaveText(String(count))
  }
  await expect(tierChip(page, 'thin')).toContainText(String(scored.filter((row) => row.tier === 'thin').length))
  await expect(page.locator('.kc-as-idle')).toHaveText(`无竞价成交 ${idle.length}`)
  // 分组：第一组是强信号，最上面是一字连板，分数两位小数、跟纯函数算的一样；档位色是蓝，不是涨跌的红绿。
  await expect(page.locator('.kc-as-group').first()).toContainText('强信号')
  await expect(rows(page).first()).toContainText('模拟一字连板')
  await expect(rows(page).first().locator('.kc-as-score')).toHaveText(scored[0].score!.toFixed(2))
  const tierColor = await rows(page)
    .first()
    .locator('.kc-as-bar > span')
    .evaluate((element) => getComputedStyle(element).backgroundColor)
  const upColor = await rows(page)
    .first()
    .locator('.kc-as-chip.is-limit')
    .evaluate((element) => getComputedStyle(element).color)
  expect(tierColor).not.toBe(upColor)
  // 页脚写口径与风险提示。
  await expect(page.locator('.kc-as-foot .kc-as-basis')).toHaveText('规则评分 · 未历史校准')
  await expect(page.locator('.kc-as-risk')).toContainText('不构成投资建议')

  // 点一档只看那一档；再点回到全部。
  await tierChip(page, 'weak').click()
  await expect(tierChip(page, 'weak')).toHaveAttribute('aria-pressed', 'true')
  await expect(rows(page)).toHaveCount(scored.filter((row) => row.tier === 'weak').length)
  await tierChip(page, 'weak').click()

  // 最低分滑块：键盘拖到 60，只剩 60 分及以上的。
  const thumb = page.getByRole('slider', { name: '最低分' })
  await thumb.focus()
  for (let step = 0; step < 6; step++) await page.keyboard.press('PageUp')
  await expect(page.locator('.kc-as-min-value')).toHaveText('60')
  await expect(rows(page)).toHaveCount(scored.filter((row) => (row.score ?? -1) >= 60).length)
  for (const score of await scores(page)) expect(score).toBeGreaterThanOrEqual(60)
  await expect(page.locator('.kc-as-group[data-tier="weak"]')).toHaveCount(0)

  // 点一行：联动品种，下面展开分项构成（四项、各自的归一与贡献，两条规则的原文与命中）。
  const top = rows(page).filter({ hasText: '模拟一字连板' })
  await top.click()
  await expect(top).toHaveAttribute('aria-expanded', 'true')
  const why = page.getByRole('region', { name: '模拟一字连板 的分项构成' })
  await expect(why.locator('tbody tr')).toHaveCount(4)
  await expect(why.locator('tbody tr').first()).toContainText('涨跌幅 10.00%')
  await expect(why.locator('.kc-as-why-rules li[data-hit]')).toHaveCount(2)
  await expect(why).toContainText('datum.changePercent >= 0.05')
  const linked = await page.evaluate(() =>
    window.panelHarness.actions.flatMap((action) => (action.type === 'symbol' ? [action.symbol] : [])),
  )
  expect(linked).toContain('605901.XSHG')

  // 规则徽记：行上的「高开」悬停写规则原文与「规则评分 · 未历史校准」；关掉「高开波动」行上的「高开」就没了。
  const highOpen = page.locator('.kc-as-row .kc-as-chip[data-flag="highOpen"]')
  const highOpenCount = scored.filter((row) => (row.score ?? -1) >= 60 && row.flags.highOpen).length
  await expect(highOpen).toHaveCount(highOpenCount)
  await highOpen.first().hover()
  // 每个徽记都带一个收着的提示层，工具条的联动按钮也有：认眼下看得见的那一个。
  const tip = page.locator('.k-tip').filter({ visible: true })
  await expect(tip).toContainText('datum.changePercent >= 0.05')
  await expect(tip).toContainText('规则评分 · 未历史校准')
  await page.getByRole('button', { name: '高开波动', exact: true }).click()
  await expect(highOpen).toHaveCount(0)
  await page.getByRole('button', { name: '高开波动', exact: true }).click()
  await expect(highOpen).toHaveCount(highOpenCount)

  // 规则编辑：高开权重改成 0，分数跟着变、按钮写「已改」；另存为一个名字；恢复默认回到原来的分。
  const before = await scores(page)
  await page.getByRole('button', { name: '规则', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '竞价评分规则' })
  await expect(dialog).toBeVisible()
  const weight = dialog.getByRole('spinbutton', { name: '高开的权重' })
  await weight.fill('0')
  await weight.press('Enter')
  await expect(dialog.locator('code').first()).toHaveText('datum.changePercent >= 0.05')
  await dialog.getByRole('textbox', { name: '规则名' }).fill('不看高开')
  await dialog.getByRole('button', { name: '另存为' }).click()
  await expect(dialog.locator('.kc-as-rule-saved li')).toContainText('不看高开')
  await expect(dialog.locator('.kc-as-rule-saved li')).toContainText('正在用')
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(page.getByRole('button', { name: '规则（已改）' })).toBeVisible()
  await expect.poll(() => scores(page)).not.toEqual(before)
  await page.getByRole('button', { name: '规则（已改）' }).click()
  await dialog.getByRole('button', { name: '恢复默认' }).click()
  await expect(dialog.locator('.kc-as-rule-saved li')).not.toContainText('正在用')
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(page.getByRole('button', { name: '规则', exact: true })).toBeVisible()
  await expect.poll(() => scores(page)).toEqual(before)

  // 导出 CSV：当前筛选下的全部行，带分项与规则命中列。
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 CSV', exact: true }).click()
  const file = await (await download).path()
  const lines = (await readFile(file, 'utf8')).trim().split(/\r\n/)
  expect(lines[0]).toContain('分数')
  expect(lines[0]).toContain('高开波动')
  expect(lines[0]).toContain('高开贡献')
  expect(lines).toHaveLength(scored.filter((row) => (row.score ?? -1) >= 60).length + 1)
  expect(errors).toEqual([])
})

test('ashare-auction-score-states', async ({ page }) => {
  // 09:25 之前、看板里的窄格（400 宽）打开：给的是上一个交易日的竞价，写「竞价未结束」与那一天；
  // 窄格里徽记开关、复制、导出收进「更多」菜单，关掉高开波动行上的「高开」就没了。
  // 存着的基准日子是旧的（挂过夜）：件按竞价那一天重取基准，不报「日子对不上」，页脚写快照的实际时刻。
  await open(page, MORNING, { baseDate: '2026-09-24' }, 400)
  await expect(page.locator('.kc-as-banner')).toHaveText(/竞价未结束.*2026-09-29/, { timeout: 60_000 })
  await expect(page.locator('.kc-as-foot')).toContainText('竞价 2026-09-29 09:25')
  await expect(page.locator('.kc-as-foot')).toContainText('基准 2026-09-28 收盘')
  await expect(page.locator('.kc-as-foot .kc-as-warn')).toHaveCount(0)
  const highOpen = page.locator('.kc-as-row .kc-as-chip[data-flag="highOpen"]')
  await expect(highOpen.first()).toBeVisible()
  await page.getByRole('button', { name: /^更多：/ }).click()
  await expect(page.getByRole('menuitem', { name: '导出 CSV' })).toBeVisible()
  await page.getByRole('menuitemcheckbox', { name: '高开波动' }).click()
  await expect(highOpen).toHaveCount(0)
  // 没存竞价快照的往日：写原因，不画 0、不留空。
  await open(page, EVENING, { tradeDate: '2026-09-24' })
  await expect(page.locator('.kc-as-empty.is-unavailable')).toContainText('竞价快照', { timeout: 60_000 })
  await expect(page.locator('.kc-as-row:not(.is-head)')).toHaveCount(0)
})

// #3466：单独一份的 A 股工具同 A 股看板红涨绿跌（没选过涨跌颜色时）；根节点与非 A 股工具仍是绿涨红跌。
test('单独打开的 A 股工具没选过涨跌颜色时红涨绿跌，非 A 股工具不变', async ({ page }) => {
  const token = (selector: string, name: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el, prop) => getComputedStyle(el).getPropertyValue(prop).trim(), name)
  await open(page)
  await expect(rows(page).first()).toBeVisible()
  const up = await token('.kc-as-row:not(.is-head)', '--pnl-up')
  expect(up).toBe(await token('html', '--pnl-down'))
  expect(up).not.toBe(await token('html', '--pnl-up'))

  await open(page, EVENING, { tool: 'movers' })
  await expect(page.locator('[data-updown="cn"]')).toHaveCount(0)
})
