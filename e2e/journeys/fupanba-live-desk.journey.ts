// SPDX-License-Identifier: AGPL-3.0-only
import {
  A_SHARE_EVENING,
  column,
  expectClean,
  firstColumn,
  hasLaneData,
  openTab,
  openTemplate,
  tabNames,
  tile,
} from './ashare-kit'
import { expect, journeyStep, observe, test } from './verify-kit'

// 旅程「综合看盘」（`pnpm verify drive fupanba-live-desk`，#2200、#2164；功能地图 fupanba-live-desk）：从模板新建「综合看盘」，
// 九格都在，涨跌结构、最新涨停、炸板与回封、亏钱效应各自有数。对照表：fupanba.md 的 Z03、Z08、Z10、Z11、Z15。
// 数取测试车道的模拟 A 股数据（2026-09-30 周三 20:00 北京时间，交易日已收盘）；车道没有资金流向、人气榜、财经快讯、分时：这几个页签照实记「车道缺数据」，对应的行（Z04、Z05、Z14）不挂。
test.use({ laneTime: A_SHARE_EVENING })

test('综合看盘：九格都在，涨跌结构、最新涨停、炸板回封、亏钱效应有数', async ({ page, diagnostics }) => {
  test.setTimeout(90_000)
  await openTemplate(page, '综合看盘')

  await journeyStep(page, '九格与各格的页签都在', async () => {
    const tabs: Record<string, string[]> = {
      themes: ['题材热点', '板块排行', '资金流向', '人气榜'],
      limitUp: ['最新涨停', '龙虎榜', '大盘直播'],
      indices: ['A 股指数', '分时'],
      broken: ['涨停池', '回封'],
      loss: ['涨停池', '炸板回落'],
      speed: ['涨速', '跌速', '盘中异动'],
    }
    for (const id of ['strip', 'breadth', 'themes', 'ladder', 'limitUp', 'indices', 'broken', 'loss', 'speed'])
      await expect(tile(page, id), `综合看盘里有格子「${id}」`).toBeVisible()
    for (const [id, names] of Object.entries(tabs))
      expect(await tabNames(tile(page, id)), `格子「${id}」叠着这几个页签`).toEqual(names)
    await expect(tile(page, 'strip').getByText('上证指数'), '顶上的市场状态条有上证指数').toBeVisible({
      timeout: 30_000,
    })
    await expect(tile(page, 'ladder').getByText('模拟沪主板'), '连板梯队有数').toBeVisible()
  })

  await journeyStep(page, '涨跌结构：十一档分布柱与上涨下跌占比', async () => {
    const breadth = tile(page, 'breadth')
    const counts = breadth.locator('.kc-an-bucket-count')
    await expect(counts, '涨跌幅分布是十一档').toHaveCount(11, { timeout: 30_000 })
    const shown = await counts.allTextContents()
    for (const text of shown) expect(text, '每一档柱顶写的是家数').toMatch(/^\d+$/)
    await observe('涨跌幅分布十一档的家数', shown)
    await expect(breadth.locator('.kc-an-segbar-legend').first().locator('li'), '上涨、平盘、下跌三段占比').toHaveText([
      /^上涨\s*1950 · 41\.0%$/,
      /^平盘\s*160 · 3\.4%$/,
      /^下跌\s*2650 · 55\.7%$/,
    ])
  })

  await journeyStep(page, '最新涨停：时间流带几板、涨幅与涨停原因，页签带龙虎榜', async () => {
    const limitUp = tile(page, 'limitUp')
    const feed = limitUp.locator('.kc-an-feed li')
    await expect(feed, '最新涨停有两只').toHaveCount(2)
    const first = feed.first()
    await expect(first.locator('.kc-an-feed-name'), '最上面是最新封板的模拟沪主板').toHaveText('模拟沪主板')
    await expect(first.locator('.kc-an-feed-type'), '写着几天几板').toHaveText('3/3')
    await expect(first.locator('.kc-an-feed-value'), '涨幅带正号').toHaveText('+10.00%')
    await expect(first.locator('.kc-an-feed-detail'), '第二行是涨停原因（题材）').toHaveText('模拟题材 A+模拟题材 B')
    const times = await limitUp.locator('.kc-an-feed-time').allTextContents()
    for (const time of times) expect(time, '时间是时:分:秒').toMatch(/^\d\d:\d\d:\d\d$/)
    expect(times, '新的在上面').toEqual([...times].sort().reverse())
    await observe('最新涨停的封板时间（浏览器时区 UTC）', times)
    await openTab(limitUp, '龙虎榜')
    await expect(limitUp.locator('[data-row]'), '龙虎榜页签有三行').toHaveCount(3)
    expect(await column(limitUp, '上榜原因'), '龙虎榜写着上榜原因').toContain('Daily rise deviation above 7%')
    await openTab(limitUp, '最新涨停')
  })

  await journeyStep(page, '炸板与回封', async () => {
    const broken = tile(page, 'broken')
    await expect(broken.getByRole('combobox', { name: '池子' }), '这一格的涨停池预选炸板').toContainText('炸板')
    await expect(broken.locator('[data-row]'), '炸板池里有一只').toHaveCount(1)
    expect(await firstColumn(broken), '炸板的是模拟科创板').toEqual(['模拟科创板'])
    await expect(broken.locator('[data-row]').first(), '炸板池的涨幅带正号').toContainText('+12.50%')
    await openTab(broken, '回封')
    await expect(broken.locator('[data-row]'), '回封页签有一只').toHaveCount(1)
    expect(await firstColumn(broken), '回封的是模拟沪主板').toEqual(['模拟沪主板'])
    expect(await column(broken, '回封'), '回封时刻是时:分').toEqual(['02:15'])
    expect(await column(broken, '开板'), '开板次数').toEqual(['1'])
  })

  await journeyStep(page, '亏钱效应：跌停池与炸板回落', async () => {
    const loss = tile(page, 'loss')
    await expect(loss.getByRole('combobox', { name: '池子' }), '这一格的涨停池预选跌停').toContainText('跌停')
    expect(await firstColumn(loss), '跌停的是 ST 模拟主板').toEqual(['ST模拟主板'])
    await expect(loss.locator('[data-row]').first(), '跌停池的跌幅带负号').toContainText('−5.00%')
    await openTab(loss, '炸板回落')
    expect(await firstColumn(loss), '炸板回落里是模拟科创板').toEqual(['模拟科创板'])
    expect(await column(loss, '振幅'), '炸板回落写着振幅').toEqual(['15.20%'])
  })

  await journeyStep(page, '车道里没有数据的页签照实写原因', async () => {
    for (const [id, name] of [
      ['themes', '资金流向'],
      ['themes', '人气榜'],
      ['limitUp', '大盘直播'],
      ['indices', '分时'],
    ] as const) {
      const cell = tile(page, id)
      await openTab(cell, name)
      await hasLaneData(cell, name)
    }
  })

  await expectClean(page, diagnostics.pageErrors)
})
