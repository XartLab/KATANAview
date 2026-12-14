// SPDX-License-Identifier: AGPL-3.0-only
import { A_SHARE_EVENING, expectClean, hasLaneData, openTab, openTemplate, tabNames, tile } from './ashare-kit'
import { expect, journeyStep, test } from './verify-kit'

// 旅程「短线盯盘」（`pnpm verify drive fupanba-short`，#2200、#2164；功能地图 fupanba-short）：从模板新建「短线盯盘」，十格都在，有数的格子读得出数。
// 对照表：fupanba.md 的 Z16。车道没有资金流向、人气榜、飙升榜、大盘直播：这几个页签照实记「车道缺数据」，Z04、Z05、Z14 不挂。
test.use({ laneTime: A_SHARE_EVENING })

test('短线盯盘：十格都在，涨跌分布、云图、涨停生态、梯队、板块、涨速跌速有数', async ({ page, diagnostics }) => {
  test.setTimeout(90_000)
  await openTemplate(page, '短线盯盘')

  await journeyStep(page, '十格与各格的页签都在', async () => {
    const tabs: Record<string, string[]> = {
      flow: ['资金流向', '个股资金'],
      map: ['行业云图', '概念云图'],
      limitUp: ['最新涨停', '回封', '涨停池'],
      attention: ['人气榜', '飙升榜', '题材热点'],
      news: ['大盘直播', '盘中异动'],
      speed: ['涨速', '跌速'],
    }
    for (const id of ['strip', 'breadth', 'flow', 'map', 'limitUp', 'attention', 'news', 'ladder', 'rank', 'speed'])
      await expect(tile(page, id), `短线盯盘里有格子「${id}」`).toBeVisible()
    for (const [id, names] of Object.entries(tabs))
      expect(await tabNames(tile(page, id)), `格子「${id}」叠着这几个页签`).toEqual(names)
  })

  await journeyStep(page, '涨跌分布、梯队、板块排行有数', async () => {
    await expect(tile(page, 'breadth').locator('.kc-an-bucket-count'), '涨跌分布十一档').toHaveCount(11, {
      timeout: 30_000,
    })
    await expect(tile(page, 'ladder').getByText('3 板'), '连板梯队最高 3 板').toBeVisible()
    await expect(tile(page, 'ladder').getByText('晋级 1/1'), '梯队组头写晋级').toBeVisible()
    await expect(tile(page, 'rank').locator('[data-row]'), '板块排行三行').toHaveCount(3)
    await expect(tile(page, 'rank').locator('[data-row]').first(), '板块排行涨幅最大的在最上面').toContainText(
      '模拟行业 C',
    )
  })

  await journeyStep(page, '云图、涨停生态、题材热点有数', async () => {
    const map = tile(page, 'map')
    await expect(map.locator('[data-slot="heatmap-cell"]'), '行业云图三个格子').toHaveCount(3)
    await openTab(map, '概念云图')
    await expect(map.locator('[data-slot="heatmap-cell"]'), '概念云图三个格子').toHaveCount(3)
    const limitUp = tile(page, 'limitUp')
    await expect(limitUp.locator('.kc-an-feed li'), '最新涨停两只').toHaveCount(2)
    await openTab(limitUp, '回封')
    await expect(limitUp.locator('[data-row]'), '回封一只').toHaveCount(1)
    await openTab(limitUp, '涨停池')
    await expect(limitUp.locator('[data-row]'), '涨停池两只').toHaveCount(2)
    const attention = tile(page, 'attention')
    await openTab(attention, '题材热点')
    await expect(attention.locator('[data-row]').first(), '题材热点第一行是模拟题材 A').toContainText('模拟题材 A')
  })

  await journeyStep(page, '盘中异动与涨速跌速', async () => {
    const news = tile(page, 'news')
    await openTab(news, '盘中异动')
    await expect(news.locator('.kc-an-feed li').first(), '盘中异动最新的一条是打开涨停板').toContainText('打开涨停板')
    const speed = tile(page, 'speed')
    await expect(speed.locator('.kc-an-feed li').first(), '涨速里是火箭发射').toContainText('火箭发射')
    await openTab(speed, '跌速')
    await expect(speed.locator('.kc-an-feed li').first(), '跌速里是高台跳水').toContainText('高台跳水')
  })

  await journeyStep(page, '车道里没有数据的页签照实写原因', async () => {
    for (const [id, name] of [
      ['flow', '资金流向'],
      ['flow', '个股资金'],
      ['attention', '人气榜'],
      ['attention', '飙升榜'],
      ['news', '大盘直播'],
    ] as const) {
      await openTab(tile(page, id), name)
      await hasLaneData(tile(page, id), name)
    }
  })

  await expectClean(page, diagnostics.pageErrors)
})
