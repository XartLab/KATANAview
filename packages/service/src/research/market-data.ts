// SPDX-License-Identifier: AGPL-3.0-only
import type { ServedSource } from '@katanaview/market/wire/source'

// 研究工作流取行情的两个口（#2170）：一个品种集合要跑脚本，得先知道集合里有谁（universe），再取每个成员的 K 线（bars）。
// 数据源里有现成的两条路：品种目录 + K 线（任何数据源都有，逐只问），和 A 股的全市场日线存档（本机一次读完，day-bars.ts）。
// 存档由 A 股数据源挂在它的数据源对象上（ResearchSource.dailyArchive）；没挂的（测试车道的模拟源）走目录与 K 线，行为一样、只是慢。
// 这个文件只放形状，不碰网络与文件，方便 scan-set.ts 与数据源各自实现。

/** 一根日线（或扫描用的别的周期）。amount 是成交额（元），数据源没给是 null；写进表里是「—」并说明原因，不拿成交量乘价格去凑。 */
export type ScanBar = {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  amount: number | null
}

/** 品种类型：股票或基金（ETF）。事实来源是品种目录的 kind；没查到就不知道，不猜。 */
export type ScanAsset = 'stock' | 'fund'

export type ScanMember = { symbol: string; name: string | null; asset?: ScanAsset }

export type ArchiveFailure = {
  ok: false
  /**
   * no_day：这一天没有存档；not_in_archive：存档里没有这只票（ETF、指数、当天停牌没行情）；
   * invalid_bar：目标日有存档，但目标日的 K 线不可用（开高低收缺失或不是正数）；empty：存档还是空的。
   */
  error: 'no_day' | 'not_in_archive' | 'invalid_bar' | 'empty'
  message: string
}

/** 全市场日线存档的读口（day-bars.ts 的矩阵）：不复权价、昨收是交易所口径。 */
export type DailyArchive = {
  /** 那天（不写是存下的最新一天）有行情的全部股票；取不到的日子写原因。 */
  universe(asOf: string | null): Promise<{ ok: true; asOf: string; members: ScanMember[] } | ArchiveFailure>
  /**
   * 这只票到 asOf（含）为止最近 limit 个存下的交易日。窗口里某天没存档、或这只票那天没行情，那天不在返回里（不插值），
   * gaps 写缺了几天，页面写出来。asOf 那一天本身没有这只票的行情是 not_in_archive。
   */
  bars(
    symbol: string,
    asOf: string | null,
    limit: number,
  ): Promise<{ ok: true; asOf: string; bars: ScanBar[]; prevClose: number | null; gaps: number } | ArchiveFailure>
}

/** 带存档读口的数据源对象：服务这一侧的约定，不进线上协议（线上约定不动）。 */
export type ResearchSource = ServedSource & { dailyArchive?: DailyArchive }
