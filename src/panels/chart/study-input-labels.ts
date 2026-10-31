// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'

// 图表包指标的输入标签、下拉选项、线名与图例短名（#1544，规格 #1537 第 6 条）。图表包的指标定义里只有英文默认，宿主经 `localization.labels` 按 id 给文字：
// `study.<指标>.input.<键>`、`study.<指标>.input.<键>.option.<值>`、`study.<指标>.plot.<键>`、`study.<指标>.short`（chart-labels.ts 转到这里）。
// 中文是源文（从包里搬来），英文在 en.po。这个文件会被浏览器测试在 Node 里直接引入，所以不用宏，写 `i18n._({ id, message })`；
// id 一律字符串字面量（抽取器读不出变量）。线名里随参数变的数用 ICU 占位符（顾比均线组 `短期 {n}`），包随 id 交来 values（Plot.titleValues），这里原样交给 `i18n._`。
// study-input-labels.test.ts 查：包里每个已改成英文的输入标签与下拉选项，这里都有一条。

type Values = Readonly<Record<string, string | number>>

const STUDY_LABELS: Readonly<Record<string, (values?: Values) => string>> = {
  'study.absorption.input.dominance': () =>
    i18n._({ id: 'study.absorption.input.dominance', message: '单边占比（|Delta| ÷ 成交量）' }),
  'study.absorption.input.period': () => i18n._({ id: 'study.absorption.input.period', message: '比较的前几根' }),
  'study.absorption.input.progress': () =>
    i18n._({ id: 'study.absorption.input.progress', message: '价格推进上限（占均振幅的倍数）' }),
  'study.absorption.input.volumeFactor': () =>
    i18n._({ id: 'study.absorption.input.volumeFactor', message: '成交量至少是均量的几倍' }),
  'study.absorption.short': () => i18n._({ id: 'study.absorption.short', message: '吸收' }),
  'study.adaptive-rsi-ma.input.priceSmooth': () =>
    i18n._({ id: 'study.adaptive-rsi-ma.input.priceSmooth', message: '价格平滑（0 不平滑）' }),
  'study.adaptive-rsi-ma.input.rsiLength': () =>
    i18n._({ id: 'study.adaptive-rsi-ma.input.rsiLength', message: 'RSI 周期' }),
  'study.adaptive-rsi-ma.input.rsiSmooth': () =>
    i18n._({ id: 'study.adaptive-rsi-ma.input.rsiSmooth', message: 'RSI 平滑（0 不平滑）' }),
  'study.adaptive-rsi-ma.input.scale': () => i18n._({ id: 'study.adaptive-rsi-ma.input.scale', message: '缩放' }),
  'study.adaptive-rsi-ma.input.source': () => i18n._({ id: 'study.adaptive-rsi-ma.input.source', message: '来源' }),
  'study.adx.input.length': () => i18n._({ id: 'study.adx.input.length', message: 'DI 长度' }),
  'study.adx.input.smoothing': () => i18n._({ id: 'study.adx.input.smoothing', message: 'ADX 平滑' }),
  'study.ama.input.fast': () => i18n._({ id: 'study.ama.input.fast', message: '快常数' }),
  'study.ama.input.length': () => i18n._({ id: 'study.ama.input.length', message: '周期' }),
  'study.ama.input.slow': () => i18n._({ id: 'study.ama.input.slow', message: '慢常数' }),
  'study.ama.input.source': () => i18n._({ id: 'study.ama.input.source', message: '来源' }),
  'study.atr.plot.smoothingLower': (values) =>
    i18n._({ id: 'study.atr.plot.smoothingLower', message: '布林下轨', values }),
  'study.atr.plot.smoothingUpper': (values) =>
    i18n._({ id: 'study.atr.plot.smoothingUpper', message: '布林上轨', values }),
  'study.bars-pattern.input.color': () => i18n._({ id: 'study.bars-pattern.input.color', message: '涂色' }),
  'study.bars-pattern.input.direction': () => i18n._({ id: 'study.bars-pattern.input.direction', message: '方向' }),
  'study.bars-pattern.input.direction.option.bear': () =>
    i18n._({ id: 'study.bars-pattern.input.direction.option.bear', message: '阴线（收 < 开）' }),
  'study.bars-pattern.input.direction.option.bull': () =>
    i18n._({ id: 'study.bars-pattern.input.direction.option.bull', message: '阳线（收 > 开）' }),
  'study.bars-pattern.input.direction.option.dodge': () =>
    i18n._({ id: 'study.bars-pattern.input.direction.option.dodge', message: '十字（收 = 开）' }),
  'study.bars-pattern.input.direction.option.off': () =>
    i18n._({ id: 'study.bars-pattern.input.direction.option.off', message: '不限' }),
  'study.bars-pattern.input.location': () =>
    i18n._({ id: 'study.bars-pattern.input.location', message: '最大量价位在' }),
  'study.bars-pattern.input.location.option.body': () =>
    i18n._({ id: 'study.bars-pattern.input.location.option.body', message: '实体' }),
  'study.bars-pattern.input.location.option.lower': () =>
    i18n._({ id: 'study.bars-pattern.input.location.option.lower', message: '下影线' }),
  'study.bars-pattern.input.location.option.off': () =>
    i18n._({ id: 'study.bars-pattern.input.location.option.off', message: '不限' }),
  'study.bars-pattern.input.location.option.upper': () =>
    i18n._({ id: 'study.bars-pattern.input.location.option.upper', message: '上影线' }),
  'study.bars-pattern.input.maxBody': () =>
    i18n._({ id: 'study.bars-pattern.input.maxBody', message: '最大实体高度（最小价位数）（值）' }),
  'study.bars-pattern.input.maxBodyOn': () =>
    i18n._({ id: 'study.bars-pattern.input.maxBodyOn', message: '最大实体高度（最小价位数）' }),
  'study.bars-pattern.input.maxBuy': () =>
    i18n._({ id: 'study.bars-pattern.input.maxBuy', message: '最大主动买（Ask）（值）' }),
  'study.bars-pattern.input.maxBuyOn': () =>
    i18n._({ id: 'study.bars-pattern.input.maxBuyOn', message: '最大主动买（Ask）' }),
  'study.bars-pattern.input.maxDelta': () =>
    i18n._({ id: 'study.bars-pattern.input.maxDelta', message: '最大 Delta（值）' }),
  'study.bars-pattern.input.maxDeltaOn': () =>
    i18n._({ id: 'study.bars-pattern.input.maxDeltaOn', message: '最大 Delta' }),
  'study.bars-pattern.input.maxHeight': () =>
    i18n._({ id: 'study.bars-pattern.input.maxHeight', message: '最大整根高度（最小价位数）（值）' }),
  'study.bars-pattern.input.maxHeightOn': () =>
    i18n._({ id: 'study.bars-pattern.input.maxHeightOn', message: '最大整根高度（最小价位数）' }),
  'study.bars-pattern.input.maxSell': () =>
    i18n._({ id: 'study.bars-pattern.input.maxSell', message: '最大主动卖（Bid）（值）' }),
  'study.bars-pattern.input.maxSellOn': () =>
    i18n._({ id: 'study.bars-pattern.input.maxSellOn', message: '最大主动卖（Bid）' }),
  'study.bars-pattern.input.maxTrades': () =>
    i18n._({ id: 'study.bars-pattern.input.maxTrades', message: '最大笔数（值）' }),
  'study.bars-pattern.input.maxTradesOn': () =>
    i18n._({ id: 'study.bars-pattern.input.maxTradesOn', message: '最大笔数' }),
  'study.bars-pattern.input.maxVolume': () =>
    i18n._({ id: 'study.bars-pattern.input.maxVolume', message: '最大成交量（值）' }),
  'study.bars-pattern.input.maxVolumeOn': () =>
    i18n._({ id: 'study.bars-pattern.input.maxVolumeOn', message: '最大成交量' }),
  'study.bars-pattern.input.maxWick': () =>
    i18n._({ id: 'study.bars-pattern.input.maxWick', message: '较长影线最大高度（最小价位数）（值）' }),
  'study.bars-pattern.input.maxWickOn': () =>
    i18n._({ id: 'study.bars-pattern.input.maxWickOn', message: '较长影线最大高度（最小价位数）' }),
  'study.bars-pattern.input.minBody': () =>
    i18n._({ id: 'study.bars-pattern.input.minBody', message: '最小实体高度（最小价位数）（值）' }),
  'study.bars-pattern.input.minBodyOn': () =>
    i18n._({ id: 'study.bars-pattern.input.minBodyOn', message: '最小实体高度（最小价位数）' }),
  'study.bars-pattern.input.minBuy': () =>
    i18n._({ id: 'study.bars-pattern.input.minBuy', message: '最小主动买（Ask）（值）' }),
  'study.bars-pattern.input.minBuyOn': () =>
    i18n._({ id: 'study.bars-pattern.input.minBuyOn', message: '最小主动买（Ask）' }),
  'study.bars-pattern.input.minDelta': () =>
    i18n._({ id: 'study.bars-pattern.input.minDelta', message: '最小 Delta（值）' }),
  'study.bars-pattern.input.minDeltaOn': () =>
    i18n._({ id: 'study.bars-pattern.input.minDeltaOn', message: '最小 Delta' }),
  'study.bars-pattern.input.minHeight': () =>
    i18n._({ id: 'study.bars-pattern.input.minHeight', message: '最小整根高度（最小价位数）（值）' }),
  'study.bars-pattern.input.minHeightOn': () =>
    i18n._({ id: 'study.bars-pattern.input.minHeightOn', message: '最小整根高度（最小价位数）' }),
  'study.bars-pattern.input.minSell': () =>
    i18n._({ id: 'study.bars-pattern.input.minSell', message: '最小主动卖（Bid）（值）' }),
  'study.bars-pattern.input.minSellOn': () =>
    i18n._({ id: 'study.bars-pattern.input.minSellOn', message: '最小主动卖（Bid）' }),
  'study.bars-pattern.input.minTrades': () =>
    i18n._({ id: 'study.bars-pattern.input.minTrades', message: '最小笔数（值）' }),
  'study.bars-pattern.input.minTradesOn': () =>
    i18n._({ id: 'study.bars-pattern.input.minTradesOn', message: '最小笔数' }),
  'study.bars-pattern.input.minVolume': () =>
    i18n._({ id: 'study.bars-pattern.input.minVolume', message: '最小成交量（值）' }),
  'study.bars-pattern.input.minVolumeOn': () =>
    i18n._({ id: 'study.bars-pattern.input.minVolumeOn', message: '最小成交量' }),
  'study.bars-pattern.input.minWick': () =>
    i18n._({ id: 'study.bars-pattern.input.minWick', message: '较长影线最小高度（最小价位数）（值）' }),
  'study.bars-pattern.input.minWickOn': () =>
    i18n._({ id: 'study.bars-pattern.input.minWickOn', message: '较长影线最小高度（最小价位数）' }),
  'study.bars-pattern.input.moreThanSma': () =>
    i18n._({ id: 'study.bars-pattern.input.moreThanSma', message: '比前 N 根的量均线大（N）（值）' }),
  'study.bars-pattern.input.moreThanSmaOn': () =>
    i18n._({ id: 'study.bars-pattern.input.moreThanSmaOn', message: '比前 N 根的量均线大（N）' }),
  'study.bars-pattern.input.moreThanSum': () =>
    i18n._({ id: 'study.bars-pattern.input.moreThanSum', message: '比前 N 根的量之和大（N）（值）' }),
  'study.bars-pattern.input.moreThanSumOn': () =>
    i18n._({ id: 'study.bars-pattern.input.moreThanSumOn', message: '比前 N 根的量之和大（N）' }),
  'study.big-trades.input.buyColor': () => i18n._({ id: 'study.big-trades.input.buyColor', message: '买方颜色' }),
  'study.big-trades.input.labels': () => i18n._({ id: 'study.big-trades.input.labels', message: '气泡里写量' }),
  'study.big-trades.input.maxSize': () => i18n._({ id: 'study.big-trades.input.maxSize', message: '最大气泡直径' }),
  'study.big-trades.input.maxVolume': () =>
    i18n._({ id: 'study.big-trades.input.maxVolume', message: '最大量（0 = 不限）' }),
  'study.big-trades.input.minSize': () => i18n._({ id: 'study.big-trades.input.minSize', message: '最小气泡直径' }),
  'study.big-trades.input.minVolume': () =>
    i18n._({ id: 'study.big-trades.input.minVolume', message: '最小量（0 = 自动，平均量的 5 倍）' }),
  'study.big-trades.input.mode': () => i18n._({ id: 'study.big-trades.input.mode', message: '算法' }),
  'study.big-trades.input.mode.option.cumulative': () =>
    i18n._({ id: 'study.big-trades.input.mode.option.cumulative', message: '合并（买卖合在一起）' }),
  'study.big-trades.input.mode.option.separate': () =>
    i18n._({ id: 'study.big-trades.input.mode.option.separate', message: '分开（买卖各算一个）' }),
  'study.big-trades.input.sellColor': () => i18n._({ id: 'study.big-trades.input.sellColor', message: '卖方颜色' }),
  'study.big-trades.short': () => i18n._({ id: 'study.big-trades.short', message: '大单' }),
  'study.bill-williams-ma.input.length': () => i18n._({ id: 'study.bill-williams-ma.input.length', message: '长度' }),
  'study.bill-williams-ma.input.source': () => i18n._({ id: 'study.bill-williams-ma.input.source', message: '来源' }),
  'study.block-ma.input.multiplier1': () => i18n._({ id: 'study.block-ma.input.multiplier1', message: '倍数 1' }),
  'study.block-ma.input.multiplier2': () => i18n._({ id: 'study.block-ma.input.multiplier2', message: '倍数 2' }),
  'study.block-ma.input.period': () => i18n._({ id: 'study.block-ma.input.period', message: 'ATR 周期' }),
  'study.block-ma.plot.mid1': (values) => i18n._({ id: 'study.block-ma.plot.mid1', message: '第一条线', values }),
  'study.block-ma.plot.mid2': (values) => i18n._({ id: 'study.block-ma.plot.mid2', message: '第二条线', values }),
  'study.bollinger.input.offset': () => i18n._({ id: 'study.bollinger.input.offset', message: '位移' }),
  'study.bollinger.input.source': () => i18n._({ id: 'study.bollinger.input.source', message: '来源' }),
  'study.cci.input.smoothing': () => i18n._({ id: 'study.cci.input.smoothing', message: '平滑均线类型' }),
  'study.cci.input.smoothing.option.none': () => i18n._({ id: 'study.cci.input.smoothing.option.none', message: '无' }),
  'study.cci.input.smoothing.option.sma-bb': () =>
    i18n._({ id: 'study.cci.input.smoothing.option.sma-bb', message: 'SMA + 布林带' }),
  'study.cci.input.smoothingLength': () => i18n._({ id: 'study.cci.input.smoothingLength', message: '平滑长度' }),
  'study.cci.input.smoothingMult': () =>
    i18n._({ id: 'study.cci.input.smoothingMult', message: '平滑布林带标准差倍数' }),
  'study.cci.input.source': () => i18n._({ id: 'study.cci.input.source', message: '来源' }),
  'study.cci.plot.smoothingLower': (values) =>
    i18n._({ id: 'study.cci.plot.smoothingLower', message: '布林下轨', values }),
  'study.cci.plot.smoothingUpper': (values) =>
    i18n._({ id: 'study.cci.plot.smoothingUpper', message: '布林上轨', values }),
  'study.chandelier-exit.input.atrLength': () =>
    i18n._({ id: 'study.chandelier-exit.input.atrLength', message: 'ATR 长度' }),
  'study.chandelier-exit.input.length': () => i18n._({ id: 'study.chandelier-exit.input.length', message: '长度' }),
  'study.chandelier-exit.input.multiplier': () =>
    i18n._({ id: 'study.chandelier-exit.input.multiplier', message: 'ATR 倍数' }),
  'study.chandelier-exit.plot.long': (values) =>
    i18n._({ id: 'study.chandelier-exit.plot.long', message: '多头离场', values }),
  'study.chandelier-exit.plot.short': (values) =>
    i18n._({ id: 'study.chandelier-exit.plot.short', message: '空头离场', values }),
  'study.cluster-statistics.input.ask': () => i18n._({ id: 'study.cluster-statistics.input.ask', message: '行 · Ask' }),
  'study.cluster-statistics.input.bid': () => i18n._({ id: 'study.cluster-statistics.input.bid', message: '行 · Bid' }),
  'study.cluster-statistics.input.centerAlign': () =>
    i18n._({ id: 'study.cluster-statistics.input.centerAlign', message: '数字居中' }),
  'study.cluster-statistics.input.delta': () =>
    i18n._({ id: 'study.cluster-statistics.input.delta', message: '行 · Delta' }),
  'study.cluster-statistics.input.deltaChange': () =>
    i18n._({ id: 'study.cluster-statistics.input.deltaChange', message: '行 · Delta Change' }),
  'study.cluster-statistics.input.deltaVolume': () =>
    i18n._({ id: 'study.cluster-statistics.input.deltaVolume', message: '行 · Delta/Volume' }),
  'study.cluster-statistics.input.duration': () =>
    i18n._({ id: 'study.cluster-statistics.input.duration', message: '行 · Duration' }),
  'study.cluster-statistics.input.height': () =>
    i18n._({ id: 'study.cluster-statistics.input.height', message: '行 · Height' }),
  'study.cluster-statistics.input.hideHeaders': () =>
    i18n._({ id: 'study.cluster-statistics.input.hideHeaders', message: '隐藏行名（指着时显示）' }),
  'study.cluster-statistics.input.maxDelta': () =>
    i18n._({ id: 'study.cluster-statistics.input.maxDelta', message: '行 · Max.Delta' }),
  'study.cluster-statistics.input.minDelta': () =>
    i18n._({ id: 'study.cluster-statistics.input.minDelta', message: '行 · Min.Delta' }),
  'study.cluster-statistics.input.rowOrder': () =>
    i18n._({ id: 'study.cluster-statistics.input.rowOrder', message: '行的先后' }),
  'study.cluster-statistics.input.session': () =>
    i18n._({ id: 'study.cluster-statistics.input.session', message: '会话值清零' }),
  'study.cluster-statistics.input.session.option.custom': () =>
    i18n._({ id: 'study.cluster-statistics.input.session.option.custom', message: '自定会话开始' }),
  'study.cluster-statistics.input.session.option.default': () =>
    i18n._({ id: 'study.cluster-statistics.input.session.option.default', message: '每个会话（UTC 日）' }),
  'study.cluster-statistics.input.session.option.none': () =>
    i18n._({ id: 'study.cluster-statistics.input.session.option.none', message: '不清零' }),
  'study.cluster-statistics.input.sessionDelta': () =>
    i18n._({ id: 'study.cluster-statistics.input.sessionDelta', message: '行 · Session Delta' }),
  'study.cluster-statistics.input.sessionDeltaVolume': () =>
    i18n._({ id: 'study.cluster-statistics.input.sessionDeltaVolume', message: '行 · Session Delta/Volume' }),
  'study.cluster-statistics.input.sessionStart': () =>
    i18n._({ id: 'study.cluster-statistics.input.sessionStart', message: '自定会话开始（UTC 时）' }),
  'study.cluster-statistics.input.sessionVolume': () =>
    i18n._({ id: 'study.cluster-statistics.input.sessionVolume', message: '行 · Session Volume' }),
  'study.cluster-statistics.input.time': () =>
    i18n._({ id: 'study.cluster-statistics.input.time', message: '行 · Time' }),
  'study.cluster-statistics.input.trades': () =>
    i18n._({ id: 'study.cluster-statistics.input.trades', message: '行 · Trades' }),
  'study.cluster-statistics.input.visibleProportion': () =>
    i18n._({ id: 'study.cluster-statistics.input.visibleProportion', message: '深浅只按看得见的柱' }),
  'study.cluster-statistics.input.volume': () =>
    i18n._({ id: 'study.cluster-statistics.input.volume', message: '行 · Volume' }),
  'study.cluster-statistics.input.volumePerSecond': () =>
    i18n._({ id: 'study.cluster-statistics.input.volumePerSecond', message: '行 · Volume/sec' }),
  'study.cluster-statistics.short': () => i18n._({ id: 'study.cluster-statistics.short', message: '集群统计' }),
  'study.cumulative-daily-volume.input.color': () =>
    i18n._({ id: 'study.cumulative-daily-volume.input.color', message: '颜色' }),
  'study.cumulative-daily-volume.input.style': () =>
    i18n._({ id: 'study.cumulative-daily-volume.input.style', message: '画法' }),
  'study.cumulative-daily-volume.input.style.option.histogram': () =>
    i18n._({ id: 'study.cumulative-daily-volume.input.style.option.histogram', message: '柱状' }),
  'study.cumulative-daily-volume.input.style.option.line': () =>
    i18n._({ id: 'study.cumulative-daily-volume.input.style.option.line', message: '线' }),
  'study.cumulative-daily-volume.plot.volume': (values) =>
    i18n._({ id: 'study.cumulative-daily-volume.plot.volume', message: '成交量', values }),
  'study.cumulative-daily-volume.short': () =>
    i18n._({ id: 'study.cumulative-daily-volume.short', message: '日内累计量' }),
  'study.cvd.input.session.option.custom': () =>
    i18n._({ id: 'study.cvd.input.session.option.custom', message: '自定会话开始' }),
  'study.cvd.input.session.option.default': () =>
    i18n._({ id: 'study.cvd.input.session.option.default', message: '每个会话（UTC 日）' }),
  'study.cvd.input.session.option.none': () => i18n._({ id: 'study.cvd.input.session.option.none', message: '不清零' }),
  'study.cvd.input.sessionStart': () =>
    i18n._({ id: 'study.cvd.input.sessionStart', message: '自定会话开始（UTC 时）' }),
  'study.daily-lines.input.days': () =>
    i18n._({ id: 'study.daily-lines.input.days', message: '只算最近几天（0 是全部）' }),
  'study.daily-lines.input.doColor': () => i18n._({ id: 'study.daily-lines.input.doColor', message: 'DO 颜色' }),
  'study.daily-lines.input.doOn': () => i18n._({ id: 'study.daily-lines.input.doOn', message: 'DO 前日价位' }),
  'study.daily-lines.input.doStyle': () => i18n._({ id: 'study.daily-lines.input.doStyle', message: 'DO 线型' }),
  'study.daily-lines.input.doStyle.option.dashed': () =>
    i18n._({ id: 'study.daily-lines.input.doStyle.option.dashed', message: '虚线' }),
  'study.daily-lines.input.doStyle.option.dotted': () =>
    i18n._({ id: 'study.daily-lines.input.doStyle.option.dotted', message: '点线' }),
  'study.daily-lines.input.doStyle.option.solid': () =>
    i18n._({ id: 'study.daily-lines.input.doStyle.option.solid', message: '实线' }),
  'study.daily-lines.input.pdcColor': () => i18n._({ id: 'study.daily-lines.input.pdcColor', message: 'PDC 颜色' }),
  'study.daily-lines.input.pdcOn': () => i18n._({ id: 'study.daily-lines.input.pdcOn', message: 'PDC 前日价位' }),
  'study.daily-lines.input.pdcStyle': () => i18n._({ id: 'study.daily-lines.input.pdcStyle', message: 'PDC 线型' }),
  'study.daily-lines.input.pdcStyle.option.dashed': () =>
    i18n._({ id: 'study.daily-lines.input.pdcStyle.option.dashed', message: '虚线' }),
  'study.daily-lines.input.pdcStyle.option.dotted': () =>
    i18n._({ id: 'study.daily-lines.input.pdcStyle.option.dotted', message: '点线' }),
  'study.daily-lines.input.pdcStyle.option.solid': () =>
    i18n._({ id: 'study.daily-lines.input.pdcStyle.option.solid', message: '实线' }),
  'study.daily-lines.input.pdhColor': () => i18n._({ id: 'study.daily-lines.input.pdhColor', message: 'PDH 颜色' }),
  'study.daily-lines.input.pdhOn': () => i18n._({ id: 'study.daily-lines.input.pdhOn', message: 'PDH 前日价位' }),
  'study.daily-lines.input.pdhStyle': () => i18n._({ id: 'study.daily-lines.input.pdhStyle', message: 'PDH 线型' }),
  'study.daily-lines.input.pdhStyle.option.dashed': () =>
    i18n._({ id: 'study.daily-lines.input.pdhStyle.option.dashed', message: '虚线' }),
  'study.daily-lines.input.pdhStyle.option.dotted': () =>
    i18n._({ id: 'study.daily-lines.input.pdhStyle.option.dotted', message: '点线' }),
  'study.daily-lines.input.pdhStyle.option.solid': () =>
    i18n._({ id: 'study.daily-lines.input.pdhStyle.option.solid', message: '实线' }),
  'study.daily-lines.input.pdlColor': () => i18n._({ id: 'study.daily-lines.input.pdlColor', message: 'PDL 颜色' }),
  'study.daily-lines.input.pdlOn': () => i18n._({ id: 'study.daily-lines.input.pdlOn', message: 'PDL 前日价位' }),
  'study.daily-lines.input.pdlStyle': () => i18n._({ id: 'study.daily-lines.input.pdlStyle', message: 'PDL 线型' }),
  'study.daily-lines.input.pdlStyle.option.dashed': () =>
    i18n._({ id: 'study.daily-lines.input.pdlStyle.option.dashed', message: '虚线' }),
  'study.daily-lines.input.pdlStyle.option.dotted': () =>
    i18n._({ id: 'study.daily-lines.input.pdlStyle.option.dotted', message: '点线' }),
  'study.daily-lines.input.pdlStyle.option.solid': () =>
    i18n._({ id: 'study.daily-lines.input.pdlStyle.option.solid', message: '实线' }),
  'study.daily-lines.input.pwhColor': () => i18n._({ id: 'study.daily-lines.input.pwhColor', message: 'PWH 颜色' }),
  'study.daily-lines.input.pwhOn': () => i18n._({ id: 'study.daily-lines.input.pwhOn', message: 'PWH 前周价位' }),
  'study.daily-lines.input.pwhStyle': () => i18n._({ id: 'study.daily-lines.input.pwhStyle', message: 'PWH 线型' }),
  'study.daily-lines.input.pwhStyle.option.dashed': () =>
    i18n._({ id: 'study.daily-lines.input.pwhStyle.option.dashed', message: '虚线' }),
  'study.daily-lines.input.pwhStyle.option.dotted': () =>
    i18n._({ id: 'study.daily-lines.input.pwhStyle.option.dotted', message: '点线' }),
  'study.daily-lines.input.pwhStyle.option.solid': () =>
    i18n._({ id: 'study.daily-lines.input.pwhStyle.option.solid', message: '实线' }),
  'study.daily-lines.input.pwlColor': () => i18n._({ id: 'study.daily-lines.input.pwlColor', message: 'PWL 颜色' }),
  'study.daily-lines.input.pwlOn': () => i18n._({ id: 'study.daily-lines.input.pwlOn', message: 'PWL 前周价位' }),
  'study.daily-lines.input.pwlStyle': () => i18n._({ id: 'study.daily-lines.input.pwlStyle', message: 'PWL 线型' }),
  'study.daily-lines.input.pwlStyle.option.dashed': () =>
    i18n._({ id: 'study.daily-lines.input.pwlStyle.option.dashed', message: '虚线' }),
  'study.daily-lines.input.pwlStyle.option.dotted': () =>
    i18n._({ id: 'study.daily-lines.input.pwlStyle.option.dotted', message: '点线' }),
  'study.daily-lines.input.pwlStyle.option.solid': () =>
    i18n._({ id: 'study.daily-lines.input.pwlStyle.option.solid', message: '实线' }),
  'study.daily-lines.input.tillTouch': () =>
    i18n._({ id: 'study.daily-lines.input.tillTouch', message: '画到碰到为止' }),
  'study.delta-strength.input.max': () => i18n._({ id: 'study.delta-strength.input.max', message: '最大值（%）' }),
  'study.delta-strength.input.maxEnabled': () =>
    i18n._({ id: 'study.delta-strength.input.maxEnabled', message: '启用最大值' }),
  'study.delta-strength.input.min': () => i18n._({ id: 'study.delta-strength.input.min', message: '最小值（%）' }),
  'study.delta-strength.input.minEnabled': () =>
    i18n._({ id: 'study.delta-strength.input.minEnabled', message: '启用最小值' }),
  'study.delta-strength.input.negFilter': () =>
    i18n._({ id: 'study.delta-strength.input.negFilter', message: '负 Delta 的 K 线方向' }),
  'study.delta-strength.input.negFilter.option.all': () =>
    i18n._({ id: 'study.delta-strength.input.negFilter.option.all', message: '任意' }),
  'study.delta-strength.input.negFilter.option.bear': () =>
    i18n._({ id: 'study.delta-strength.input.negFilter.option.bear', message: '看跌' }),
  'study.delta-strength.input.negFilter.option.bull': () =>
    i18n._({ id: 'study.delta-strength.input.negFilter.option.bull', message: '看涨' }),
  'study.delta-strength.input.posFilter': () =>
    i18n._({ id: 'study.delta-strength.input.posFilter', message: '正 Delta 的 K 线方向' }),
  'study.delta-strength.input.posFilter.option.all': () =>
    i18n._({ id: 'study.delta-strength.input.posFilter.option.all', message: '任意' }),
  'study.delta-strength.input.posFilter.option.bear': () =>
    i18n._({ id: 'study.delta-strength.input.posFilter.option.bear', message: '看跌' }),
  'study.delta-strength.input.posFilter.option.bull': () =>
    i18n._({ id: 'study.delta-strength.input.posFilter.option.bull', message: '看涨' }),
  'study.delta-strength.short': () => i18n._({ id: 'study.delta-strength.short', message: 'Delta 强度' }),
  'study.delta-turnaround.input.down': () => i18n._({ id: 'study.delta-turnaround.input.down', message: '向下信号' }),
  'study.delta-turnaround.input.up': () => i18n._({ id: 'study.delta-turnaround.input.up', message: '向上信号' }),
  'study.delta-turnaround.short': () => i18n._({ id: 'study.delta-turnaround.short', message: 'Delta 反转' }),
  'study.dynamic-levels.input.area': () =>
    i18n._({ id: 'study.dynamic-levels.input.area', message: '价值区比例（%）' }),
  'study.dynamic-levels.input.days': () =>
    i18n._({ id: 'study.dynamic-levels.input.days', message: '只算最近几天（0 是全部）' }),
  'study.dynamic-levels.input.period': () => i18n._({ id: 'study.dynamic-levels.input.period', message: '时段' }),
  'study.dynamic-levels.input.period.option.all': () =>
    i18n._({ id: 'study.dynamic-levels.input.period.option.all', message: '全部' }),
  'study.dynamic-levels.input.period.option.day': () =>
    i18n._({ id: 'study.dynamic-levels.input.period.option.day', message: '每日' }),
  'study.dynamic-levels.input.period.option.h1': () =>
    i18n._({ id: 'study.dynamic-levels.input.period.option.h1', message: '每小时' }),
  'study.dynamic-levels.input.period.option.h4': () =>
    i18n._({ id: 'study.dynamic-levels.input.period.option.h4', message: '每 4 小时' }),
  'study.dynamic-levels.input.period.option.month': () =>
    i18n._({ id: 'study.dynamic-levels.input.period.option.month', message: '每月' }),
  'study.dynamic-levels.input.period.option.week': () =>
    i18n._({ id: 'study.dynamic-levels.input.period.option.week', message: '每周' }),
  'study.dynamic-levels.input.type': () => i18n._({ id: 'study.dynamic-levels.input.type', message: '算法' }),
  'study.dynamic-levels.input.type.option.ask': () =>
    i18n._({ id: 'study.dynamic-levels.input.type.option.ask', message: 'Ask（主动买）' }),
  'study.dynamic-levels.input.type.option.bid': () =>
    i18n._({ id: 'study.dynamic-levels.input.type.option.bid', message: 'Bid（主动卖）' }),
  'study.dynamic-levels.input.type.option.ticks': () =>
    i18n._({ id: 'study.dynamic-levels.input.type.option.ticks', message: '笔数' }),
  'study.dynamic-levels.input.type.option.volume': () =>
    i18n._({ id: 'study.dynamic-levels.input.type.option.volume', message: '成交量' }),
  'study.dynamic-levels.short': () => i18n._({ id: 'study.dynamic-levels.short', message: '动态价位' }),
  'study.ema.input.length': () => i18n._({ id: 'study.ema.input.length', message: '长度' }),
  'study.ema.input.offset': () => i18n._({ id: 'study.ema.input.offset', message: '位移' }),
  'study.ema.input.smoothing': () => i18n._({ id: 'study.ema.input.smoothing', message: '平滑均线类型' }),
  'study.ema.input.smoothing.option.none': () => i18n._({ id: 'study.ema.input.smoothing.option.none', message: '无' }),
  'study.ema.input.smoothing.option.sma-bb': () =>
    i18n._({ id: 'study.ema.input.smoothing.option.sma-bb', message: 'SMA + 布林带' }),
  'study.ema.input.smoothingLength': () => i18n._({ id: 'study.ema.input.smoothingLength', message: '平滑长度' }),
  'study.ema.input.smoothingMult': () =>
    i18n._({ id: 'study.ema.input.smoothingMult', message: '平滑布林带标准差倍数' }),
  'study.ema.input.source': () => i18n._({ id: 'study.ema.input.source', message: '来源' }),
  'study.ema.plot.smoothing': (values) => i18n._({ id: 'study.ema.plot.smoothing', message: 'EMA 均线', values }),
  'study.ema.plot.smoothingLower': (values) =>
    i18n._({ id: 'study.ema.plot.smoothingLower', message: '布林下轨', values }),
  'study.ema.plot.smoothingUpper': (values) =>
    i18n._({ id: 'study.ema.plot.smoothingUpper', message: '布林上轨', values }),
  'study.gmma.input.long1': () => i18n._({ id: 'study.gmma.input.long1', message: '长期 1' }),
  'study.gmma.input.long2': () => i18n._({ id: 'study.gmma.input.long2', message: '长期 2' }),
  'study.gmma.input.long3': () => i18n._({ id: 'study.gmma.input.long3', message: '长期 3' }),
  'study.gmma.input.long4': () => i18n._({ id: 'study.gmma.input.long4', message: '长期 4' }),
  'study.gmma.input.long5': () => i18n._({ id: 'study.gmma.input.long5', message: '长期 5' }),
  'study.gmma.input.long6': () => i18n._({ id: 'study.gmma.input.long6', message: '长期 6' }),
  'study.gmma.input.short1': () => i18n._({ id: 'study.gmma.input.short1', message: '短期 1' }),
  'study.gmma.input.short2': () => i18n._({ id: 'study.gmma.input.short2', message: '短期 2' }),
  'study.gmma.input.short3': () => i18n._({ id: 'study.gmma.input.short3', message: '短期 3' }),
  'study.gmma.input.short4': () => i18n._({ id: 'study.gmma.input.short4', message: '短期 4' }),
  'study.gmma.input.short5': () => i18n._({ id: 'study.gmma.input.short5', message: '短期 5' }),
  'study.gmma.input.short6': () => i18n._({ id: 'study.gmma.input.short6', message: '短期 6' }),
  'study.gmma.input.source': () => i18n._({ id: 'study.gmma.input.source', message: '来源' }),
  'study.gmma.plot.long1': (values) => i18n._({ id: 'study.gmma.plot.long1', message: '长期 {n}', values }),
  'study.gmma.plot.long2': (values) => i18n._({ id: 'study.gmma.plot.long2', message: '长期 {n}', values }),
  'study.gmma.plot.long3': (values) => i18n._({ id: 'study.gmma.plot.long3', message: '长期 {n}', values }),
  'study.gmma.plot.long4': (values) => i18n._({ id: 'study.gmma.plot.long4', message: '长期 {n}', values }),
  'study.gmma.plot.long5': (values) => i18n._({ id: 'study.gmma.plot.long5', message: '长期 {n}', values }),
  'study.gmma.plot.long6': (values) => i18n._({ id: 'study.gmma.plot.long6', message: '长期 {n}', values }),
  'study.gmma.plot.short1': (values) => i18n._({ id: 'study.gmma.plot.short1', message: '短期 {n}', values }),
  'study.gmma.plot.short2': (values) => i18n._({ id: 'study.gmma.plot.short2', message: '短期 {n}', values }),
  'study.gmma.plot.short3': (values) => i18n._({ id: 'study.gmma.plot.short3', message: '短期 {n}', values }),
  'study.gmma.plot.short4': (values) => i18n._({ id: 'study.gmma.plot.short4', message: '短期 {n}', values }),
  'study.gmma.plot.short5': (values) => i18n._({ id: 'study.gmma.plot.short5', message: '短期 {n}', values }),
  'study.gmma.plot.short6': (values) => i18n._({ id: 'study.gmma.plot.short6', message: '短期 {n}', values }),
  'study.ichimoku.input.base': () => i18n._({ id: 'study.ichimoku.input.base', message: '基准线' }),
  'study.ichimoku.input.conversion': () => i18n._({ id: 'study.ichimoku.input.conversion', message: '转换线' }),
  'study.ichimoku.input.displacement': () => i18n._({ id: 'study.ichimoku.input.displacement', message: '位移' }),
  'study.ichimoku.input.spanB': () => i18n._({ id: 'study.ichimoku.input.spanB', message: '先行带 B' }),
  'study.ichimoku.plot.base': (values) => i18n._({ id: 'study.ichimoku.plot.base', message: '基准线', values }),
  'study.ichimoku.plot.conversion': (values) =>
    i18n._({ id: 'study.ichimoku.plot.conversion', message: '转换线', values }),
  'study.ichimoku.plot.lagging': (values) => i18n._({ id: 'study.ichimoku.plot.lagging', message: '迟行线', values }),
  'study.ichimoku.plot.spanA': (values) => i18n._({ id: 'study.ichimoku.plot.spanA', message: '先行带 A', values }),
  'study.ichimoku.plot.spanB': (values) => i18n._({ id: 'study.ichimoku.plot.spanB', message: '先行带 B', values }),
  'study.kama.input.fast': () => i18n._({ id: 'study.kama.input.fast', message: '快线长度' }),
  'study.kama.input.length': () => i18n._({ id: 'study.kama.input.length', message: 'ER 长度' }),
  'study.kama.input.slow': () => i18n._({ id: 'study.kama.input.slow', message: '慢线长度' }),
  'study.kama.input.source': () => i18n._({ id: 'study.kama.input.source', message: '来源' }),
  'study.linear-regression.input.count': () => i18n._({ id: 'study.linear-regression.input.count', message: '根数' }),
  'study.linear-regression.input.lowerDeviation': () =>
    i18n._({ id: 'study.linear-regression.input.lowerDeviation', message: '下轨偏差' }),
  'study.linear-regression.input.source': () => i18n._({ id: 'study.linear-regression.input.source', message: '来源' }),
  'study.linear-regression.input.upperDeviation': () =>
    i18n._({ id: 'study.linear-regression.input.upperDeviation', message: '上轨偏差' }),
  'study.linear-regression.input.useLower': () =>
    i18n._({ id: 'study.linear-regression.input.useLower', message: '显示下轨' }),
  'study.linear-regression.input.useUpper': () =>
    i18n._({ id: 'study.linear-regression.input.useUpper', message: '显示上轨' }),
  'study.linear-regression.plot.lower': (values) =>
    i18n._({ id: 'study.linear-regression.plot.lower', message: '下轨', values }),
  'study.linear-regression.plot.middle': (values) =>
    i18n._({ id: 'study.linear-regression.plot.middle', message: '回归线', values }),
  'study.linear-regression.plot.upper': (values) =>
    i18n._({ id: 'study.linear-regression.plot.upper', message: '上轨', values }),
  'study.ma-channel.input.length': () => i18n._({ id: 'study.ma-channel.input.length', message: '长度' }),
  'study.ma-channel.input.source': () => i18n._({ id: 'study.ma-channel.input.source', message: '来源' }),
  'study.ma-channel.input.type': () => i18n._({ id: 'study.ma-channel.input.type', message: '均线类型' }),
  'study.ma-channel.plot.basis': (values) => i18n._({ id: 'study.ma-channel.plot.basis', message: '中线', values }),
  'study.ma-channel.plot.lower': (values) =>
    i18n._({ id: 'study.ma-channel.plot.lower', message: '下轨（最低价均线）', values }),
  'study.ma-channel.plot.upper': (values) =>
    i18n._({ id: 'study.ma-channel.plot.upper', message: '上轨（最高价均线）', values }),
  'study.ma-hamming.input.length': () => i18n._({ id: 'study.ma-hamming.input.length', message: '长度' }),
  'study.ma-hamming.input.source': () => i18n._({ id: 'study.ma-hamming.input.source', message: '来源' }),
  'study.ma-multiple.input.length1': () => i18n._({ id: 'study.ma-multiple.input.length1', message: '长度 1' }),
  'study.ma-multiple.input.length2': () => i18n._({ id: 'study.ma-multiple.input.length2', message: '长度 2' }),
  'study.ma-multiple.input.length3': () => i18n._({ id: 'study.ma-multiple.input.length3', message: '长度 3' }),
  'study.ma-multiple.input.source': () => i18n._({ id: 'study.ma-multiple.input.source', message: '来源' }),
  'study.ma-multiple.input.type': () => i18n._({ id: 'study.ma-multiple.input.type', message: '均线类型' }),
  'study.ma-multiple.plot.ma1': (values) => i18n._({ id: 'study.ma-multiple.plot.ma1', message: '均线 {n}', values }),
  'study.ma-multiple.plot.ma2': (values) => i18n._({ id: 'study.ma-multiple.plot.ma2', message: '均线 {n}', values }),
  'study.ma-multiple.plot.ma3': (values) => i18n._({ id: 'study.ma-multiple.plot.ma3', message: '均线 {n}', values }),
  'study.ma-price-cross.input.source': () => i18n._({ id: 'study.ma-price-cross.input.source', message: '来源' }),
  'study.ma-price-cross.input.type': () => i18n._({ id: 'study.ma-price-cross.input.type', message: '均线类型' }),
  'study.ma2-cross.input.source': () => i18n._({ id: 'study.ma2-cross.input.source', message: '来源' }),
  'study.ma2-cross.input.type': () => i18n._({ id: 'study.ma2-cross.input.type', message: '均线类型' }),
  'study.macd.input.fast': () => i18n._({ id: 'study.macd.input.fast', message: '快线' }),
  'study.macd.input.oscillatorType': () => i18n._({ id: 'study.macd.input.oscillatorType', message: '震荡线均线类型' }),
  'study.macd.input.signal': () => i18n._({ id: 'study.macd.input.signal', message: '信号线' }),
  'study.macd.input.signalType': () => i18n._({ id: 'study.macd.input.signalType', message: '信号线均线类型' }),
  'study.macd.input.slow': () => i18n._({ id: 'study.macd.input.slow', message: '慢线' }),
  'study.macd.input.source': () => i18n._({ id: 'study.macd.input.source', message: '来源' }),
  'study.macd.plot.hist': (values) => i18n._({ id: 'study.macd.plot.hist', message: '柱', values }),
  'study.macd.plot.signal': (values) => i18n._({ id: 'study.macd.plot.signal', message: '信号', values }),
  'study.moving-median.input.length': () => i18n._({ id: 'study.moving-median.input.length', message: '长度' }),
  'study.moving-median.input.source': () => i18n._({ id: 'study.moving-median.input.source', message: '来源' }),
  'study.pmo.input.length1': () => i18n._({ id: 'study.pmo.input.length1', message: '长度 1' }),
  'study.pmo.input.length2': () => i18n._({ id: 'study.pmo.input.length2', message: '长度 2' }),
  'study.pmo.input.signal': () => i18n._({ id: 'study.pmo.input.signal', message: '信号线长度' }),
  'study.pmo.input.source': () => i18n._({ id: 'study.pmo.input.source', message: '来源' }),
  'study.pmo.plot.signal': (values) => i18n._({ id: 'study.pmo.plot.signal', message: '信号线', values }),
  'study.psar.input.max': () => i18n._({ id: 'study.psar.input.max', message: '最大值' }),
  'study.psar.input.step': () => i18n._({ id: 'study.psar.input.step', message: '加速因子' }),
  'study.rsi-divergence.input.source': () => i18n._({ id: 'study.rsi-divergence.input.source', message: '来源' }),
  'study.rsi.input.length': () => i18n._({ id: 'study.rsi.input.length', message: '长度' }),
  'study.rsi.input.lower': () => i18n._({ id: 'study.rsi.input.lower', message: '超卖线' }),
  'study.rsi.input.middle': () => i18n._({ id: 'study.rsi.input.middle', message: '中线' }),
  'study.rsi.input.smoothing': () => i18n._({ id: 'study.rsi.input.smoothing', message: '平滑均线类型' }),
  'study.rsi.input.smoothing.option.none': () => i18n._({ id: 'study.rsi.input.smoothing.option.none', message: '无' }),
  'study.rsi.input.smoothing.option.sma-bb': () =>
    i18n._({ id: 'study.rsi.input.smoothing.option.sma-bb', message: 'SMA + 布林带' }),
  'study.rsi.input.smoothingLength': () => i18n._({ id: 'study.rsi.input.smoothingLength', message: '平滑长度' }),
  'study.rsi.input.smoothingMult': () =>
    i18n._({ id: 'study.rsi.input.smoothingMult', message: '平滑布林带标准差倍数' }),
  'study.rsi.input.source': () => i18n._({ id: 'study.rsi.input.source', message: '来源' }),
  'study.rsi.input.upper': () => i18n._({ id: 'study.rsi.input.upper', message: '超买线' }),
  'study.rsi.plot.smoothing': (values) => i18n._({ id: 'study.rsi.plot.smoothing', message: 'RSI 均线', values }),
  'study.rsi.plot.smoothingLower': (values) =>
    i18n._({ id: 'study.rsi.plot.smoothingLower', message: '布林下轨', values }),
  'study.rsi.plot.smoothingUpper': (values) =>
    i18n._({ id: 'study.rsi.plot.smoothingUpper', message: '布林上轨', values }),
  'study.sine-wave-wma.input.source': () => i18n._({ id: 'study.sine-wave-wma.input.source', message: '来源' }),
  'study.skip-zeros-sma.input.length': () => i18n._({ id: 'study.skip-zeros-sma.input.length', message: '长度' }),
  'study.skip-zeros-sma.input.source': () => i18n._({ id: 'study.skip-zeros-sma.input.source', message: '来源' }),
  'study.sma.input.length': () => i18n._({ id: 'study.sma.input.length', message: '长度' }),
  'study.sma.input.offset': () => i18n._({ id: 'study.sma.input.offset', message: '位移' }),
  'study.sma.input.smoothing': () => i18n._({ id: 'study.sma.input.smoothing', message: '平滑均线类型' }),
  'study.sma.input.smoothing.option.none': () => i18n._({ id: 'study.sma.input.smoothing.option.none', message: '无' }),
  'study.sma.input.smoothing.option.sma-bb': () =>
    i18n._({ id: 'study.sma.input.smoothing.option.sma-bb', message: 'SMA + 布林带' }),
  'study.sma.input.smoothingLength': () => i18n._({ id: 'study.sma.input.smoothingLength', message: '平滑长度' }),
  'study.sma.input.smoothingMult': () =>
    i18n._({ id: 'study.sma.input.smoothingMult', message: '平滑布林带标准差倍数' }),
  'study.sma.input.source': () => i18n._({ id: 'study.sma.input.source', message: '来源' }),
  'study.sma.plot.smoothing': (values) => i18n._({ id: 'study.sma.plot.smoothing', message: 'SMA 均线', values }),
  'study.sma.plot.smoothingLower': (values) =>
    i18n._({ id: 'study.sma.plot.smoothingLower', message: '布林下轨', values }),
  'study.sma.plot.smoothingUpper': (values) =>
    i18n._({ id: 'study.sma.plot.smoothingUpper', message: '布林上轨', values }),
  'study.smi.input.d': () => i18n._({ id: 'study.smi.input.d', message: '%D 长度' }),
  'study.smi.input.ema': () => i18n._({ id: 'study.smi.input.ema', message: 'EMA 长度' }),
  'study.smi.input.k': () => i18n._({ id: 'study.smi.input.k', message: '%K 长度' }),
  'study.speed-of-tape.input.autoFilter': () =>
    i18n._({ id: 'study.speed-of-tape.input.autoFilter', message: '自动过滤线（× 1.5 的均线）' }),
  'study.speed-of-tape.input.length': () =>
    i18n._({ id: 'study.speed-of-tape.input.length', message: '信号线往右画几根' }),
  'study.speed-of-tape.input.lineWidth': () =>
    i18n._({ id: 'study.speed-of-tape.input.lineWidth', message: '信号线线宽' }),
  'study.speed-of-tape.input.lines': () =>
    i18n._({ id: 'study.speed-of-tape.input.lines', message: '快的柱在主图画信号线' }),
  'study.speed-of-tape.input.paintBars': () =>
    i18n._({ id: 'study.speed-of-tape.input.paintBars', message: '快的柱把 K 线涂黄' }),
  'study.speed-of-tape.input.period': () =>
    i18n._({ id: 'study.speed-of-tape.input.period', message: '自动过滤线的均线根数' }),
  'study.speed-of-tape.input.sec': () => i18n._({ id: 'study.speed-of-tape.input.sec', message: '时间窗（秒）' }),
  'study.speed-of-tape.input.trades': () =>
    i18n._({ id: 'study.speed-of-tape.input.trades', message: '固定过滤线（关了自动过滤时）' }),
  'study.speed-of-tape.input.type': () => i18n._({ id: 'study.speed-of-tape.input.type', message: '按什么算' }),
  'study.speed-of-tape.input.type.option.buys': () =>
    i18n._({ id: 'study.speed-of-tape.input.type.option.buys', message: '主动买' }),
  'study.speed-of-tape.input.type.option.sells': () =>
    i18n._({ id: 'study.speed-of-tape.input.type.option.sells', message: '主动卖' }),
  'study.speed-of-tape.input.type.option.ticks': () =>
    i18n._({ id: 'study.speed-of-tape.input.type.option.ticks', message: '笔数' }),
  'study.speed-of-tape.input.type.option.volume': () =>
    i18n._({ id: 'study.speed-of-tape.input.type.option.volume', message: '成交量' }),
  'study.speed-of-tape.plot.filter': (values) =>
    i18n._({ id: 'study.speed-of-tape.plot.filter', message: '过滤线', values }),
  'study.speed-of-tape.plot.pace': (values) => i18n._({ id: 'study.speed-of-tape.plot.pace', message: '速度', values }),
  'study.speed-of-tape.short': () => i18n._({ id: 'study.speed-of-tape.short', message: '成交速度' }),
  'study.stochastic-percentile.input.source': () =>
    i18n._({ id: 'study.stochastic-percentile.input.source', message: '来源' }),
  'study.t3.input.factor': () => i18n._({ id: 'study.t3.input.factor', message: '体积因子' }),
  'study.t3.input.length': () => i18n._({ id: 'study.t3.input.length', message: '周期' }),
  'study.t3.input.source': () => i18n._({ id: 'study.t3.input.source', message: '来源' }),
  'study.triangular-ma.input.length': () => i18n._({ id: 'study.triangular-ma.input.length', message: '长度' }),
  'study.triangular-ma.input.source': () => i18n._({ id: 'study.triangular-ma.input.source', message: '来源' }),
  'study.volume-spike.input.histogram': () =>
    i18n._({ id: 'study.volume-spike.input.histogram', message: '副图画 z 柱' }),
  'study.volume-spike.input.length': () => i18n._({ id: 'study.volume-spike.input.length', message: '回看根数' }),
  'study.volume-spike.input.position': () => i18n._({ id: 'study.volume-spike.input.position', message: '标记位置' }),
  'study.volume-spike.input.position.option.above': () =>
    i18n._({ id: 'study.volume-spike.input.position.option.above', message: 'K 线上方' }),
  'study.volume-spike.input.position.option.below': () =>
    i18n._({ id: 'study.volume-spike.input.position.option.below', message: 'K 线下方' }),
  'study.volume-spike.input.threshold': () =>
    i18n._({ id: 'study.volume-spike.input.threshold', message: '阈值（z）' }),
  'study.volume-spike.short': () => i18n._({ id: 'study.volume-spike.short', message: '量异动' }),
  'study.volume.input.ma': () => i18n._({ id: 'study.volume.input.ma', message: '均线长度（0 = 不画）' }),
  'study.volume.plot.ma': (values) => i18n._({ id: 'study.volume.plot.ma', message: '均量', values }),
  'study.volume.plot.volume': (values) => i18n._({ id: 'study.volume.plot.volume', message: '量', values }),
  'study.vwap-twap.input.source': () => i18n._({ id: 'study.vwap-twap.input.source', message: '来源' }),
  'study.zlema.input.length': () => i18n._({ id: 'study.zlema.input.length', message: '长度' }),
  'study.zlema.input.source': () => i18n._({ id: 'study.zlema.input.source', message: '来源' }),
}

/** 一条指标文字；这里没有的返回 undefined，图表包用它自带的英文默认。 */
export const studyLabel = (id: string, values?: Values): string | undefined => STUDY_LABELS[id]?.(values)

/** 这个文件里所有的 id（单测对照图表包的输入用）。 */
export const studyLabelIds = (): string[] => Object.keys(STUDY_LABELS)
