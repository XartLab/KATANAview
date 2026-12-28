// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed } from '@katanaview/chart'
import type { Text } from '../../i18n/text'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import type { SourceFailure } from './source-health'
import type { CapabilityId, ReplayHistory, SourceInfo } from '@katanaview/market/wire/protocol'

// 数据源的形状（sources.ts 的静态数据源、service-sources.ts 经本机服务的数据源共用，分开放免得两个文件互相引）。

export type SourceState = SourceInfo['state']

export type DataSource = {
  id: string
  /** 这个数据源供数的交易所（一个连接可以供好几个）。 */
  venues: readonly string[]
  /** 名字、范围、说明：服务或数据源给的是数据（原样），我们自己的文字是描述符，渲染时取字（Worker 不翻译，见 docs/contributing/i18n.md）。 */
  name: Text
  scope: Text
  note: Text
  /** 服务报的这个数据源能不能用：ready 可用、needs_setup 还没配置、unavailable 现在不可用（连接窗的卡片据此写状态）。 */
  state: SourceState
  feed: () => Datafeed
  /** 数据的时钟（毫秒 epoch）：面板按它算「现在」（今天从几点起、最近 24 小时、多久以前）。实时数据源是墙上时间。 */
  now: () => number
  /** 是不是回放（不是实时行情）。 */
  replay: boolean
  /** 最早有数据的时刻（毫秒 epoch）：回放选的日期比它早时，从它开始。 */
  firstTime: number
  directory: () => Promise<{ instruments: Instrument[]; quotes: Map<string, Quote24h> }>
  /** 这些品种的实时 24 小时行情（照 TradingView 数据源的 subscribeQuotes）：订阅时先推一次现在的，之后有变化就推；返回取消订阅函数。 */
  subscribeQuotes: (
    refs: readonly string[],
    onQuotes: (quotes: ReadonlyMap<string, Quote24h>) => void,
    /** 行情中断（false）与恢复（true）：中断时订阅者要把上一次的价清掉，不拿旧价冒充当前价（Alpaca 自选轮询，#1995）。 */
    onStatus?: (live: boolean, message?: string) => void,
  ) => () => void
  /** 缺哪项数据、为什么（经本机服务的数据源按服务的能力声明填；没写的没有这个说法）。面板的空态文案后面追加它。 */
  missing?: Partial<Record<CapabilityId, string>>
  /** 服务到交易所的行情连接断了（服务的能力声明里行情类能力报 disconnected）时的原因；本机链路好好的也算断开（#744）。 */
  offline?: string
  /** 这个源上最近一次真实请求失败了（比如币安的 HTTP 451）而且之后没成功过：能力声明可用，请求却不行。连接的行情灯据此变成「出错」。 */
  failure?: SourceFailure
  /** 能不能给复权的 K 线（服务的 bars 能力里声明了 adjust，#460）；不能的图表不出复权开关。 */
  adjust?: boolean
  /** 服务的 bars 能力里声明的原生 K 线周期（不含合成的）；声明「任何周期」或没声明是 undefined。图表据此在图上标「由 1m 合成」。 */
  nativeBars?: readonly string[]
  /** 回放里各类产品的逐笔能取多久、取不到时按 K 线估算用的最细周期（#394）；没写就是逐笔全程都有。 */
  replayHistory?: readonly ReplayHistory[]
}
