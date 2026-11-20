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

// 旅程「盘前准备」（`pnpm verify drive fupanba-pre`，#2200、#2164；功能地图 fupanba-pre）：从模板新建「盘前准备」，
// 隔夜外盘、昨日涨停今日、公告与增减持、竞价、指数各自有数。对照表：fupanba.md 的 Z31、Z34、Z36。
// 车道没有财经快讯：「大盘直播」格照实记「车道缺数据」；早报是 Agent 写稿，车道没接 Agent，只断言它写了怎么办，不挂 Z30（状态本来是「部分」）。
test.use({ laneTime: A_SHARE_EVENING })

test('盘前准备：隔夜外盘、昨日涨停今日、公告、竞价、指数有数', async ({ page, diagnostics }) => {
  test.setTimeout(90_000)
  await openTemplate(page, '盘前准备')

  await journeyStep(page, '九格都在', async () => {
    for (const id of ['strip', 'brief', 'overseas', 'indices', 'prev', 'news', 'notices', 'auction', 'themes'])
      await expect(tile(page, id), `盘前准备里有格子「${id}」`).toBeVisible()
    expect(await tabNames(tile(page, 'overseas')), '外盘这一格叠着隔夜外盘与美股主题').toEqual(['隔夜外盘', '美股主题'])
    await expect(tile(page, 'brief'), '早报没有稿时写怎么办').toContainText('还没有稿')
  })

  await journeyStep(page, '隔夜外盘：逐项写报价时刻', async () => {
    const overseas = tile(page, 'overseas')
    await expect(overseas.locator('[data-row]'), '十一项外盘').toHaveCount(11, { timeout: 30_000 })
    const names = await firstColumn(overseas)
    expect(names, '有美股三指数、纳指期货、恒生科技、日经、韩国综指、VIX、原油、黄金').toEqual(
      expect.arrayContaining([
        'Sim Dow Jones',
        'Sim Nasdaq 100 futures',
        'Sim Hang Seng TECH',
        'Sim Nikkei 225',
        'Sim KOSPI',
        'Sim VIX',
        'Sim NYMEX crude oil',
        'Sim COMEX gold',
      ]),
    )
    const times = await column(overseas, '报价时刻')
    for (const time of times) expect(time, '每一项有自己的报价时刻（月-日 时:分）').toMatch(/^\d\d-\d\d \d\d:\d\d$/)
    await observe('外盘各项的报价时刻', times)
    const changes = await column(overseas, '涨跌幅')
    for (const change of changes) expect(change, '涨跌幅带正负号或 0.00%').toMatch(/^([+−]\d+\.\d\d|0\.00)%$/)
    expect(new Set(await column(overseas, '类别')), '类别写成中文').toEqual(
      new Set(['美股', '期货', '港股', '亚太', '波动率']),
    )
  })

  await journeyStep(page, '昨日涨停今日：预选昨日涨停，没有的列写 —', async () => {
    const prev = tile(page, 'prev')
    await expect(prev.getByRole('combobox', { name: '池子' }), '池子预选昨日涨停').toContainText('昨日涨停')
    expect(await firstColumn(prev), '昨日涨停三只').toEqual(['模拟沪主板', '模拟科创板', '模拟北交所'])
    expect(await column(prev, '涨跌幅'), '涨跌幅是今天的表现').toEqual(['+10.00%', '+12.50%', '+8.00%'])
    for (const header of ['连板', '首封', '封单额', '开板'])
      expect(new Set(await column(prev, header)), `昨日涨停没有「${header}」，写 —，不写 0`).toEqual(new Set(['—']))
  })

  await journeyStep(page, '公告与增减持：时间、公司、公告', async () => {
    const notices = tile(page, 'notices')
    await expect(notices.locator('[data-row]'), '四条公告').toHaveCount(4, { timeout: 30_000 })
    const times = await column(notices, '时间')
    for (const time of times) expect(time, '时间是月-日 时:分').toMatch(/^\d\d-\d\d \d\d:\d\d$/)
    expect(times, '新的在上面').toEqual([...times].sort().reverse())
    expect(await column(notices, '公告'), '第一条是减持计划').toContain('Notice of shareholder reduction plan')
    expect(await column(notices, '公司'), '写着公司').toContain('Sim main board')
    await expect(notices.getByRole('combobox', { name: '范围' }), '范围默认全部公告').toContainText('全部公告')
  })

  await journeyStep(page, '竞价与指数、题材热点有数；没有数据的大盘直播写原因', async () => {
    const auction = tile(page, 'auction')
    await expect(auction.locator('[data-row]'), '竞价五只').toHaveCount(5)
    await expect(auction.locator('[data-row]').first(), '竞价榜按竞价金额排，第一只是 ST模拟主板').toContainText(
      'ST模拟主板',
    )
    await expect(tile(page, 'indices').locator('[data-row]'), '九只指数').toHaveCount(9)
    await expect(tile(page, 'themes').locator('[data-row]').first(), '题材热点').toContainText('模拟题材 A')
    await openTab(tile(page, 'overseas'), '美股主题')
    await expect(tile(page, 'overseas'), '美股主题还没有数据源，格子里写缺什么').toContainText('未接数据源')
    await hasLaneData(tile(page, 'news'), '大盘直播')
  })

  await expectClean(page, diagnostics.pageErrors)
})
