// SPDX-License-Identifier: AGPL-3.0-only
// 复权因子：新浪 hfq.js 的解析（假响应照 #462 调研笔记的形状自己写），以及数据集的缓存与报错。
import { describe, expect, it } from 'vite-plus/test'
import { createFactors } from './factors.ts'
import { UpstreamError } from '../http.ts'
import { parseFactors, type Factor, type Sina } from './sina.ts'

const utc = (text: string) => Date.parse(`${text}Z`)

describe('新浪复权因子的解析', () => {
  it('最新在前的 d、f 对换成按日期从早到晚；键名带不带引号都认', () => {
    const expected = [
      { time: utc('1900-01-01T00:00:00'), factor: 1 },
      { time: utc('2024-06-19T00:00:00'), factor: 8.2 },
      { time: utc('2025-06-26T00:00:00'), factor: 8.5 },
    ]
    expect(
      parseFactors(
        'var sh600519hfq={total:3,data:[{d:"2025-06-26",f:"8.5"},{d:"2024-06-19",f:"8.2"},{d:"1900-01-01",f:"1"}]}\n',
      ),
    ).toEqual(expected)
    // 2026-10-23 实测的写法：键名带引号、逗号后有空格、f 是 16 位小数的字符串，末尾跟一行注释。
    expect(
      parseFactors(
        'var sh600519hfq={"total":3,"data":[{"d":"2025-06-26", "f":"8.5000000000000000"},' +
          '{"d":"2024-06-19", "f":"8.2000000000000000"},{"d":"1900-01-01", "f":"1.0000000000000000"}]}\n/* QUJDRA== */',
      ),
    ).toEqual(expected)
  })

  it('data 是空的：这只没有因子；没有 data、有项认不出、因子不是正数：格式变了', () => {
    expect(parseFactors('var sz000001hfq={total:0,data:[]}')).toEqual([])
    for (const text of [
      '<html>blocked</html>',
      'var x={data:[{d:"2025-06-26",f:"8.5"},{date:"2024-06-19",f:"8.2"}]}',
      'var x={data:[{d:"2025-06-26",f:"0"}]}',
      // ETF 的写法（2026-10-23 实测 510500）：f 恒为 1，口径在 s、u，只读 f 会错成「没有除权」。
      'var sh510500hfq={"total":2,"data":[{"d":"2015-04-15", "f":"1", "s":"0.2803248300000000", "u":"0.0000000000000000"},' +
        '{"d":"1900-01-01", "f":"1", "s":"1.0000000000000000", "u":"0.0000000000000000"}]}',
    ])
      expect(() => parseFactors(text), text).toThrow(UpstreamError)
  })
})

describe('复权因子数据集', () => {
  const FACTORS: Factor[] = [{ time: utc('2024-06-19T00:00:00'), factor: 8.2 }]

  function setup(start: number, factors: () => Promise<Factor[]> = async () => FACTORS) {
    let at = start
    const asked: string[] = []
    const sina: Sina = {
      factors: (symbol) => {
        asked.push(symbol.code)
        return factors()
      },
    }
    const set = createFactors({ sina, now: () => at })
    return { set, asked, move: (to: number) => (at = to) }
  }

  it('每只一天只问一次（同时来的共用）；北京时间换日后重新问；指数不问上游、回空表', async () => {
    const { set, asked, move } = setup(utc('2026-10-22T01:00:00'))
    const [first, second] = await Promise.all([
      set.query({ symbol: '600519.XSHG' }),
      set.query({ symbol: '600519.XSHG' }),
    ])
    expect(first.rows).toEqual([{ date: utc('2024-06-19T00:00:00'), factor: 8.2 }])
    expect(second).toBe(first)
    move(utc('2026-10-22T15:59:00'))
    await set.query({ symbol: '600519.XSHG' })
    expect(asked).toEqual(['600519'])
    move(utc('2026-10-22T16:00:00'))
    await set.query({ symbol: '600519.XSHG' })
    expect(asked).toEqual(['600519', '600519'])
    expect((await set.query({ symbol: '000300.XSHG' })).rows).toEqual([])
    expect(asked).toHaveLength(2)
  })

  it('取不到写原因、不留缓存（下次重新问）；ETF 明说不支持、不问上游；品种写法不对是参数错', async () => {
    let fail = true
    const { set, asked } = setup(utc('2026-10-22T01:00:00'), async () => {
      if (fail) throw new UpstreamError('新浪财经：上游拒绝（403）')
      return FACTORS
    })
    await expect(set.query({ symbol: '600519.XSHG' })).rejects.toMatchObject({
      code: 'source_error',
      reason: { code: 'error' },
    })
    fail = false
    expect((await set.query({ symbol: '600519.XSHG' })).rows).toHaveLength(1)
    expect(asked).toHaveLength(2)
    await expect(set.query({ symbol: '510500.XSHG' })).rejects.toMatchObject({
      code: 'source_error',
      reason: { code: 'source_unsupported' },
    })
    expect(asked).toHaveLength(2)
    await expect(set.query({ symbol: '600519' })).rejects.toMatchObject({ code: 'invalid_request' })
    await expect(set.query({})).rejects.toMatchObject({ code: 'invalid_request' })
  })
})
