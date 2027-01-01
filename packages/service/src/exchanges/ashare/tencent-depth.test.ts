// SPDX-License-Identifier: AGPL-3.0-only
// 腾讯五档解析（#2768）：fixtures/tencent-depth.gbk 是 2026-12-07 实拉 qt.gtimg.cn/q=sh600000,sh688981,sh688709,sz300366,sh600691 的原始回包（GBK，
// 盘口是 2026-12-04 收盘时的）：浦发银行（普通）、中芯国际（科创板）、成都华微（科创板封涨停）、创意信息（创业板封涨停）、潞化科技（封跌停）。
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { ashareSealVerdict, nativeModulePath } from '@katanaview/data-engine'
import { UpstreamError } from '../http.ts'
import { parseDepth } from './tencent.ts'

const raw = new TextDecoder('gbk').decode(readFileSync(new URL('./fixtures/tencent-depth.gbk', import.meta.url)))

describe('腾讯五档', () => {
  const depth = parseDepth(raw)

  it('开盘价、成交量都是 0：竞价时段不算停牌，09:30 起才算', () => {
    const at = (time: string) => {
      const fields = raw.slice(raw.indexOf('"') + 1, raw.indexOf('";')).split('~')
      fields[5] = '0'
      fields[6] = '0'
      fields[30] = `20261204${time}`
      return parseDepth(`v_sh600000="${fields.join('~')}";`).get('sh600000')!.halted
    }
    expect([at('092001'), at('092959'), at('093000'), at('103000')]).toEqual([false, false, true, true])
  })

  it('五个品种都解出来，量换成股（腾讯是手，科创板也是）', () => {
    expect([...depth.keys()]).toEqual(['sh600000', 'sh688981', 'sh688709', 'sz300366', 'sh600691'])
    const pufa = depth.get('sh600000')!
    expect(pufa.last).toBe(10.41)
    expect(pufa.prevClose).toBe(10.35)
    expect(pufa.stamp).toBe('20261204161450')
    expect(pufa.halted).toBe(false)
    expect(pufa.bids[0]).toEqual({ price: 10.4, qty: 100 })
    expect(pufa.asks.map((level) => level.price)).toEqual([10.41, 10.42, 10.43, 10.44, 10.45])
    expect(pufa.asks[0]!.qty).toBe(26_200)
    // 科创板：新浪同一刻买一 4926 股，腾讯写 49（手）。
    expect(depth.get('sh688981')!.bids[0]).toEqual({ price: 129.24, qty: 4_900 })
  })

  it('封涨停时卖盘全是 0、封跌停时买盘全是 0：没有挂单的档去掉', () => {
    const limitUp = depth.get('sh688709')!
    expect(limitUp.asks).toEqual([])
    expect(limitUp.bids[0]).toEqual({ price: 25.24, qty: 784_300 })
    expect(depth.get('sz300366')!.asks).toEqual([])
    const limitDown = depth.get('sh600691')!
    expect(limitDown.bids).toEqual([])
    expect(limitDown.asks[0]).toEqual({ price: 2.22, qty: 556_000 })
  })

  it.skipIf(!existsSync(nativeModulePath()))('接上判定：真实回包里的三只封板票判真封，封单额按板价算', () => {
    const verdict = (code: string, limit: { up: number; down: number }) => {
      const found = depth.get(code)!
      const book = { bids: [...found.bids], asks: [...found.asks] }
      const { status, side, price, against, qty, amount } = ashareSealVerdict({
        last: found.last,
        limitUp: limit.up,
        limitDown: limit.down,
        tick: 0.01,
        book,
      })
      return { status, side, price, against, qty, amount }
    }
    // 涨跌停价照规则表：科创板、创业板 ±20%，主板 ±10%（前收 21.03 → 25.24；6.90 → 8.28；2.47 → 2.22）。
    expect(verdict('sh688709', { up: 25.24, down: 16.82 })).toEqual({
      status: 'real',
      side: 'up',
      price: 25.24,
      against: 0,
      qty: 784_300,
      amount: 19_795_732,
    })
    expect(verdict('sz300366', { up: 8.28, down: 5.52 })).toMatchObject({ status: 'real', qty: 11_117_100 })
    expect(verdict('sh600691', { up: 2.72, down: 2.22 })).toMatchObject({ status: 'real', side: 'down', qty: 556_000 })
  })

  it('字段不够或五档不是数字：格式变了', () => {
    expect(() => parseDepth('v_sh600000="1~浦发银行~600000";')).toThrow(UpstreamError)
    const fields = raw.split('\n')[0]!.split('"')[1]!.split('~')
    fields[10] = 'x'
    expect(() => parseDepth(`v_sh600000="${fields.join('~')}";`)).toThrow(UpstreamError)
  })
})
