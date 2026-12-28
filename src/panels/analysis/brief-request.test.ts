// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import { briefRequest } from './brief-request'

// 稿件格取新闻作来源（#2189 第 7 节）：早报与复盘的请求里列 news.feed（复盘再加 news.themes），明日验证不列；
// 多出一次给的 200 行的写「另有 N 条没给你」，总数没取到也照实写；没装新闻包就没有这一节。

const all = () => true
const noNews = (dataset: string) => !dataset.startsWith('news.')

describe('稿件请求里的新闻一节', () => {
  it('早报用看板这一天，列 news.feed 与引用写法；复盘再列 news.themes；明日验证没有', () => {
    const morning = briefRequest('morning', '2026-11-27', '早报', all)
    expect(morning).toContain('- news.feed {"market":"cn","tradeDate":"2026-11-27","limit":200}')
    expect(morning).not.toContain('news.themes')
    expect(morning).toContain('第三方新闻的原文')
    expect(morning).not.toContain('news.items')
    const recap = briefRequest('recap', '2026-11-26', '复盘总结', all)
    expect(recap).toContain('- news.feed {"market":"cn","tradeDate":"2026-11-26","limit":200}')
    expect(recap).toContain('- news.themes {"market":"cn","tradeDate":"2026-11-26"}')
    expect(briefRequest('nextDay', '2026-11-26', '明日验证', all)).not.toContain('news.')
  })

  it('没装新闻包：没有这一节', () => {
    const text = briefRequest('recap', '2026-11-26', '复盘总结', noNews)
    expect(text).not.toContain('news.')
    expect(text).not.toContain('第三方新闻')
  })

  it('多出来的写「另有 N 条没给你」；总数没取到写没取到；没多出来什么也不写', () => {
    expect(briefRequest('recap', '2026-11-26', '复盘总结', all, 37)).toContain('另有 37 条新闻没给你')
    expect(briefRequest('recap', '2026-11-26', '复盘总结', all, null)).toContain('没取到')
    const none = briefRequest('recap', '2026-11-26', '复盘总结', all, 0)
    expect(none).not.toContain('没给你')
    expect(none).not.toContain('没取到')
  })

  it('复盘带竞价对照的几行（来源与时点）；可引 cn.auctionRecap 与 cn.auction；早报与明日验证不带那几行', () => {
    const lines = ['竞价对照（cn.auctionRecap，2026-11-26）：来源是本机服务……', '风向标 10 只……']
    const recap = briefRequest('recap', '2026-11-26', '复盘总结', all, 0, null, lines)
    for (const line of lines) expect(recap).toContain(line)
    expect(recap).toContain('- cn.auctionRecap {"date":"2026-11-26"}')
    expect(recap).toContain('- cn.auction {"date":"2026-11-26"}')
    expect(briefRequest('morning', '2026-11-27', '早报', all, 0, null, lines)).not.toContain('风向标')
  })
})

// 关注方向（#3014）：填了就在机器行后面加一行「特别关注：…」，没填一个字都不多；机器行仍是第三行（模拟 Agent 按它认）。
describe('稿件请求里的关注方向', () => {
  it('填了：机器行后面一行写「特别关注：…」；三个模块都带', () => {
    const lines = briefRequest('recap', '2026-11-26', '复盘总结', all, 0, '半导体能否持续').split('\n')
    expect(lines[2]).toBe('katana-brief module=recap tradeDate=2026-11-26 nextDay=2026-11-27')
    expect(lines[3]).toBe('特别关注：半导体能否持续')
    expect(briefRequest('morning', '2026-11-27', '早报', all, 0, '量能是否放大')).toContain('特别关注：量能是否放大')
    expect(briefRequest('nextDay', '2026-11-26', '明日验证', all, 0, '量能是否放大')).toContain(
      '特别关注：量能是否放大',
    )
  })

  it('没填（null 或不传）：跟原来一字不差', () => {
    const before = briefRequest('recap', '2026-11-26', '复盘总结', all, 0)
    expect(briefRequest('recap', '2026-11-26', '复盘总结', all, 0, null)).toBe(before)
    expect(before).not.toContain('特别关注')
  })
})
