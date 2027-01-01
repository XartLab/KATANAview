// SPDX-License-Identifier: AGPL-3.0-only
// 模拟龙虎榜的静态营业部与上榜样例数据（从 cn-dragon-tiger.ts 拆出以保持单文件简洁）。

// 席位名照真实源的写法（券商全称 + 地名 + 证券营业部）拼，券商叫「模拟证券」，一看就不是真的；用码点拼，这个文件不进翻译也不放中文字面量。
const cp = (...points: number[]) => String.fromCodePoint(...points)
/** 模拟证券股份有限公司 / 模拟证券有限责任公司（两种公司全称，简称都要能去掉）。 */
const MOCK = cp(0x6a21, 0x62df, 0x8bc1, 0x5238, 0x80a1, 0x4efd, 0x6709, 0x9650, 0x516c, 0x53f8)
const MOCK_LLC = cp(0x6a21, 0x62df, 0x8bc1, 0x5238, 0x6709, 0x9650, 0x8d23, 0x4efb, 0x516c, 0x53f8)
const INSTITUTION_SEAT = cp(0x673a, 0x6784, 0x4e13, 0x7528)
/** 沪股通专用、深股通专用（真实源的席位名，按名字认北向）。 */
export const NORTHBOUND_SH = cp(0x6caa, 0x80a1, 0x901a, 0x4e13, 0x7528)
export const NORTHBOUND_SZ = cp(0x6df1, 0x80a1, 0x901a, 0x4e13, 0x7528)
/** 日涨幅偏离值达到7%的证券、日换手率达到20%的证券：东方财富龙虎榜上榜原因的原文写法，模拟源跟真实源一样给中文。 */
const REASON_RISE = cp(
  0x65e5,
  0x6da8,
  0x5e45,
  0x504f,
  0x79bb,
  0x503c,
  0x8fbe,
  0x5230,
  0x37,
  0x25,
  0x7684,
  0x8bc1,
  0x5238,
)
const REASON_TURNOVER = cp(0x65e5, 0x6362, 0x624b, 0x7387, 0x8fbe, 0x5230, 0x32, 0x30, 0x25, 0x7684, 0x8bc1, 0x5238)

export type SimSeat = { name: string; code: string; times: number | null; rise: number | null }
/**
 * 模拟的营业部：七个中文名（有一个特别长、有一个是「分公司」）、一个特别长的英文名（压窄格子用），外加一家跟「北京分公司」简称重名的。
 * times、rise 是近三月买入上榜次数与上榜后 3 天上涨概率；最后一个两项都没有（真实源也会缺），界面写「—」。
 */
const BRANCHES: readonly SimSeat[] = [
  {
    name: MOCK + cp(0x676d, 0x5dde, 0x6587, 0x4e00, 0x897f, 0x8def, 0x8bc1, 0x5238, 0x8425, 0x4e1a, 0x90e8),
    code: '90001',
    times: 86,
    rise: 45.35,
  },
  {
    name: MOCK_LLC + cp(0x4e0a, 0x6d77, 0x6ea7, 0x9633, 0x8def, 0x8bc1, 0x5238, 0x8425, 0x4e1a, 0x90e8),
    code: '90002',
    times: 231,
    rise: 52.1,
  },
  {
    name:
      MOCK +
      cp(
        0x6df1,
        0x5733,
        0x76ca,
        0x7530,
        0x8def,
        0x8363,
        0x8d85,
        0x5546,
        0x52a1,
        0x4e2d,
        0x5fc3,
        0x8bc1,
        0x5238,
        0x8425,
        0x4e1a,
        0x90e8,
      ),
    code: '90003',
    times: 12,
    rise: 58.33,
  },
  {
    name: MOCK + cp(0x5b81, 0x6ce2, 0x89e3, 0x653e, 0x5357, 0x8def, 0x8bc1, 0x5238, 0x8425, 0x4e1a, 0x90e8),
    code: '90004',
    times: 5,
    rise: 20,
  },
  {
    name: MOCK + cp(0x62c9, 0x8428, 0x56e2, 0x7ed3, 0x8def, 0x7b2c, 0x4e8c, 0x8bc1, 0x5238, 0x8425, 0x4e1a, 0x90e8),
    code: '90005',
    times: 1489,
    rise: 39.8,
  },
  {
    name: MOCK + cp(0x6210, 0x90fd, 0x5317, 0x4e00, 0x73af, 0x8def, 0x8bc1, 0x5238, 0x8425, 0x4e1a, 0x90e8),
    code: '90006',
    times: 0,
    rise: 0,
  },
  { name: MOCK + cp(0x5317, 0x4eac, 0x5206, 0x516c, 0x53f8), code: '90007', times: 44, rise: 61.36 },
  {
    name: 'Sim Securities Co., Ltd. Exceptionally Long Avenue No. 1888 Tower B Securities Office',
    code: '90008',
    times: null,
    rise: null,
  },
  // 跟上面「北京分公司」同一个简称的另一家券商（#2663 Codex P2）：简称重名时药丸要分得开、各取各的代码。
  {
    name: cp(
      0x6a21,
      0x62df,
      0x4e8c,
      0x8bc1,
      0x5238,
      0x6709,
      0x9650,
      0x8d23,
      0x4efb,
      0x516c,
      0x53f8,
      0x5317,
      0x4eac,
      0x5206,
      0x516c,
      0x53f8,
    ),
    code: '90009',
    times: 3,
    rise: 33.33,
  },
]
const INSTITUTION: SimSeat = { name: INSTITUTION_SEAT, code: '0', times: 1731, rise: 38.53 }

/** 一只模拟上榜票：代码、上榜原因、日榜净买入、涨跌幅，买入前五与卖出前五（席位、金额，按金额从大到小）。 */
export type SimListing = {
  code: string
  reasons: readonly string[]
  net: number
  change: number
  buy: readonly (readonly [SimSeat | 'north', number])[]
  sell: readonly (readonly [SimSeat | 'north', number])[]
}
const [B1, B2, B3, B4, B5, B6, B7, B8, B9] = BRANCHES as [
  SimSeat,
  SimSeat,
  SimSeat,
  SimSeat,
  SimSeat,
  SimSeat,
  SimSeat,
  SimSeat,
  SimSeat,
]
/**
 * 六只上榜票（模拟 A 股的六个品种都上）：第一只两条上榜原因、有两家机构；B1 在四只票上出现（Top5 一排要出「+N」）；
 * 第四只日榜净买入是 0；ST 那只净卖；B2 在第一只又在买入榜又在卖出榜（同一行数，派生表要去重）。
 */
export const LISTINGS: readonly SimListing[] = [
  {
    code: '605990',
    reasons: [REASON_RISE, REASON_TURNOVER],
    net: 8e7,
    change: 10,
    buy: [
      [INSTITUTION, 6.2e7],
      [B1, 4.8e7],
      [B2, 4e7],
      [INSTITUTION, 2.1e7],
      ['north', 1.5e7],
    ],
    sell: [
      [B5, 5.5e7],
      [B2, 4e7],
      [B6, 1.2e7],
      [B8, 9e6],
      [B7, 4e6],
    ],
  },
  {
    code: '689990',
    reasons: [REASON_RISE],
    net: -1.5e8,
    change: -9.8,
    buy: [
      [B3, 3e7],
      [B1, 2.2e7],
      [B4, 1e7],
      [B7, 6e6],
      [B5, 2e6],
    ],
    sell: [
      [INSTITUTION, 1.1e8],
      ['north', 6.8e7],
      [B2, 2.6e7],
      [B6, 1e7],
      [B8, 5e6],
    ],
  },
  {
    code: '004998',
    reasons: [REASON_RISE],
    net: 2.3e8,
    change: 10.02,
    buy: [
      [B2, 1.2e8],
      [B1, 8.1e7],
      [INSTITUTION, 5e7],
      [B3, 3e7],
      [B6, 1.1e7],
    ],
    sell: [
      [B5, 3.3e7],
      ['north', 1.9e7],
      [B4, 8e6],
      [B7, 1e6],
      [B8, 0],
    ],
  },
  {
    code: '309790',
    reasons: [REASON_TURNOVER],
    net: 0,
    change: 19.99,
    buy: [
      [B5, 2.5e7],
      [B1, 1.8e7],
      [B6, 1.2e7],
      [B4, 7e6],
      [B8, 3e6],
    ],
    sell: [
      [B3, 2.6e7],
      [B2, 2e7],
      [INSTITUTION, 1.4e7],
      [B7, 5e6],
      ['north', 2e6],
    ],
  },
  {
    code: '004997',
    reasons: [REASON_RISE],
    net: -3e7,
    change: -5,
    buy: [
      [B4, 9e6],
      [B7, 5e6],
      [B6, 3e6],
      [B5, 1e6],
      [B8, 5e5],
    ],
    sell: [
      [B1, 2.6e7],
      [B3, 1.1e7],
      [B2, 6e6],
      [B5, 3e6],
      [B6, 2e6],
    ],
  },
  {
    code: '920999',
    reasons: [REASON_RISE],
    net: 1.2e7,
    change: 29.95,
    buy: [
      [B7, 1.4e7],
      [B6, 6e6],
      [B8, 3e6],
      [B4, 2e6],
      [B3, 1e6],
    ],
    sell: [
      [B5, 7e6],
      [B1, 4e6],
      [B2, 2e6],
      [B3, 1e6],
      [B9, 5e5],
    ],
  },
]

export { B7 }
