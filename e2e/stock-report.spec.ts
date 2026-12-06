// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel, setTime } from './support'

// 个股分析稿与报告库（#2770，TSP K14、K15、R03）。品种详情（模拟沪主板 605990.XSHG）旁边是对话面板，Agent 用自带助手的夹具模型
// （提示词里写 reply:<全文> 就照这个回），代替会写稿的真模型交稿；数取测试车道里的模拟 A 股数据集，稿里没有一个数。
// 走完：填关注方向请 Agent 写 → 对话里交稿、放进报告库 → 品种详情里看四节、来源角标、财务缺数据那一句、固定结尾、关注方向是人写的那句
// → 行情动了标「数据已更新」→ 接受 → 同日再写先问「已有一份（几点收的）」→ 复制 Markdown → 删除再撤销 → 按关注方向重写
// → 收件箱的报告库按品种、类型筛、搜。

const BUILTIN = { connected: 'builtin', url: 'http://127.0.0.1:47331' }
/** 北京时间的那一刻（毫秒）。2026-11-12 周四盘中 10:30：快照的价随时间动。 */
const beijing = (iso: string) => Date.parse(`${iso}+08:00`)
const SYMBOL = '605990.XSHG'

const doc = {
  module: 'stock',
  tradeDate: '2026-11-12',
  symbol: SYMBOL,
  // Agent 照抄回来的关注方向跟人写的不一样：平台记着的（人写的）优先。
  focus: 'Agent 改写过的方向',
  cites: {
    q: { dataset: 'cn.snapshot', params: {}, key: SYMBOL },
    a: { dataset: 'cn.announcements', params: {}, key: 'sim-ann-1' },
  },
  sections: [
    {
      title: 'Technical',
      part: 'technical',
      sentences: [
        {
          text: '现价 {last}，涨跌 {chg}。',
          slots: {
            last: { cite: 'q', column: 'last' },
            chg: { cite: 'q', column: 'changePercent', format: 'percent' },
          },
        },
        // 句式里写了数：不显示，列进「没显示」。
        { text: '前高在 25 元附近。', cites: ['q'] },
      ],
    },
    {
      title: 'Fundamental',
      part: 'fundamental',
      sentences: [{ text: '总市值 {cap}。', slots: { cap: { cite: 'q', column: 'marketCap', format: 'compact' } } }],
    },
    {
      title: 'News',
      part: 'news',
      sentences: [
        { text: '最近一则公告：{title}。', slots: { title: { cite: 'a', column: 'title', format: 'text' } } },
      ],
    },
  ],
}
const fence = (value: unknown) => `\`\`\`katana-brief\\n${JSON.stringify(value)}\\n\`\`\``

const asked = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { panelHarness: { askedAgent: (string | null)[] } }).panelHarness.askedAgent,
  )

test('个股分析稿：写稿、四节带来源、数据已更新、同日先问、复制、删除撤销、重写，收件箱的报告库筛和搜', async ({
  page,
  context,
}) => {
  test.setTimeout(180_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.addInitScript((agent) => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      harnessAgent: agent,
      katanaDesktop: { service: discover, onServiceChanged: () => () => {} },
    })
  }, BUILTIN)
  await page.setViewportSize({ width: 1500, height: 1000 })
  const start = beijing('2026-11-12T10:30:00')
  await openPanel(page, {
    kind: 'symbolDetails',
    symbol: SYMBOL,
    width: 720,
    height: 940,
    time: start,
    peer: { kind: 'aliceSession', symbol: null },
    persistBriefs: true,
    displayZone: 'Asia/Shanghai',
  })
  const analysis = page.getByTestId('sd-analysis')
  await expect(analysis.getByText('这只票还没有分析稿')).toBeVisible({ timeout: 20_000 })

  // 1. 填关注方向，请 Agent 写：请求（交给宿主放进对话输入框）里有机器行、关注方向、四节能引的数据集；格子写「等 Agent」。
  await analysis.getByRole('textbox', { name: '特别关注的方向' }).fill('能不能站上前高')
  await analysis.getByRole('button', { name: '让 Agent 写' }).click()
  const request = (await asked(page)).at(-1) ?? ''
  expect(request).toContain(`katana-brief module=stock tradeDate=2026-11-12 symbol=${SYMBOL}`)
  expect(request).toContain('特别关注的方向：能不能站上前高')
  expect(request).toContain('财务（financial）：现在没有可引的数据集')
  expect(request).toContain('不写买入、卖出、持有、加减仓这类指令')
  await expect(analysis.getByText(/请求放进了对话输入框/)).toBeVisible()

  // 2. Agent 交稿（夹具照写），对话里点「放进报告库」。
  const box = page.getByRole('textbox', { name: '给 Agent 的话' })
  await box.fill(`reply:${fence(doc)}`)
  await box.press('Enter')
  await page.getByRole('button', { name: '放进报告库' }).click({ timeout: 30_000 })
  await expect(page.getByText(/已放进「个股分析 · 605990\.XSHG」/)).toBeVisible()

  // 3. 品种详情：历史一份，展开看四节。数由平台填、句末有角标；财务一节平台写缺什么；写了数的那句没显示；固定结尾两行；关注方向是人写的。
  await expect(analysis.getByText(/请求放进了对话输入框/)).toHaveCount(0)
  await expect(analysis.getByText('历史稿 · 1 份')).toBeVisible()
  await analysis.locator('.kc-rp-row').first().click()
  const report = analysis.locator('article.kc-rp')
  await expect(report.getByTestId('report-focus')).toHaveText('能不能站上前高')
  const technical = report.getByRole('region', { name: '技术面' })
  await expect(technical.locator('[data-sentence]')).toHaveCount(1)
  await expect(technical.locator('[data-sentence]')).toHaveText(/^现价 [\d.]+，涨跌 [+-]?[\d.]+%。/)
  await expect(technical.locator('.k-cite')).toBeVisible()
  await expect(report.getByRole('region', { name: '财务' })).toContainText(
    '这节没有数据：缺 cn.financials，现在没有连接提供',
  )
  await expect(report.getByRole('region', { name: /消息面/ })).toContainText('【模拟】关于股东减持计划的公告')
  await report.getByText('1 句没显示').click()
  await expect(report).toContainText('「前高在 25 元附近。」：句式里写了数字')
  await expect(report.locator('footer')).toContainText('AI 生成，仅供参考，不构成投资建议')
  await expect(report.locator('footer')).toContainText('数据口径')
  // 角标点开：数据集、引的是哪一行。
  await technical.locator('.k-cite').click()
  await expect(page.locator('.k-cite-pop')).toContainText(`引的是 ${SYMBOL} 这一行`)
  await page.keyboard.press('Escape')

  // 4. 数据已更新：刚收的稿数据没变；行情走了半小时，再核对，快照那一行的价变了，那句标「数已更新」。
  const drift = report.getByRole('status', { name: '数据核对' })
  await expect(drift).toHaveAttribute('data-drift', 'same')
  await setTime(page, start + 30 * 60_000)
  await report.getByRole('button', { name: '再核对' }).click()
  await expect(drift).toHaveAttribute('data-drift', 'changed')
  await expect(drift).toContainText('数据已更新')
  await expect(technical.getByText('数已更新')).toBeVisible()

  // 5. 接受。
  await report.getByRole('button', { name: '接受', exact: true }).click()
  await expect(report.getByRole('status', { name: '稿的状态' })).toContainText('已生效 · 第 1 版')

  // 6. 同一天再写：先问，写出那份几点收的；「看那份」不发请求。
  const before = (await asked(page)).length
  await analysis.getByRole('button', { name: '让 Agent 写' }).click()
  const prompt = analysis.getByRole('alertdialog', { name: '今天已有一份' })
  await expect(prompt).toContainText(/2026-11-12 已有一份（11-12 10:30 收稿，已接受）/)
  await prompt.getByRole('button', { name: '看那份' }).click()
  await expect(prompt).toHaveCount(0)
  expect((await asked(page)).length).toBe(before)

  // 7. 复制 Markdown：带关注方向、四节（财务写缺什么）、脚注、固定结尾。
  await report.getByRole('button', { name: '复制 Markdown' }).click()
  await expect(report.getByText('已复制')).toBeVisible()
  const markdown = await page.evaluate(() => navigator.clipboard.readText())
  expect(markdown).toContain('关注方向：能不能站上前高')
  expect(markdown).toContain('## 财务\n\n这节没有数据：缺 cn.financials，现在没有连接提供')
  expect(markdown).toMatch(/\[\^1\]: cn\.snapshot \{\} · 引的是 605990\.XSHG 这一行/)
  expect(markdown.trimEnd()).toMatch(/公告与快讯是第三方原文。$/)

  // 8. 删除，再撤销。
  await report.getByRole('button', { name: '删除' }).click()
  await expect(analysis.getByText('这只票还没有分析稿')).toBeVisible()
  await analysis.getByRole('button', { name: '撤销' }).click()
  await expect(analysis.getByText('历史稿 · 1 份')).toBeVisible()

  // 9. 撤销回来的那份照旧展开着；按这份的关注方向重写：请求里带那份的关注方向。
  await expect(analysis.locator('.kc-rp-row').first()).toHaveAttribute('aria-expanded', 'true')
  await analysis.getByRole('button', { name: '按这份的关注方向重写' }).click()
  expect((await asked(page)).at(-1)).toContain('特别关注的方向：能不能站上前高')

  // 10. 收件箱的报告库（稿存在 IndexedDB，换一个面板读得到）：按品种、类型筛，搜关注方向与句子。
  await openPanel(page, {
    kind: 'inbox',
    symbol: null,
    width: 900,
    height: 700,
    time: start + 30 * 60_000,
    persistBriefs: true,
    displayZone: 'Asia/Shanghai',
  })
  await page.getByRole('button', { name: '报告库', exact: true }).click()
  const library = page.getByRole('list', { name: '报告库' })
  await expect(library.getByRole('listitem')).toHaveCount(1)
  await expect(library).toContainText('模拟沪主板（605990.XSHG）')
  const filters = page.getByRole('search', { name: '筛选报告' })
  await filters.getByRole('textbox', { name: '品种' }).fill('6059')
  await filters.getByRole('searchbox', { name: '搜报告' }).fill('前高')
  await expect(library.getByRole('listitem')).toHaveCount(1)
  await expect(filters.getByRole('status')).toHaveText('1 / 1 份')
  await filters.getByRole('searchbox', { name: '搜报告' }).fill('减持')
  await expect(library.getByRole('listitem')).toHaveCount(1)
  await filters.getByRole('button', { name: '复盘总结', exact: true }).click()
  await expect(page.getByText('没有符合条件的稿')).toBeVisible()
  // 筛不出来时只有空态里一个「清除筛选」。
  await expect(page.getByRole('button', { name: '清除筛选' })).toHaveCount(1)
  await page.getByRole('button', { name: '清除筛选' }).first().click()
  await expect(library.getByRole('listitem')).toHaveCount(1)
  expect(errors).toEqual([])
})
