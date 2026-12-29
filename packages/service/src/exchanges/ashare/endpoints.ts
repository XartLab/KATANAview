// SPDX-License-Identifier: AGPL-3.0-only
// 上游地址的类型单独放一个文件：e2e 与假上游（dev/fake-ashare.ts）只要这个类型，不该为它把取数的实现（含日序列、日线存档）都拉进应用的编译范围。

/** 上游地址（开发入口与测试指向本机的假上游）。 */
export type AshareEndpoints = {
  tencentKline: readonly string[]
  tencentQuote: string
  eastmoneyKline: string
  /** 新浪 K 线（sina-bars.ts）。 */
  sinaKline: string
  /** 东方财富 push2ex（涨停四池）的根地址。 */
  eastmoneyTopic: string
  /** 板块排行（tencent-boards.ts）。 */
  tencentBoards: string
  /** 一个板块的成分（tencent-boards.ts）。 */
  tencentBoardMembers: string
  /** 板块日线（board-days.ts）。 */
  tencentBoardKline: string
  /** 东方财富 ulist.np（三个综指的涨跌家数）。 */
  eastmoneyUlist: string
  tdxPackage: string
  /** 东方财富 datacenter-web（龙虎榜）。 */
  eastmoneyDatacenter: string
  /** 新浪复权因子的根地址（{根}/sh600519/hfq.js）。 */
  sinaFactor: string
  /** 东方财富基金资料（{根}/fhsp_510500.html，ETF 的分红与拆分折算）。 */
  eastmoneyFund: string
  /** 同花顺涨停揭秘的涨停池。 */
  thsLimitUp: string
  /** 同花顺热榜。 */
  thsHot: string
  /** 新浪资金流向的接口前缀（{前缀}.ssl_bkzj_bk）。 */
  sinaMoneyflow: string
  /** 金十数据首页的最新快讯。 */
  jin10News: string
  /** 财联社电报。 */
  clsNews: string
  /** 东方财富 7×24 快讯。 */
  eastmoneyNews: string
  /** 新浪行情（外盘、全球指数、国内期货主连）的接口前缀（{前缀}{代码,代码}）。 */
  sinaQuote: string
  /** 新浪国内期货日线。 */
  sinaFuturesKline: string
  /** 中金所会员持仓 CSV 的根地址。 */
  cffex: string
  /** 巨潮资讯公告查询。 */
  cninfo: string
  /** 新浪板块成分（Market_Center.getHQNodeData）。 */
  sinaMembers: string
  /** 东方财富 F10 的数据中心（财务报表，datacenter.eastmoney.com/securities）。 */
  eastmoneyF10: string
}
