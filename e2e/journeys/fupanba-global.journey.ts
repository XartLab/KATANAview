// SPDX-License-Identifier: AGPL-3.0-only
import { A_SHARE_EVENING, column, expectClean, firstColumn, openTemplate, tile } from './ashare-kit'
import { expect, journeyStep, observe, test } from './verify-kit'

// 旅程「全球与期货」（`pnpm verify drive fupanba-global`，#2200、#2164；功能地图 fupanba-global）：从模板新建「全球与期货」，
// 全球指数分地区、隔夜外盘、国内期货涨幅榜，每项写报价时刻，取不到写 —。对照表：fupanba.md 的 Z51、Z31。
test.use({ laneTime: A_SHARE_EVENING })

test('全球与期货：全球指数分地区、隔夜外盘、期货涨幅榜，逐项报价时刻', async ({ page, diagnostics }) => {
  test.setTimeout(90_000)
  await openTemplate(page, '全球与期货')

  await journeyStep(page, '三格都在', async () => {
    for (const [id, name] of [
      ['global', '全球指数'],
      ['overseas', '隔夜外盘'],
      ['futures', '期货涨幅'],
    ] as const)
      await expect(tile(page, id).locator('.kc-board-tile-title'), `有「${name}」这一格`).toHaveText(name)
  })

  await journeyStep(page, '全球指数：中国、亚洲、美洲、欧非，逐项报价时刻', async () => {
    const global = tile(page, 'global')
    await expect(global.locator('[data-row]'), '十个指数').toHaveCount(10, { timeout: 30_000 })
    expect([...new Set(await column(global, '地区'))], '四个地区').toEqual(['中国', '亚洲', '美洲', '欧非'])
    for (const time of await column(global, '报价时刻'))
      expect(time, '报价时刻是月-日 时:分，取不到写 —').toMatch(/^(\d\d-\d\d \d\d:\d\d|—)$/)
    const names = await firstColumn(global)
    const gap = names.indexOf('Sim Hang Seng China Enterprises')
    expect(gap, '有一个指数车道里取不到').toBeGreaterThanOrEqual(0)
    await expect(
      global.locator('[data-row]').nth(gap).locator('[data-col]'),
      '取不到的指数最新、涨跌幅、报价时刻都写 —，不写 0',
    ).toHaveText(['Sim Hang Seng China Enterprises', '中国', '—', '—', '—'])
    await observe('全球指数各行', await global.locator('[data-row]').allInnerTexts())
  })

  await journeyStep(page, '隔夜外盘：美股、期货、港股、亚太、波动率，逐项报价时刻', async () => {
    const overseas = tile(page, 'overseas')
    await expect(overseas.locator('[data-row]'), '十一项').toHaveCount(11)
    for (const time of await column(overseas, '报价时刻'))
      expect(time, '每一项有自己的报价时刻').toMatch(/^\d\d-\d\d \d\d:\d\d$/)
    expect(await firstColumn(overseas), '包含 VIX 与纳指期货').toEqual(
      expect.arrayContaining(['Sim VIX', 'Sim Nasdaq 100 futures']),
    )
    await expect(overseas.locator('[data-row]').filter({ hasText: 'Sim VIX' }), 'VIX 涨幅带正号').toContainText(
      '+15.80%',
    )
  })

  await journeyStep(page, '期货涨幅榜：今日、3 日、7 日，按今日涨幅排', async () => {
    const futures = tile(page, 'futures')
    await expect(futures.locator('[data-row]'), '六个品种').toHaveCount(6)
    await expect(futures.getByRole('combobox', { name: '排序' }), '默认按今日涨幅').toContainText('今日涨幅')
    const today = (await column(futures, '今日')).map((text) => parseFloat(text.replace('−', '-')))
    expect(today, '今日涨幅从高到低').toEqual([...today].sort((a, b) => b - a))
    const lithium = futures.locator('[data-row]').filter({ hasText: 'Sim lithium carbonate' }).locator('[data-col]')
    await expect(lithium.nth(3), '日线不够的品种 3 日写 —').toHaveText('—')
    await expect(lithium.nth(4), '7 日写 —').toHaveText('—')
    for (const time of await column(futures, '报价时刻'))
      expect(time, '每个品种的报价时刻').toMatch(/^\d\d-\d\d \d\d:\d\d$/)
  })

  await expectClean(page, diagnostics.pageErrors)
})
