// SPDX-License-Identifier: AGPL-3.0-only
// 看板格底下的来源行写的是真正取数的那个来源，不是服务清单里第一个声明了这个数据集的（真上游验证 2026-11-14：连的是 A 股公开数据、格底写「模拟行情」）。
import { CAPABILITY_IDS, type SourceInfo } from '@katanaview/market/wire/protocol'
import { describeDataset } from '@katanaview/market/wire/dataset'
import { CN_INDICES } from '@katanaview/market/wire/cn/market'
import { afterEach, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { serviceSources } from '../../connections/sources/service-sources'
import { boardSources, providedSpecs, sourceLine, toolSourceLine } from './tile-source'

function info(id: string, provider: string): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const capability of CAPABILITY_IDS)
    capabilities[capability] =
      capability === 'query' ? { ok: true } : { ok: false, reason: { code: 'source_unsupported', text: '-' } }
  return {
    id,
    venues: ['XSHG'],
    name: id,
    scope: '',
    note: '',
    firstTime: 0,
    state: 'ready',
    capabilities,
    datasets: [
      describeDataset(CN_INDICES, {
        refresh: { kind: 'interval', seconds: 60 },
        origin: { provider, official: false, note: '' },
      }),
    ],
  }
}

beforeAll(() => activateLocale('zh-CN'))
afterEach(() => serviceSources.set([]))

describe('providedSpecs：来源行取真正提供数据的来源的说明', () => {
  it('清单里排在前面的是模拟源、选了 A 股公开数据：说明来自后者', () => {
    serviceSources.set([info('sim', 'sim'), info('ashare', 'tencent')])
    const specs = providedSpecs(['cn.indices'], [], { 'cn.indices': 'service:ashare' })
    expect(specs?.map((spec) => spec.origin.provider)).toEqual(['tencent'])
  })

  it('没有来源能取：null', () => {
    expect(providedSpecs(['cn.indices'], [])).toBeNull()
  })
})

describe('sourceLine：来源行用中文「来源」开头', () => {
  it('提供方、刷新间隔、是不是官方接口依次写出，不再有英文 SOURCE', () => {
    serviceSources.set([info('ashare', 'eastmoney')])
    const specs = providedSpecs(['cn.indices'], [], { 'cn.indices': 'service:ashare' })!
    expect(sourceLine(i18n, specs)).toBe('来源 · 东方财富 · 60 秒刷新 · 非官方 API')
  })

  it('toolSourceLine：有数据集的工具写来源，数据集缺着或不取数据集的写 null', () => {
    serviceSources.set([info('ashare', 'tencent')])
    const choices = { 'cn.indices': 'service:ashare' }
    expect(toolSourceLine(i18n, 'cn-indices', [], [], choices)).toBe('来源 · 腾讯 · 60 秒刷新 · 非官方 API')
    serviceSources.set([])
    expect(toolSourceLine(i18n, 'cn-indices', [], [], {})).toBeNull()
    expect(toolSourceLine(i18n, 'position-calculator', [], [], {})).toBeNull()
  })
})

describe('boardSources：报头写一次，格子里只写不一样的', () => {
  const east = '来源 · 东方财富 · 60 秒刷新 · 非官方 API'
  const sina = '来源 · 新浪 · 60 秒刷新 · 非官方 API'

  it('来源都一样：报头写它，格子里一条也不写', () => {
    const { header, perTile } = boardSources(
      new Map([
        ['a', east],
        ['b', east],
        ['c', east],
      ]),
    )
    expect(header).toBe(east)
    expect(perTile.size).toBe(0)
  })

  it('有一格不一样：报头写多数的，只有那一格自己写', () => {
    const { header, perTile } = boardSources(
      new Map([
        ['a', east],
        ['b', sina],
        ['c', east],
      ]),
    )
    expect(header).toBe(east)
    expect([...perTile]).toEqual([['b', sina]])
  })

  it('没有来源的格子（缺数据源、不取数据）不计数也不写；一格都没有来源时没有报头；并列取先出现的', () => {
    expect(boardSources(new Map<string, string | null>([['a', null]])).header).toBeNull()
    const tie = boardSources(
      new Map([
        ['a', sina],
        ['b', east],
        ['c', null],
      ]),
    )
    expect(tie.header).toBe(sina)
    expect([...tie.perTile]).toEqual([['b', east]])
  })
})
