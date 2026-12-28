// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { BUNDLED_SOURCES } from '@katanaview/pine-wasm'

// 自带的 20 个 Pine 指标（上游原创，GPL-3.0-only，见 packages/pine-wasm/README.md）在指标库里的名字、一句话说明与说明（#2151）。
// 源码来自 @katanaview/pine-wasm 的 BUNDLED_SOURCES（同步取，不等 wasm）；这里是中文源文，英文在 en.po（照上游原文）。
// 名字后面写「Pine」：同一个指标我们已有 JS 内置版时两个并存（见 indicators.ts），靠它区分。
// ref 是 `pine-<上游 id>`；id 与上游的一致由 pine-bundled.test.ts 对着 wasm 交回的清单查。

export type PineBundledInfo = {
  /** 上游自带指标的 id（文件名）。 */
  id: string
  ref: string
  overlay: boolean
  readonly title: () => string
  readonly summary: () => string
  readonly description: () => string
}

const info = (
  id: string,
  overlay: boolean,
  title: () => string,
  summary: () => string,
  description: () => string,
): PineBundledInfo => ({ id, ref: `pine-${id}`, overlay, title, summary, description })

export const PINE_BUNDLED: readonly PineBundledInfo[] = [
  info(
    'ichimoku-cloud',
    true,
    () => i18n._({ id: 'study.pine-ichimoku-cloud.title', message: '一目均衡表（Pine）' }),
    () =>
      i18n._({ id: 'study.pine-ichimoku-cloud.summary', message: '转换线、基准线与向前平移的云，勾出趋势的轮廓。' }),
    () =>
      i18n._({
        id: 'study.pine-ichimoku-cloud.description',
        message:
          '一目均衡表画出转换线、基准线，以及两条前移的先行带之间的云。价格在云上方偏多，在云下方偏空，在云里表示方向不明。不画迟行线。',
      }),
  ),
  info(
    'parabolic-sar',
    true,
    () => i18n._({ id: 'study.pine-parabolic-sar.title', message: '抛物线转向 SAR（Pine）' }),
    () => i18n._({ id: 'study.pine-parabolic-sar.summary', message: '加速追赶价格的跟踪止损。' }),
    () =>
      i18n._({
        id: 'study.pine-parabolic-sar.description',
        message:
          '威尔德的抛物线停损反转指标：上升趋势中在 K 线下方画点，下降趋势中在上方画点，趋势走得越久点追得越快。点换到另一侧就是反转信号。',
      }),
  ),
  info(
    'donchian-channels',
    true,
    () => i18n._({ id: 'study.pine-donchian-channels.title', message: '唐奇安通道（Pine）' }),
    () => i18n._({ id: 'study.pine-donchian-channels.summary', message: '最近 N 根的最高价与最低价。' }),
    () =>
      i18n._({
        id: 'study.pine-donchian-channels.description',
        message: '画出一段窗口内的最高价、最低价和它们的中线。收盘价越过通道边界就是突破，这是经典海龟系统的入场规则。',
      }),
  ),
  info(
    'keltner-channels',
    true,
    () => i18n._({ id: 'study.pine-keltner-channels.title', message: '肯特纳通道（Pine）' }),
    () => i18n._({ id: 'study.pine-keltner-channels.summary', message: '指数均线加上若干倍 ATR 的上下轨。' }),
    () =>
      i18n._({
        id: 'study.pine-keltner-channels.description',
        message:
          '以均线为中轴、按平均真实波幅定上下轨，通道随波动变宽变窄。收盘价在通道外说明走势强；通道又窄又平说明在震荡。',
      }),
  ),
  info(
    'vwap',
    true,
    () => i18n._({ id: 'study.pine-vwap.title', message: '成交量加权平均价 VWAP（Pine）' }),
    () => i18n._({ id: 'study.pine-vwap.summary', message: '每天重新开始的成交量加权均价，带上下轨。' }),
    () =>
      i18n._({
        id: 'study.pine-vwap.description',
        message:
          '自当天开盘起按成交量加权的平均价，上下轨是成交量加权标准差的若干倍。常被当作当日的公允价。需要成交量。',
      }),
  ),
  info(
    'moving-average-ribbon',
    true,
    () => i18n._({ id: 'study.pine-moving-average-ribbon.title', message: '均线带（Pine）' }),
    () => i18n._({ id: 'study.pine-moving-average-ribbon.summary', message: '六条长度依次增加的均线。' }),
    () =>
      i18n._({
        id: 'study.pine-moving-average-ribbon.description',
        message:
          '六条均线（SMA、EMA、WMA 或 HMA），从第一条的长度起按等差递增。均线带散开说明趋势强，缠在一起说明震荡，趋势反转时线的先后次序也会翻过来。',
      }),
  ),
  info(
    'williams-fractals',
    true,
    () => i18n._({ id: 'study.pine-williams-fractals.title', message: '威廉分形（Pine）' }),
    () => i18n._({ id: 'study.pine-williams-fractals.summary', message: '标出两侧 K 线确认过的波段高点与低点。' }),
    () =>
      i18n._({
        id: 'study.pine-williams-fractals.description',
        message:
          '分形是指某根 K 线的最高价（或最低价）比它两侧的 K 线都高（低）。两侧的 K 线收完才确认，标记画回这一根上。分形常被当作支撑、阻力与止损位。',
      }),
  ),
  info(
    'linear-regression-bands',
    true,
    () => i18n._({ id: 'study.pine-linear-regression-bands.title', message: '线性回归通道（Pine）' }),
    () =>
      i18n._({ id: 'study.pine-linear-regression-bands.summary', message: '最近收盘价的最小二乘线，带标准差通道。' }),
    () =>
      i18n._({
        id: 'study.pine-linear-regression-bands.description',
        message:
          '对最近 N 根收盘价拟合一条直线，在它上下各画若干倍标准差的通道。斜率是趋势，通道显示价格偏离趋势有多远。',
      }),
  ),
  info(
    'macd',
    false,
    () => i18n._({ id: 'study.pine-macd.title', message: '平滑异同移动平均线 MACD（Pine）' }),
    () => i18n._({ id: 'study.pine-macd.summary', message: '快慢线之差，带信号线与柱状图。' }),
    () =>
      i18n._({
        id: 'study.pine-macd.description',
        message:
          '快、慢两条指数均线之差，加上这个差的信号线和两者之间的柱状图。动量增强时柱子颜色更深。MACD 线上穿信号线是经典的触发信号。',
      }),
  ),
  info(
    'stochastic',
    false,
    () => i18n._({ id: 'study.pine-stochastic.title', message: '随机指标 Stochastic（Pine）' }),
    () => i18n._({ id: 'study.pine-stochastic.summary', message: '收盘价在近期区间里的位置，0 到 100。' }),
    () =>
      i18n._({
        id: 'study.pine-stochastic.description',
        message: '把收盘价与最近 N 根的高低区间相比，平滑成 %K 与 %D。高于上沿是超买，低于下沿是超卖。',
      }),
  ),
  info(
    'stochastic-rsi',
    false,
    () => i18n._({ id: 'study.pine-stochastic-rsi.title', message: '随机相对强弱指数 StochRSI（Pine）' }),
    () => i18n._({ id: 'study.pine-stochastic-rsi.summary', message: '把随机指标的公式用在 RSI 上。' }),
    () =>
      i18n._({
        id: 'study.pine-stochastic-rsi.description',
        message: '对 RSI 而不是价格做随机指标。它比 RSI 本身更常走到区间两端，所以转折来得更早，假信号也更多。',
      }),
  ),
  info(
    'cci',
    false,
    () => i18n._({ id: 'study.pine-cci.title', message: '顺势指标 CCI（Pine）' }),
    () => i18n._({ id: 'study.pine-cci.summary', message: '典型价格偏离均值的程度。' }),
    () =>
      i18n._({
        id: 'study.pine-cci.description',
        message: '用平均偏差作单位，衡量典型价格离它的移动平均有多远。读数超过 +100 或低于 -100 说明走势异常强。',
      }),
  ),
  info(
    'williams-r',
    false,
    () => i18n._({ id: 'study.pine-williams-r.title', message: '威廉指标 %R（Pine）' }),
    () => i18n._({ id: 'study.pine-williams-r.summary', message: '收盘价低于近期高点的距离，0 到 -100。' }),
    () =>
      i18n._({
        id: 'study.pine-williams-r.description',
        message: '显示收盘价相对最近 N 根最高价的位置。高于 -20 是超买，低于 -80 是超卖。它就是上下颠倒的随机指标。',
      }),
  ),
  info(
    'adx-dmi',
    false,
    () => i18n._({ id: 'study.pine-adx-dmi.title', message: '平均趋向指数 ADX / DMI（Pine）' }),
    () => i18n._({ id: 'study.pine-adx-dmi.summary', message: '趋势强度（ADX）与 +DI、-DI 方向线。' }),
    () =>
      i18n._({
        id: 'study.pine-adx-dmi.description',
        message: 'ADX 衡量趋势有多强，不管方向：高于约 25 就是有趋势。+DI 在 -DI 之上表示趋势向上，反过来表示向下。',
      }),
  ),
  info(
    'aroon',
    false,
    () => i18n._({ id: 'study.pine-aroon.title', message: '阿隆指标 Aroon（Pine）' }),
    () => i18n._({ id: 'study.pine-aroon.summary', message: '最高价与最低价离现在有多久。' }),
    () =>
      i18n._({
        id: 'study.pine-aroon.description',
        message:
          '阿隆上线与阿隆下线都在 0 到 100 之间，表示最高价、最低价是多少根之前出现的。阿隆上线强、下线弱就是上升趋势。',
      }),
  ),
  info(
    'atr',
    false,
    () => i18n._({ id: 'study.pine-atr.title', message: '平均真实波幅 ATR（Pine）' }),
    () => i18n._({ id: 'study.pine-atr.summary', message: '平均真实波幅：含跳空在内的典型 K 线幅度。' }),
    () =>
      i18n._({
        id: 'study.pine-atr.description',
        message: '威尔德的平均真实波幅，可以按价格单位或收盘价的百分比显示。它衡量波动而不是方向，常用来定止损和仓位。',
      }),
  ),
  info(
    'obv',
    false,
    () => i18n._({ id: 'study.pine-obv.title', message: '能量潮 OBV（Pine）' }),
    () => i18n._({ id: 'study.pine-obv.summary', message: '带符号成交量的累计值。' }),
    () =>
      i18n._({
        id: 'study.pine-obv.description',
        message:
          '收涨时加上这根的成交量，收跌时减去，再对累计值取移动平均作信号线。价格横盘而 OBV 上升，说明可能在吸筹。',
      }),
  ),
  info(
    'money-flow-index',
    false,
    () => i18n._({ id: 'study.pine-money-flow-index.title', message: '资金流量指标 MFI（Pine）' }),
    () => i18n._({ id: 'study.pine-money-flow-index.summary', message: '按成交量加权的 RSI，0 到 100。' }),
    () =>
      i18n._({
        id: 'study.pine-money-flow-index.description',
        message:
          '跟 RSI 类似，但用典型价格乘成交量来算。高于 80 超买，低于 20 超卖；价格创新高而 MFI 没有跟上就是背离。需要成交量。',
      }),
  ),
  info(
    'chaikin-money-flow',
    false,
    () => i18n._({ id: 'study.pine-chaikin-money-flow.title', message: '蔡金资金流量 CMF（Pine）' }),
    () => i18n._({ id: 'study.pine-chaikin-money-flow.summary', message: 'N 根内买卖压力，-1 到 +1。' }),
    () =>
      i18n._({
        id: 'study.pine-chaikin-money-flow.description',
        message: '按收盘价在这根区间里的位置给成交量加权，再对 N 根求和。高于零说明收盘偏向高点（买压）。需要成交量。',
      }),
  ),
  info(
    'awesome-oscillator',
    false,
    () => i18n._({ id: 'study.pine-awesome-oscillator.title', message: '动量震荡指标 AO（Pine）' }),
    () => i18n._({ id: 'study.pine-awesome-oscillator.summary', message: 'K 线中点的快均线减慢均线。' }),
    () =>
      i18n._({
        id: 'study.pine-awesome-oscillator.description',
        message: '比尔·威廉姆斯的柱状图：中点的 5 周期均值减去 34 周期均值。绿柱在升、红柱在降；穿越零轴是动量转换。',
      }),
  ),
]

/** 图层的 ref 是自带指标（`pine-<id>`）时给它的源码，不是的是 undefined。 */
export function bundledPineSource(ref: string): string | undefined {
  return ref.startsWith('pine-') ? BUNDLED_SOURCES[ref.slice('pine-'.length)] : undefined
}
