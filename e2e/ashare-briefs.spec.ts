// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { expect, openAndConnect, setTime, test } from './journeys/app'

// A 股看板的早报、复盘总结、明日验证（规格 #1802）：走完整界面，模拟行情 + 开发版的模拟 Agent。
// 一条流程走完：没连 Agent 是空态 → 连上 → 让它写复盘 → 草稿逐句带来源、没来源的不显示 → 改、删、手写数字被拦 → 接受 →
// 明日验证逐条接受 → 第二天开盘后补接受一条（事后）→ 第二天收盘定稿后自动判：2 对 2 错、事后的不计。中途刷新两次，稿与条件都还在（IndexedDB）。
// 数来自模拟 A 股池（金样例见 #1802：11-12 涨停 2、跌停 1、炸板 1、封板率 66.7%、最高 1 板；11-13 最高 2 板、涨停 2、炸板 1）。
// 断言用户看到的：格子里的字、状态灯的颜色、对话里的小卡；模拟 Agent 交的稿里没有一个数，数都是看板按引用填的。

/** 北京时间的那一刻（毫秒）。 */
const beijing = (iso: string) => Date.parse(`${iso}+08:00`)

async function openBoard(page: Page, group: string, name: string) {
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page
    .getByRole('menu', { name: '从模板新建' })
    .getByRole('menuitem', { name: new RegExp(`^${group}`) })
    .click()
  await page.getByRole('menu', { name: group }).getByRole('menuitem', { name, exact: true }).click()
  await expect(page.locator('.kc-board')).toBeVisible()
}

const tile = (page: Page, name: string) => page.locator(`.kc-board .kc-board-tile[aria-label="${name}"]`)

/** 回到看板那一页（「让 Agent 写」打开的对话面板叠在同一格里，是那一格里不是「会话」的那个页签）。 */
async function showBoard(page: Page) {
  if (await page.locator('.kc-board').isVisible()) return
  await page
    .getByRole('tablist')
    .filter({ has: page.getByRole('tab', { name: /^会话/ }) })
    .getByRole('tab')
    .filter({ hasNotText: /^会话/ })
    .first()
    .click()
  await expect(page.locator('.kc-board')).toBeVisible()
}

async function connectSimAgent(page: Page, from: Locator) {
  await from.getByRole('button', { name: '连接 Agent' }).click()
  const dialog = page.getByRole('dialog', { name: '连接' })
  await dialog.getByRole('button', { name: '连接 模拟 Agent' }).click()
  await expect(dialog.getByRole('button', { name: '断开 模拟 Agent' })).toBeVisible()
  await dialog.getByRole('button', { name: '关闭连接' }).click()
  await expect(dialog).toHaveCount(0)
}

const background = (locator: Locator) => locator.evaluate((node) => getComputedStyle(node).backgroundColor)

test('ashare-briefs: 复盘总结与明日验证——Agent 写稿、逐句带来源、人接受才生效，第二天收盘后自动判', async ({
  page,
  lane,
}) => {
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await setTime(page, lane, beijing('2026-11-12T15:20:00'))
  await openAndConnect(page)
  await openBoard(page, 'A 股 · 盘后复盘', '盘后复盘')

  // 没连 Agent：没有稿，只有空态与「连接 Agent」，不放任何样本文字。
  const recap = tile(page, '复盘总结')
  await expect(recap.getByText('2026-11-12 还没有稿')).toBeVisible()
  await expect(recap.locator('[data-sentence]')).toHaveCount(0)
  await connectSimAgent(page, recap)

  // 让 Agent 写：对话里发出请求，模拟 Agent 交两个稿（复盘 + 明日验证），对话里各画一张结果小卡。
  await recap.getByRole('button', { name: '让 Agent 写' }).click()
  await expect(page.getByText('已放进「复盘总结」· 2026-11-12（草稿）')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('已放进「明日验证」· 2026-11-12（草稿）')).toBeVisible()
  await expect(page.getByText(/^显示 3 句，1 句没显示。/)).toBeVisible()
  await expect(page.getByText(/^显示 5 句，0 句没显示。/)).toBeVisible()
  await showBoard(page)

  // 草稿：顶上琥珀灯「草稿 · 模拟 Agent · 未生效」；句子里的数是看板按引用填的；每句一枚来源角标；没引用的那句不显示，列在「没显示」里。
  await expect(recap.getByText('草稿 · 模拟 Agent · 未生效')).toBeVisible()
  const sentences = recap.locator('[data-sentence]')
  await expect(sentences.first()).toHaveText(/^涨停 2 家、跌停 1 家、炸板 1 家，封板率 66\.7%，最高 1 板。/)
  await expect(sentences.nth(1)).toHaveText(/^昨日涨停今天平均 \+10\.25%，翻红率 100%；首板晋级率 0\.0%。/)
  await expect(sentences.nth(2)).toHaveText(/^模拟沪主板 封在第 1 板。/)
  await expect(sentences).toHaveCount(3)
  await expect(sentences.first().locator('.k-cite')).toBeVisible()
  await expect(recap.getByText('这份稿是模拟 Agent 按脚本写的', { exact: false })).toBeHidden()
  await recap.getByText('1 句没显示').click()
  await expect(recap.getByText(/这份稿是模拟 Agent 按脚本写的.*没有引用/)).toBeVisible()
  // 数用读数字体；+10.25% 按涨跌上色（不是正文色）。
  const up = sentences.nth(1).locator('.kc-an-headline-value').first()
  await expect(up).toHaveText('+10.25%')
  await expect(up).toHaveClass(/is-up/)
  // 角标点开：数据集、数据时点（11-12 收盘 15:00）、引的是哪一行。
  await sentences.first().locator('.k-cite').click()
  const pop = page.locator('.k-cite-pop')
  await expect(pop).toContainText('市场情绪')
  await expect(pop).toContainText('引的是 2026-11-12 这一行')
  await page.keyboard.press('Escape')

  // 改：手写数字被拦（当场说原因、不存）；删一句；接受成为第 1 版。
  await recap.getByRole('button', { name: '改', exact: true }).click()
  const first = recap.getByRole('textbox', { name: '改这一句' }).first()
  await first.fill('涨停 2 家，情绪偏暖。')
  await first.press('Enter')
  await expect(recap.getByRole('alert')).toContainText('句式里写了数字')
  await first.fill('涨停 {up} 家、跌停 {down} 家，封板率 {seal}，情绪偏暖。')
  await first.press('Enter')
  await expect(recap.getByRole('alert')).toHaveCount(0)
  await recap.getByRole('button', { name: '删掉这一句' }).nth(2).click()
  await recap.getByRole('button', { name: '改完了' }).click()
  await expect(sentences).toHaveCount(2)
  await expect(sentences.first()).toHaveText(/^涨停 2 家、跌停 1 家，封板率 66\.7%，情绪偏暖。（改过）/)
  await recap.getByRole('button', { name: '接受', exact: true }).click()
  await expect(recap.getByText(/^已接受 · .* · 第 1 版 · 模拟 Agent$/)).toBeVisible()
  await expect(background(recap.getByRole('img', { name: '已接受' }))).resolves.not.toBe('rgba(0, 0, 0, 0)')

  // 明日验证：五条草稿，接受前四条；第五条留着。
  const next = tile(page, '明日验证')
  const rows = next.locator('[data-check]')
  await expect(rows).toHaveCount(5)
  await expect(rows.first()).toContainText('最高连板高于今天的 1 板')
  await expect(rows.nth(1)).toContainText('涨停家数多于今天的 2 家')
  for (const index of [0, 1, 2, 3]) await rows.nth(index).getByRole('checkbox').click()
  await next.getByRole('button', { name: '接受所选' }).click()
  await expect(next.getByRole('img', { name: '待核' })).toHaveCount(4)

  // 第二天 09:40（开盘集合竞价之后）刷新：稿和条件都还在；补接受第五条，它是事后的。
  await setTime(page, lane, beijing('2026-11-13T09:40:00'))
  await page.reload()
  await showBoard(page)
  await expect(recap.getByText(/^已接受 · .* · 第 1 版/)).toBeVisible({ timeout: 30_000 })
  await expect(rows).toHaveCount(5)
  await next.getByRole('button', { name: '全部接受' }).click()
  await expect(next.getByRole('img', { name: '待核' })).toHaveCount(5)

  // 第二天收盘定稿（15:05）以后刷新：看板默认看 11-13，「今天的验证」自动判出来：2 对 2 错，事后的那条照判、标「事后 · 不计」。
  await setTime(page, lane, beijing('2026-11-13T15:06:00'))
  await page.reload()
  await showBoard(page)
  await expect(next.locator('[data-verdict="pending"]')).toHaveCount(0, { timeout: 30_000 })
  await expect(rows.nth(0)).toHaveAttribute('data-verdict', 'hit')
  await expect(rows.nth(0)).toContainText('实际 2')
  await expect(rows.nth(1)).toHaveAttribute('data-verdict', 'miss')
  await expect(rows.nth(1)).toContainText('实际 2')
  await expect(rows.nth(2)).toHaveAttribute('data-verdict', 'hit')
  await expect(rows.nth(2)).toContainText('实际 在')
  await expect(rows.nth(3)).toHaveAttribute('data-verdict', 'miss')
  await expect(rows.nth(4)).toHaveAttribute('data-verdict', 'hit')
  await expect(rows.nth(4)).toContainText('事后 · 不计')
  await expect(next.getByRole('status', { name: '战绩' })).toHaveText('命中2 / 4')
  // 对、错的状态灯颜色不同（成功色 / 危险色），文字也写着。
  const hit = await background(rows.nth(0).getByRole('img', { name: '对' }))
  const miss = await background(rows.nth(1).getByRole('img', { name: '错' }))
  expect(hit).not.toBe(miss)
  expect(errors).toEqual([])
})

test('ashare-briefs: 早报——盘前用前一交易日的数写，接受才生效', async ({ page, lane }) => {
  test.setTimeout(180_000)
  await setTime(page, lane, beijing('2026-11-13T08:30:00'))
  await openAndConnect(page)
  await openBoard(page, 'A 股 · 盘前准备', '盘前准备')
  const morning = tile(page, '早报')
  // 盘前默认看即将开盘的那天（11-13）。
  await expect(morning.getByText('2026-11-13 还没有稿')).toBeVisible()
  await connectSimAgent(page, morning)
  await morning.getByRole('button', { name: '让 Agent 写' }).click()
  await expect(page.getByText('已放进「早报」· 2026-11-13（草稿）')).toBeVisible({ timeout: 30_000 })
  await showBoard(page)
  const sentences = morning.locator('[data-sentence]')
  await expect(sentences.first()).toHaveText(/^昨天涨停 2 家、最高 1 板，封板率 66\.7%。/)
  await expect(sentences.nth(1)).toHaveText(/^开盘看 模拟沪主板 能不能晋级。/)
  await morning.getByRole('button', { name: '退回' }).click()
  await morning.getByRole('textbox', { name: '退回的理由' }).fill('开盘观察写得太少')
  await morning.getByRole('button', { name: '退回', exact: true }).last().click()
  // 退回以后没有稿了：回到空态，不留草稿。
  await expect(morning.getByText('2026-11-13 还没有稿')).toBeVisible()
  await expect(sentences).toHaveCount(0)
})
