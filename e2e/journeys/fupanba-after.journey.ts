// SPDX-License-Identifier: AGPL-3.0-only
import { A_SHARE_EVENING, column, expectClean, firstColumn, openTab, openTemplate, tabNames, tile } from './ashare-kit'
import { expect, journeyStep, test } from './verify-kit'

// 旅程「盘后复盘」（`pnpm verify drive fupanba-after`，#2200、#2164；功能地图 fupanba-after）：从模板新建「盘后复盘」，
// 收盘速览、情绪与盈亏效应、题材与梯队与龙虎榜、期指持仓有数。对照表：fupanba.md 的 Z41、Z42、Z43（盘后复盘这一半，涨停复盘那一半在 fupanba-limit-up-review）、Z45。
// 复盘总结、明日验证是 Agent 写稿的格子，车道没接 Agent：只断言写了怎么办，对应的行本来是「部分」，不挂。
test.use({ laneTime: A_SHARE_EVENING })

test('盘后复盘：收盘速览、情绪与盈亏、题材梯队龙虎榜、期指持仓有数', async ({ page, diagnostics }) => {
  test.setTimeout(90_000)
  await openTemplate(page, '盘后复盘')

  await journeyStep(page, '九格都在', async () => {
    for (const id of ['strip', 'recap', 'breadth', 'themes', 'ladder', 'pool', 'loss', 'lhb', 'next'])
      await expect(tile(page, id), `盘后复盘里有格子「${id}」`).toBeVisible()
    expect(await tabNames(tile(page, 'next')), '最后一格叠着明日验证、期指持仓、公告与增减持').toEqual([
      '明日验证',
      '期指持仓',
      '公告与增减持',
    ])
    expect(await tabNames(tile(page, 'lhb')), '龙虎榜这一格叠着榜与席位').toEqual(['龙虎榜', '龙虎榜席位'])
    await expect(tile(page, 'recap'), '复盘总结没有稿时写怎么办').toContainText('还没有稿')
  })

  await journeyStep(page, '收盘速览：指数、成交、涨停炸板跌停、封板率', async () => {
    const strip = tile(page, 'strip')
    await expect(strip.getByText('上证指数'), '有上证指数').toBeVisible({ timeout: 30_000 })
    await expect(strip.locator('.kc-an-headline').first(), '上证指数点位与涨幅').toHaveText(/3,634\.20\s*\+0\.95%/)
    // 条上每个读数是「小字名字 + 大字数」一组。
    const reading = (name: string) =>
      strip.locator('.kc-an-stack.is-column').filter({ has: page.getByText(name, { exact: true }) })
    await expect(reading('涨停 · 炸板 · 跌停'), '涨停、炸板、跌停三个数').toContainText('2 / 1 / 1')
    await expect(reading('封板率'), '封板率').toContainText('66.67%')
    await expect(reading('两市成交额'), '两市成交额').toContainText('1100.0B')
    await expect(reading('最高连板'), '最高连板').toContainText('3')
  })

  await journeyStep(page, '情绪与盈亏效应：情绪分、涨跌结构、昨日涨停今日', async () => {
    const breadth = tile(page, 'breadth')
    const gauges = breadth.locator('.kc-an-gauge')
    const total = gauges.filter({ hasText: '情绪分' })
    await expect(total.locator('.kc-an-gauge-value'), '情绪总分').toHaveText('57')
    await expect(total.locator('.kc-an-badge'), '情绪档位').toHaveText('偏强')
    for (const [name, value] of [
      ['指数', '49'],
      ['赚钱', '62'],
      ['资金', '23'],
      ['投机', '31'],
      ['抗跌', '88'],
      ['主线', '91'],
    ])
      await expect(
        gauges.filter({ has: page.getByText(name, { exact: true }) }).locator('.kc-an-gauge-value'),
        `${name}维度`,
      ).toHaveText(value)
    await expect(breadth.locator('.kc-an-bucket-count'), '涨跌分布十一档').toHaveCount(11)
    const pool = tile(page, 'pool')
    await pool.getByRole('combobox', { name: '池子' }).click()
    await page.getByRole('option', { name: '昨日涨停', exact: true }).click()
    await expect
      .poll(() => firstColumn(pool), { message: '换成昨日涨停池，表里换成三只' })
      .toEqual(['模拟沪主板', '模拟科创板', '模拟北交所'])
    expect(await column(pool, '涨跌幅'), '昨日涨停今日的表现').toEqual(['+10.00%', '+12.50%', '+8.00%'])
  })

  await journeyStep(page, '题材、梯队、亏钱效应、龙虎榜', async () => {
    await expect(tile(page, 'themes').locator('[data-row]').first(), '题材热点').toContainText('模拟题材 A')
    await expect(tile(page, 'ladder').getByText('3 板'), '梯队最高 3 板').toBeVisible()
    expect(await firstColumn(tile(page, 'loss')), '跌停池').toEqual(['ST模拟主板'])
    const lhb = tile(page, 'lhb')
    await expect(lhb.locator('[data-row]'), '龙虎榜三行').toHaveCount(3)
    expect(await column(lhb, '净买入'), '净买入带正负号').toEqual(['80.0M', '80.0M', '−150.0M'])
    await openTab(lhb, '龙虎榜席位')
    await expect(lhb, '席位在没选票时写怎么选').toContainText('选择一个品种看「龙虎榜席位」')
    await openTab(lhb, '龙虎榜')
    await lhb.locator('[data-row]').first().click()
    await openTab(lhb, '龙虎榜席位')
    await expect(lhb.locator('.kc-an-badge').first(), '点了榜上一只，席位页签出买入榜').toBeVisible()
  })

  await journeyStep(page, '期指持仓：每合约多空前 20 与逐名次明细', async () => {
    const next = tile(page, 'next')
    await openTab(next, '期指持仓')
    const [summary, detail] = [next.locator('.kc-an-grid').nth(0), next.locator('.kc-an-grid').nth(1)]
    await expect(summary.locator('[data-row]'), '汇总两个合约').toHaveCount(2)
    await expect(detail.locator('[data-row]'), '逐名次明细十行（两个合约各前五名）').toHaveCount(10)
    expect(await firstColumn(summary), '汇总是 IF2611、IF2612').toEqual(['IF2611', 'IF2612'])
    expect(await column(summary, '多头增减'), '多头增减带正负号').toEqual(['+450', '+450'])
    expect(await column(summary, '空头增减'), '空头增减带正负号').toEqual(['−360', '−360'])
    expect((await column(detail, '多头会员')).slice(0, 2), '逐名次明细写会员名').toEqual([
      'Sim Securities A',
      'Sim Securities B',
    ])
    expect((await column(detail, '名次')).slice(0, 5), '名次从 1 排到 5').toEqual(['1', '2', '3', '4', '5'])
    await openTab(next, '公告与增减持')
    await expect(next.locator('[data-row]'), '公告四条').toHaveCount(4)
  })

  await expectClean(page, diagnostics.pageErrors)
})
