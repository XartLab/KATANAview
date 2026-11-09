// SPDX-License-Identifier: AGPL-3.0-only
import { activateLocale } from '../../i18n/i18n'
import type { Instrument } from '@katanaview/market'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { watchRow } from '../kit/watchlist-model'
import { rowBadges } from './row-badges'

const quote = { last: 10, changePercent: 1, quoteVolume: 0 }
const stock = (delaySeconds?: number): Instrument => ({
  ref: '605990.XSHG',
  code: '605990',
  symbol: '605990',
  venue: 'XSHG',
  category: 'stocks',
  product: 'spot',
  base: '605990',
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
  ...(delaySeconds === undefined ? {} : { delaySeconds }),
})
const bj = (clock: string) => Date.parse(`2026-10-08T${clock}:00+08:00`)

describe('自选行的延迟角标与开休市点', () => {
  beforeAll(() => activateLocale('zh-CN'))

  it('数据源声明了延迟写 D 和「报价延迟 N 分钟」，声明 0 是 R，没声明什么也不画', () => {
    const at = bj('10:00')
    expect(rowBadges(watchRow('605990.XSHG', stock(600), quote), at).delay).toEqual({
      kind: 'delayed',
      letter: 'D',
      title: '报价延迟 10 分钟',
    })
    expect(rowBadges(watchRow('605990.XSHG', stock(45), quote), at).delay?.title).toBe('报价延迟 45 秒')
    expect(rowBadges(watchRow('605990.XSHG', stock(0), quote), at).delay).toMatchObject({
      kind: 'realtime',
      letter: 'R',
    })
    expect(rowBadges(watchRow('605990.XSHG', stock(), quote), at).delay).toBeNull()
  })

  it('开休市按交易所时段算：10:00 开市，11:45 午休，20:00 休市', () => {
    const row = watchRow('605990.XSHG', stock(), quote)
    expect(rowBadges(row, bj('10:00')).status).toEqual({ status: 'open', title: '开市' })
    expect(rowBadges(row, bj('11:45')).status).toEqual({ status: 'break', title: '午休' })
    expect(rowBadges(row, bj('20:00')).status).toEqual({ status: 'closed', title: '休市' })
  })

  it('没有行情（没连数据源）或目录里没有这个品种时都不画', () => {
    expect(rowBadges(watchRow('605990.XSHG', stock(600), null), bj('10:00'))).toEqual({ delay: null, status: null })
    expect(rowBadges(watchRow('605990.XSHG', undefined, quote), bj('10:00'))).toEqual({ delay: null, status: null })
  })
})
