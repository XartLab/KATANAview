// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator } from '@playwright/test'
import { FIXED_TIME, openPanel, seedDataHealth } from './support'

// 「数据 › 体检」的覆盖与停更（#2859）：车道的仓库里写五只模拟 A 股的日 K，停在不同的日子——605990 到 09-30（全市场最新），
// 004998 停在 09-24（落后 3 个交易日，09-25 中秋休市不算）、689990 简称盖成「*ST模拟退」停在 09-23（退市整理，不算）、
// 309790 最后一根是 09-29 的停牌行（停牌中，不算）、920999 北交所新股（上市日 04-20）到 09-30；车道的每日存档记三张表存了哪几天。
// 全市场看：停更 1 条、不算停更 2 条，存档停更 1/3；选 004998：滞后 3 个交易日（模拟行情已定版到 09-30），财务缺 2024 三季报，
// 2026 三季报 10-31 才截止、灰着写「未到截止日」；选 920999：夹具让来源回空，滞后与财务都写「来源没有」，不当 0。时刻 2026-10-08 03:00 UTC（北京 11:00，盘中），参照日是 09-30。

const day = (d: number, month = 8) => Date.UTC(2026, month, d)
const tradingDays = (from: string, to: string, skip: readonly string[] = []) => {
  const out: string[] = []
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += 86_400_000) {
    const date = new Date(at).toISOString().slice(0, 10)
    const weekday = new Date(at).getUTCDay()
    if (weekday !== 0 && weekday !== 6 && date !== '2026-09-25' && !skip.includes(date)) out.push(date)
  }
  return out
}

test('停更、不算停更、存档覆盖；选一只看滞后与财务缺期', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      katanaDesktop: { service: discover, onServiceChanged: () => () => {}, setAppearance: () => {} },
    })
  })
  await openPanel(page, {
    kind: 'dataStatus',
    symbol: null,
    settings: { page: 'health' },
    toolbar: true,
    width: 1100,
    height: 900,
    time: FIXED_TIME,
  })
  await expect(page.getByText('仓库里还没有 A 股的日 K 或分钟 K')).toBeVisible()

  // 先只有每日存档、仓库里还没有 K 线（#3027 评审）：日 K 体检写空态，覆盖与停更照样列出存档表
  await seedDataHealth(page, {
    instrument: '605990.XSHG',
    from: day(14),
    to: day(14),
    archive: {
      'cn.limitUp': tradingDays('2026-09-14', '2026-09-30', ['2026-09-22']),
      'cn.dragonTiger': tradingDays('2026-09-14', '2026-09-24'),
      'cn.broken': tradingDays('2026-09-01', '2026-09-30', ['2026-09-03']),
    },
  })
  await page.getByRole('button', { name: '重新体检' }).click()
  const section = page.getByRole('region', { name: '覆盖与停更', exact: true })
  await expect(section.getByRole('region', { name: '增强表（每日存档）' }).locator('[data-issue]')).toHaveCount(3)
  await expect(page.getByText('仓库里还没有 A 股的日 K 或分钟 K')).toBeVisible()

  await seedDataHealth(page, { instrument: '605990.XSHG', from: day(14), to: day(1, 9) })
  await seedDataHealth(page, { instrument: '004998.XSHE', from: day(14), to: day(25) })
  await seedDataHealth(page, { instrument: '689990.XSHG', from: day(14), to: day(24), name: '*ST模拟退' })
  await seedDataHealth(page, {
    instrument: '309790.XSHE',
    from: day(14),
    to: day(30),
    daily: { '2026-09-29': 'halted' },
  })
  await seedDataHealth(page, {
    instrument: '920999.BJSE',
    from: day(14),
    to: day(1, 9),
    listedOn: '2026-04-20',
    // 体检问来源时日 K 与财务都回空：写「来源这一段回了空」「回了空表」，不当 0、不当跟上了
    sourceDaily: 'empty',
    sourceFinancials: 'empty',
  })
  await page.getByRole('button', { name: '重新体检' }).click()

  const stats = section.getByRole('list', { name: '覆盖与停更画像' })
  await expect(stats.locator('[data-stat="market"] .k-stat-value')).toHaveText('2026-09-30')
  await expect(stats.locator('[data-stat="stale"] .k-stat-value')).toHaveText('1')
  await expect(stats.locator('[data-stat="excluded"] .k-stat-value')).toHaveText('2')
  await expect(stats.locator('[data-stat="tables"] .k-stat-value')).toHaveText('1 / 3')
  // 没选品种：滞后与财务不查，写明为什么，不写 0
  await expect(stats.locator('[data-stat="lag"] .k-stat-value')).toHaveText('—')
  await expect(stats.locator('[data-stat="lag"]')).toContainText('选一个品种才查')

  const stale = section.getByRole('region', { name: '停更', exact: true })
  await expect(stale.locator('[data-issue]')).toHaveCount(1)
  const row = stale.locator('[data-issue="stale|004998.XSHE"]')
  await expect(row).toContainText('停在 2026-09-24，落后 3 个交易日')
  // 点开：仓库里最后一根与判据原文
  await row.getByRole('button', { expanded: false }).click()
  await expect(row.getByRole('group', { name: '仓库里最后一根日 K' })).toContainText('2026-09-24')
  await expect(row).toContainText('按 A 股休市日历数，落后 1 个就算')

  const excluded = section.getByRole('region', { name: '不算停更' })
  await expect(excluded.locator('[data-issue]')).toHaveCount(2)
  await expect(excluded.locator('[data-issue="stale|689990.XSHG"]')).toContainText('退市整理期')
  await expect(excluded.locator('[data-issue="stale|309790.XSHE"]')).toContainText('最后一根是停牌行')

  const tables = section.getByRole('region', { name: '增强表（每日存档）' })
  await expect(tables.locator('[data-issue="table|cn.dragonTiger"]')).toContainText('停在 2026-09-24，落后 3 个交易日')
  await expect(tables.locator('[data-issue="table|cn.dragonTiger"]')).not.toContainText('缺')
  // 09-03 在上游保留期（09-09 起）以前：补不回来，另写
  await expect(tables.locator('[data-issue="table|cn.broken"]')).toContainText('缺 1 天（1 天上游已不留）')
  // 跟上了、只缺几天（涨停池缺 09-22）：用这一节的提醒色（warn），不用别的蓝（#3027 评审）
  const limitUp = tables.locator('[data-issue="table|cn.limitUp"]')
  await expect(limitUp).toContainText('跟上了 · 缺 1 天')
  expect(await toneOf(limitUp.locator('.kc-health-summary'))).toBe('--k-status-warn-foreground')

  // 选 004998：滞后与财务缺期
  await page.getByRole('combobox', { name: '体检哪个品种' }).click()
  await page.getByRole('option', { name: '004998.XSHE' }).click()
  await expect(stats.locator('[data-stat="lag"] .k-stat-value')).toHaveText('3')
  const lag = section.getByRole('region', { name: '滞后（本机比来源）' })
  await expect(lag).toContainText('本机停在 2026-09-24，来源到 2026-09-30，落后 3 个交易日')
  const financials = section.getByRole('region', { name: '财务缺期' })
  await expect(stats.locator('[data-stat="financials"] .k-stat-value')).toHaveText('1')
  await expect(financials.locator('[data-issue$="|2024-09-30"]')).toContainText('截止 2024-10-31 已过，来源没有这一期')
  await expect(financials.locator('[data-issue$="|2026-09-30"]')).toContainText('未到截止日')
  // 齐的那些期收起来，点了才列
  await expect(financials.locator('[data-issue$="|2026-06-30"]')).toHaveCount(0)
  await financials.getByRole('button', { name: /^显示齐的 \d+ 期$/ }).click()
  await expect(financials.locator('[data-issue$="|2026-06-30"]')).toContainText('公告')

  // 选 920999：来源回空
  await page.getByRole('combobox', { name: '体检哪个品种' }).click()
  await page.getByRole('option', { name: '920999.BJSE' }).click()
  await expect(stats.locator('[data-stat="lag"] .k-stat-value')).toHaveText('来源没有')
  await expect(lag).toContainText('来源这一段回了空：2026-09-30 起没有已定版的日 K，不当成跟上了')
  await expect(stats.locator('[data-stat="financials"] .k-stat-value')).toHaveText('来源没有')
  await expect(financials).toContainText('来源 sim 回了空表：没有这只票的报表，不当成 0 期缺')

  // 面板 420px 宽（#3027 评审）：画像格的小字整句看得见，不被省略号截成「本机比…」；读屏名带上数与整句
  await openPanel(page, {
    kind: 'dataStatus',
    symbol: null,
    settings: { page: 'health' },
    toolbar: true,
    width: 420,
    height: 900,
    time: FIXED_TIME,
  })
  await page.getByRole('combobox', { name: '体检哪个品种' }).click()
  await page.getByRole('option', { name: '004998.XSHE' }).click()
  await expect(stats.locator('[data-stat="lag"] .k-stat-value')).toHaveText('3')
  await expect(stats.locator('[data-stat="lag"] .k-stat-hint')).toHaveText('个交易日，落后来源')
  await expect(stats.getByRole('button', { name: '滞后：本机落后来源 3 个交易日，跳到这一组' })).toBeVisible()
  const clipped = await stats
    .locator('.k-stat-label, .k-stat-hint, .k-stat-value')
    .evaluateAll((nodes) =>
      nodes.filter((node) => node.scrollWidth > node.clientWidth).map((node) => node.textContent ?? ''),
    )
  expect(clipped).toEqual([])
  expect(errors).toEqual([])
})

/** 元素的字色是哪一个状态色 token（几个都不是回 null）：在元素旁边放探针，读同一个 token 算出来的颜色比。 */
const toneOf = (locator: Locator) =>
  locator.evaluate((node) => {
    const color = getComputedStyle(node).color
    const tokens = [
      '--k-status-danger-foreground',
      '--k-status-warn-foreground',
      '--k-status-info-foreground',
      '--k-content-tertiary-foreground',
    ]
    return (
      tokens.find((token) => {
        const probe = document.createElement('span')
        probe.style.color = `var(${token})`
        node.parentElement!.append(probe)
        const same = getComputedStyle(probe).color === color
        probe.remove()
        return same
      }) ?? null
    )
  })
