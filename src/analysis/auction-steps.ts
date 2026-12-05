// SPDX-License-Identifier: AGPL-3.0-only
// 竞价榜（#2666，cn-auction）的层级划分、筛选与自选置顶：transform 的步骤（Vega 表达式），定义（premarket-tools.ts）与单测共用这一份。
// 口径照复盘吧「全市场竞价数据明细」（fupanba.md Z91）与 TSP 竞价异动的板块筛（custom/abnormal/Page.tsx，只照口径）：
// - 层级按昨日连板数（昨日涨停池的 prevStreak）：0 是首板（昨日没涨停，今天要冲的是首板）、1 是一进二、2 是二进三、3 是三进四、4 及以上合成「四进五+」；
//   「昨日涨停」是 1 板及以上的全部。昨日涨停池取不到时 prevStreak 是 null，层级也是 null，选了任何层级都筛不到它（不当成首板）。
// - 盘面：竞价涨停是竞价价到了涨停价（服务按规则表算，limit = up），红盘、绿盘按竞价涨幅正负，>3%、>5% 按竞价涨幅；query 里百分比列已是小数（functions.ts），所以写 0.03、0.05。
// - 板块：主板、创业板、科创板、北交所（cn.auction 的 board 列）。
// - 层级与板块组内多选取并集，三组之间取交集；盘面单选（选两样多半是互斥的）。
// - 自选置顶：开着时自选列表里的票 watch 是「★」（表里的星标列），其余是空串，order 加一个比任何竞价金额都大的数，按 order 从大到小就是自选在上、其余按金额。

/** 层级：值与显示的字（字由定义按界面语言给）。 */
export const AUCTION_TIERS = ['prev', 'first', 'p1', 'p2', 'p3', 'p4'] as const
/** 盘面。 */
export const AUCTION_TAPES = ['limit', 'red', 'green', 'gt3', 'gt5'] as const
/** 板块：cn.auction 的 board 列的值。 */
export const AUCTION_BOARDS = ['main', 'chinext', 'star', 'bse'] as const

/** 置顶时加到 order 上的数：比任何一只票的竞价金额（元）都大（全市场单只竞价金额在百亿以内，1e15 是一千万亿）。 */
const PIN = 1e15

/** 每一行算出层级、竞价涨停的标、在不在自选（listed）、置顶的标与排序键；要 transform 的参数 watchlist（自选的品种）与 pin（开着是 ['on']）。 */
export const auctionDerivedSteps = (): Record<string, unknown>[] => [
  {
    calculate:
      "datum.prevStreak === null ? null : datum.prevStreak >= 4 ? 'p4' : datum.prevStreak >= 3 ? 'p3' : datum.prevStreak >= 2 ? 'p2' : datum.prevStreak >= 1 ? 'p1' : 'first'",
    as: 'tier',
  },
  // 表里的层级标：一进二到四进五+；昨日没涨停（首板）留空串（表格留白，不是取不到），昨日涨停池取不到是 null（写「—」）。
  { calculate: "datum.tier === null ? null : datum.tier === 'first' ? '' : datum.tier", as: 'tierTag' },
  // 竞价涨停、跌停画成 A 股件的涨停状态（auctionLimit 竞价涨停、limitDown 跌停）；都没到留空串，判不了是 null。
  {
    calculate:
      "datum.limit === 'up' ? 'auctionLimit' : datum.limit === 'down' ? 'limitDown' : datum.limit === 'none' ? '' : null",
    as: 'limitTag',
  },
  { calculate: 'isArray(watchlist) && indexof(watchlist, datum.symbol) >= 0', as: 'listed' },
  // 星标是文字列：不在自选里写空串（不是 null）——这一格不是「取不到」，表格不该写「—」。
  { calculate: "length(pin) > 0 && datum.listed ? '★' : ''", as: 'watch' },
  { calculate: `(datum.watch === '★' ? ${PIN} : 0) + (isValid(datum.amount) ? datum.amount : 0)`, as: 'order' },
]

/** 按三组药丸筛；要 transform 的参数 tiers、tape、boards（都是选中的值的数组，空的不筛）。 */
export const auctionFilterSteps = (): Record<string, unknown>[] => [
  {
    filter:
      "length(tiers) === 0 || indexof(tiers, datum.tier) >= 0 || (indexof(tiers, 'prev') >= 0 && datum.prevStreak >= 1)",
  },
  {
    filter:
      "length(tape) === 0 || (indexof(tape, 'limit') >= 0 && datum.limit === 'up') || (indexof(tape, 'red') >= 0 && datum.changePercent > 0) || (indexof(tape, 'green') >= 0 && datum.changePercent < 0) || (indexof(tape, 'gt3') >= 0 && datum.changePercent > 0.03) || (indexof(tape, 'gt5') >= 0 && datum.changePercent > 0.05)",
  },
  { filter: 'length(boards) === 0 || indexof(boards, datum.board) >= 0' },
]

/** 药丸上的家数：一行里每个选项命中记 1，再合计；键是选项的值（FilterPills 的 counts 取第一行）。 */
export const auctionCountSteps = (): Record<string, unknown>[] => {
  const hit: Record<string, string> = {
    prev: 'datum.prevStreak >= 1',
    first: "datum.tier === 'first'",
    p1: "datum.tier === 'p1'",
    p2: "datum.tier === 'p2'",
    p3: "datum.tier === 'p3'",
    p4: "datum.tier === 'p4'",
    limit: "datum.limit === 'up'",
    red: 'datum.changePercent > 0',
    green: 'datum.changePercent < 0',
    gt3: 'datum.changePercent > 0.03',
    gt5: 'datum.changePercent > 0.05',
    main: "datum.board === 'main'",
    chinext: "datum.board === 'chinext'",
    star: "datum.board === 'star'",
    bse: "datum.board === 'bse'",
    on: 'datum.listed',
  }
  const keys = Object.keys(hit)
  return [
    // 16 个选项各一步加合计一步，在 transform 20 步的上限（transform-steps.ts）以内。
    ...keys.map((key) => ({ calculate: `${hit[key]} ? 1 : 0`, as: `n_${key}` })),
    { aggregate: keys.map((key) => ({ op: 'sum', field: `n_${key}`, as: key })) },
  ]
}
