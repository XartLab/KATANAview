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
  'study.adaptive-big-trades.input.topPercent': () =>
    i18n._({ id: 'study.adaptive-big-trades.input.topPercent', message: '标出最大的百分之几' }),
  'study.adaptive-big-trades.input.hours': () =>
    i18n._({ id: 'study.adaptive-big-trades.input.hours', message: '跟最近几小时比' }),
  'study.adaptive-big-trades.input.side': () => i18n._({ id: 'study.adaptive-big-trades.input.side', message: '方向' }),
  'study.adaptive-big-trades.input.side.option.any': () =>
    i18n._({ id: 'study.adaptive-big-trades.input.side.option.any', message: '买和卖' }),
  'study.adaptive-big-trades.input.side.option.buy': () =>
    i18n._({ id: 'study.adaptive-big-trades.input.side.option.buy', message: '只看买' }),
  'study.adaptive-big-trades.input.side.option.sell': () =>
    i18n._({ id: 'study.adaptive-big-trades.input.side.option.sell', message: '只看卖' }),
  'study.adaptive-big-trades.input.minSize': () =>
    i18n._({ id: 'study.adaptive-big-trades.input.minSize', message: '最小气泡直径' }),
  'study.adaptive-big-trades.input.maxSize': () =>
    i18n._({ id: 'study.adaptive-big-trades.input.maxSize', message: '最大气泡直径' }),
  'study.adaptive-big-trades.input.labels': () =>
    i18n._({ id: 'study.adaptive-big-trades.input.labels', message: '气泡里写大小' }),
  'study.adaptive-big-trades.input.buyColor': () =>
    i18n._({ id: 'study.adaptive-big-trades.input.buyColor', message: '买方颜色' }),
  'study.adaptive-big-trades.input.sellColor': () =>
    i18n._({ id: 'study.adaptive-big-trades.input.sellColor', message: '卖方颜色' }),
  'study.adaptive-big-trades.short': () => i18n._({ id: 'study.adaptive-big-trades.short', message: '自适应大单' }),
  'study.adaptive-big-trades.text.buy': (values) =>
    i18n._({ id: 'study.adaptive-big-trades.text.buy', message: '主动买 {size}', values }),
  'study.adaptive-big-trades.text.sell': (values) =>
    i18n._({ id: 'study.adaptive-big-trades.text.sell', message: '主动卖 {size}', values }),
  'study.adaptive-big-trades.text.rank': (values) =>
    i18n._({
      id: 'study.adaptive-big-trades.text.rank',
      message: '最近 {hours} 小时 {total} 笔里排前 {share}',
      values,
    }),
  'study.adaptive-big-trades.text.least': (values) =>
    i18n._({ id: 'study.adaptive-big-trades.text.least', message: '现在 {size} 起算大单', values }),
  'study.adaptive-big-trades.text.fill': (values) =>
    i18n._({
      id: 'study.adaptive-big-trades.text.fill',
      message: '均价 {price} · {fills} 笔成交 · {time} UTC',
      values,
    }),
  'study.adx.input.length': () => i18n._({ id: 'study.adx.input.length', message: 'DI 长度' }),
  'study.adx.input.smoothing': () => i18n._({ id: 'study.adx.input.smoothing', message: 'ADX 平滑' }),
  'study.ama.input.fast': () => i18n._({ id: 'study.ama.input.fast', message: '快常数' }),
  'study.ama.input.length': () => i18n._({ id: 'study.ama.input.length', message: '周期' }),
  'study.ama.input.slow': () => i18n._({ id: 'study.ama.input.slow', message: '慢常数' }),
  'study.ama.input.source': () => i18n._({ id: 'study.ama.input.source', message: '来源' }),
  'study.amplitude.input.limitLine': () =>
    i18n._({ id: 'study.amplitude.input.limitLine', message: '跌停到涨停参考线' }),
  'study.amplitude.plot.amplitude': (values) =>
    i18n._({ id: 'study.amplitude.plot.amplitude', message: '振幅', values }),
  'study.amplitude.short': () => i18n._({ id: 'study.amplitude.short', message: '振幅' }),
  'study.ask-bid-volume-difference.short': () =>
    i18n._({ id: 'study.ask-bid-volume-difference.short', message: '量差柱' }),
  'study.atr.plot.smoothingLower': (values) =>
    i18n._({ id: 'study.atr.plot.smoothingLower', message: '布林下轨', values }),
  'study.atr.plot.smoothingUpper': (values) =>
    i18n._({ id: 'study.atr.plot.smoothingUpper', message: '布林上轨', values }),
  'study.auto-fib-extension.input.depth': () =>
    i18n._({ id: 'study.auto-fib-extension.input.depth', message: '回看深度（Depth）' }),
  'study.auto-fib-extension.input.deviation': () =>
    i18n._({ id: 'study.auto-fib-extension.input.deviation', message: '偏离倍数（Deviation）' }),
  'study.auto-fib-extension.input.extendLeft': () =>
    i18n._({ id: 'study.auto-fib-extension.input.extendLeft', message: '往左延长' }),
  'study.auto-fib-extension.input.level1.618': () =>
    i18n._({ id: 'study.auto-fib-extension.input.level1.618', message: '画 1.618' }),
  'study.auto-fib-extension.input.level2.618': () =>
    i18n._({ id: 'study.auto-fib-extension.input.level2.618', message: '画 2.618' }),
  'study.auto-fib-extension.input.level3.618': () =>
    i18n._({ id: 'study.auto-fib-extension.input.level3.618', message: '画 3.618' }),
  'study.auto-fib-extension.input.level4.236': () =>
    i18n._({ id: 'study.auto-fib-extension.input.level4.236', message: '画 4.236' }),
  'study.auto-fib-extension.input.reverse': () =>
    i18n._({ id: 'study.auto-fib-extension.input.reverse', message: '反转（Reverse）' }),
  'study.auto-fib-extension.input.showLevels': () =>
    i18n._({ id: 'study.auto-fib-extension.input.showLevels', message: '写层级' }),
  'study.auto-fib-extension.input.showPrices': () =>
    i18n._({ id: 'study.auto-fib-extension.input.showPrices', message: '写价格' }),
  'study.auto-fib-extension.short': () => i18n._({ id: 'study.auto-fib-extension.short', message: '自动斐波扩展' }),
  'study.auto-fib-retracement.input.depth': () =>
    i18n._({ id: 'study.auto-fib-retracement.input.depth', message: '回看深度（Depth）' }),
  'study.auto-fib-retracement.input.deviation': () =>
    i18n._({ id: 'study.auto-fib-retracement.input.deviation', message: '偏离倍数（Deviation）' }),
  'study.auto-fib-retracement.input.extendLeft': () =>
    i18n._({ id: 'study.auto-fib-retracement.input.extendLeft', message: '往左延长' }),
  'study.auto-fib-retracement.input.level1.618': () =>
    i18n._({ id: 'study.auto-fib-retracement.input.level1.618', message: '画 1.618' }),
  'study.auto-fib-retracement.input.level2.618': () =>
    i18n._({ id: 'study.auto-fib-retracement.input.level2.618', message: '画 2.618' }),
  'study.auto-fib-retracement.input.level3.618': () =>
    i18n._({ id: 'study.auto-fib-retracement.input.level3.618', message: '画 3.618' }),
  'study.auto-fib-retracement.input.level4.236': () =>
    i18n._({ id: 'study.auto-fib-retracement.input.level4.236', message: '画 4.236' }),
  'study.auto-fib-retracement.input.reverse': () =>
    i18n._({ id: 'study.auto-fib-retracement.input.reverse', message: '反转（Reverse）' }),
  'study.auto-fib-retracement.input.showLevels': () =>
    i18n._({ id: 'study.auto-fib-retracement.input.showLevels', message: '写层级' }),
  'study.auto-fib-retracement.input.showPrices': () =>
    i18n._({ id: 'study.auto-fib-retracement.input.showPrices', message: '写价格' }),
  'study.auto-fib-retracement.short': () => i18n._({ id: 'study.auto-fib-retracement.short', message: '自动斐波回撤' }),
  'study.auto-key-levels.input.maxLevels': () =>
    i18n._({ id: 'study.auto-key-levels.input.maxLevels', message: '最多几条' }),
  'study.auto-key-levels.input.pivotLength': () =>
    i18n._({ id: 'study.auto-key-levels.input.pivotLength', message: '枢轴左右各几根' }),
  'study.auto-key-levels.short': () => i18n._({ id: 'study.auto-key-levels.short', message: '关键价位' }),
  'study.bars-pattern.input.color': () =>
    i18n._({ id: 'study.bars-pattern.input.color', message: '涂色（不开任何条件时每根都涂）' }),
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
  'study.bars-volume-filter.input.color': () =>
    i18n._({ id: 'study.bars-volume-filter.input.color', message: '过滤色' }),
  'study.bars-volume-filter.input.endHour': () =>
    i18n._({ id: 'study.bars-volume-filter.input.endHour', message: '结束（时，不含）' }),
  'study.bars-volume-filter.input.endMinute': () =>
    i18n._({ id: 'study.bars-volume-filter.input.endMinute', message: '结束（分）' }),
  'study.bars-volume-filter.input.max': () =>
    i18n._({ id: 'study.bars-volume-filter.input.max', message: '上限（量 ≤ 它才涂；上下限按品种调整）' }),
  'study.bars-volume-filter.input.maxEnabled': () =>
    i18n._({ id: 'study.bars-volume-filter.input.maxEnabled', message: '启用上限' }),
  'study.bars-volume-filter.input.min': () =>
    i18n._({ id: 'study.bars-volume-filter.input.min', message: '下限（量 ≥ 它才涂）' }),
  'study.bars-volume-filter.input.minEnabled': () =>
    i18n._({ id: 'study.bars-volume-filter.input.minEnabled', message: '启用下限' }),
  'study.bars-volume-filter.input.startHour': () =>
    i18n._({ id: 'study.bars-volume-filter.input.startHour', message: '开始（时）' }),
  'study.bars-volume-filter.input.startMinute': () =>
    i18n._({ id: 'study.bars-volume-filter.input.startMinute', message: '开始（分）' }),
  'study.bars-volume-filter.input.timeFilter': () =>
    i18n._({ id: 'study.bars-volume-filter.input.timeFilter', message: '启用时间段（UTC）' }),
  'study.bars-volume-filter.input.type': () =>
    i18n._({ id: 'study.bars-volume-filter.input.type', message: '按什么过滤' }),
  'study.bars-volume-filter.input.type.option.ask': () =>
    i18n._({ id: 'study.bars-volume-filter.input.type.option.ask', message: '主动买（Ask）' }),
  'study.bars-volume-filter.input.type.option.bid': () =>
    i18n._({ id: 'study.bars-volume-filter.input.type.option.bid', message: '主动卖（Bid）' }),
  'study.bars-volume-filter.input.type.option.ticks': () =>
    i18n._({ id: 'study.bars-volume-filter.input.type.option.ticks', message: '笔数' }),
  'study.bars-volume-filter.input.type.option.volume': () =>
    i18n._({ id: 'study.bars-volume-filter.input.type.option.volume', message: '成交量' }),
  'study.bars-volume-filter.short': () => i18n._({ id: 'study.bars-volume-filter.short', message: 'K 线量过滤' }),
  'study.big-trades.input.autoWindow': () =>
    i18n._({ id: 'study.big-trades.input.autoWindow', message: '自动门槛的窗口（根）' }),
  'study.big-trades.input.buyColor': () => i18n._({ id: 'study.big-trades.input.buyColor', message: '买方颜色' }),
  'study.big-trades.input.labels': () => i18n._({ id: 'study.big-trades.input.labels', message: '气泡里写量' }),
  'study.big-trades.input.maxSize': () => i18n._({ id: 'study.big-trades.input.maxSize', message: '最大气泡直径' }),
  'study.big-trades.input.maxVolume': () =>
    i18n._({ id: 'study.big-trades.input.maxVolume', message: '最大量（0 = 不限）' }),
  'study.big-trades.input.minSize': () => i18n._({ id: 'study.big-trades.input.minSize', message: '最小气泡直径' }),
  'study.big-trades.input.minVolume': () =>
    i18n._({ id: 'study.big-trades.input.minVolume', message: '最小量（0 = 自动，窗口里平均量的 5 倍）' }),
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
  'study.bollinger.input.length': () => i18n._({ id: 'study.bollinger.input.length', message: '长度' }),
  'study.bollinger.input.mult': () => i18n._({ id: 'study.bollinger.input.mult', message: '标准差倍数' }),
  'study.bollinger.input.offset': () => i18n._({ id: 'study.bollinger.input.offset', message: '位移' }),
  'study.bollinger.input.source': () => i18n._({ id: 'study.bollinger.input.source', message: '来源' }),
  'study.bollinger.input.type': () => i18n._({ id: 'study.bollinger.input.type', message: '均线类型' }),
  'study.bollinger.plot.basis': () => i18n._({ id: 'study.bollinger.plot.basis', message: '中轨' }),
  'study.bollinger.plot.lower': () => i18n._({ id: 'study.bollinger.plot.lower', message: '下轨' }),
  'study.bollinger.plot.upper': () => i18n._({ id: 'study.bollinger.plot.upper', message: '上轨' }),
  'study.cci.input.length': () => i18n._({ id: 'study.cci.input.length', message: '长度' }),
  'study.cci.input.lower': () => i18n._({ id: 'study.cci.input.lower', message: '超卖线' }),
  'study.cci.input.middle': () => i18n._({ id: 'study.cci.input.middle', message: '零轴' }),
  'study.cci.input.smoothing': () => i18n._({ id: 'study.cci.input.smoothing', message: '平滑均线类型' }),
  'study.cci.input.smoothing.option.none': () => i18n._({ id: 'study.cci.input.smoothing.option.none', message: '无' }),
  'study.cci.input.smoothing.option.sma-bb': () =>
    i18n._({ id: 'study.cci.input.smoothing.option.sma-bb', message: 'SMA + 布林带' }),
  'study.cci.input.smoothingLength': () => i18n._({ id: 'study.cci.input.smoothingLength', message: '平滑长度' }),
  'study.cci.input.smoothingMult': () =>
    i18n._({ id: 'study.cci.input.smoothingMult', message: '平滑布林带标准差倍数' }),
  'study.cci.input.source': () => i18n._({ id: 'study.cci.input.source', message: '来源' }),
  'study.cci.input.upper': () => i18n._({ id: 'study.cci.input.upper', message: '超买线' }),
  'study.cci.plot.smoothing': () => i18n._({ id: 'study.cci.plot.smoothing', message: 'CCI 均线' }),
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
  'study.cluster-search.input.topPercent': () =>
    i18n._({ id: 'study.cluster-search.input.topPercent', message: '成交量排前百分之几（0 = 不看）' }),
  'study.cluster-search.input.hours': () =>
    i18n._({ id: 'study.cluster-search.input.hours', message: '跟最近几小时比' }),
  'study.cluster-search.input.minVolume': () =>
    i18n._({ id: 'study.cluster-search.input.minVolume', message: '成交量至少（0 = 不看）' }),
  'study.cluster-search.input.maxVolume': () =>
    i18n._({ id: 'study.cluster-search.input.maxVolume', message: '成交量至多（0 = 不限）' }),
  'study.cluster-search.input.minDelta': () =>
    i18n._({ id: 'study.cluster-search.input.minDelta', message: '买卖差至少（0 = 不看）' }),
  'study.cluster-search.input.ratio': () =>
    i18n._({ id: 'study.cluster-search.input.ratio', message: '一边至少是另一边几倍（0 = 不看）' }),
  'study.cluster-search.input.minTrades': () =>
    i18n._({ id: 'study.cluster-search.input.minTrades', message: '笔数至少（0 = 不看）' }),
  'study.cluster-search.input.side': () => i18n._({ id: 'study.cluster-search.input.side', message: '哪边多' }),
  'study.cluster-search.input.side.option.any': () =>
    i18n._({ id: 'study.cluster-search.input.side.option.any', message: '都行' }),
  'study.cluster-search.input.side.option.buy': () =>
    i18n._({ id: 'study.cluster-search.input.side.option.buy', message: '买方' }),
  'study.cluster-search.input.side.option.sell': () =>
    i18n._({ id: 'study.cluster-search.input.side.option.sell', message: '卖方' }),
  'study.cluster-search.input.where': () => i18n._({ id: 'study.cluster-search.input.where', message: '在柱的哪里' }),
  'study.cluster-search.input.where.option.any': () =>
    i18n._({ id: 'study.cluster-search.input.where.option.any', message: '任何位置' }),
  'study.cluster-search.input.where.option.high': () =>
    i18n._({ id: 'study.cluster-search.input.where.option.high', message: '最高价' }),
  'study.cluster-search.input.where.option.low': () =>
    i18n._({ id: 'study.cluster-search.input.where.option.low', message: '最低价' }),
  'study.cluster-search.input.where.option.body': () =>
    i18n._({ id: 'study.cluster-search.input.where.option.body', message: '实体' }),
  'study.cluster-search.input.where.option.upperWick': () =>
    i18n._({ id: 'study.cluster-search.input.where.option.upperWick', message: '上影线' }),
  'study.cluster-search.input.where.option.lowerWick': () =>
    i18n._({ id: 'study.cluster-search.input.where.option.lowerWick', message: '下影线' }),
  'study.cluster-search.input.onlyLargest': () =>
    i18n._({ id: 'study.cluster-search.input.onlyLargest', message: '每根柱只标最大的' }),
  'study.cluster-search.input.rowTicks': () =>
    i18n._({ id: 'study.cluster-search.input.rowTicks', message: '几个最小价位并一格（0 = 自动）' }),
  'study.cluster-search.input.buyColor': () =>
    i18n._({ id: 'study.cluster-search.input.buyColor', message: '买方多的颜色' }),
  'study.cluster-search.input.sellColor': () =>
    i18n._({ id: 'study.cluster-search.input.sellColor', message: '卖方多的颜色' }),
  'study.cluster-search.short': () => i18n._({ id: 'study.cluster-search.short', message: '找大单' }),
  'study.cluster-search.text.volume': (values) =>
    i18n._({
      id: 'study.cluster-search.text.volume',
      message: '成交量 {volume} · 最近 {hours} 小时排前 {share}',
      values,
    }),
  'study.cluster-search.text.volumeOnly': (values) =>
    i18n._({ id: 'study.cluster-search.text.volumeOnly', message: '成交量 {volume}', values }),
  'study.cluster-search.text.sides': (values) =>
    i18n._({ id: 'study.cluster-search.text.sides', message: '买 {buy} · 卖 {sell} · 差 {delta}', values }),
  'study.cluster-search.text.row': (values) =>
    i18n._({ id: 'study.cluster-search.text.row', message: '{low} – {high} · {trades} 笔', values }),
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
  'study.cluster-statistics.short': () => i18n._({ id: 'study.cluster-statistics.short', message: '簇统计' }),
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
  'study.cvd-pro-multi.input.largePercent': () =>
    i18n._({ id: 'study.cvd-pro-multi.input.largePercent', message: '大单：最大的百分之几' }),
  'study.cvd-pro-multi.input.smallPercent': () =>
    i18n._({ id: 'study.cvd-pro-multi.input.smallPercent', message: '小单：最小的百分之几' }),
  'study.cvd-pro-multi.input.hours': () => i18n._({ id: 'study.cvd-pro-multi.input.hours', message: '跟最近几小时比' }),
  'study.cvd-pro-multi.input.largeFrom': () =>
    i18n._({ id: 'study.cvd-pro-multi.input.largeFrom', message: '多大起算大单（0 = 自动）' }),
  'study.cvd-pro-multi.input.smallBelow': () =>
    i18n._({ id: 'study.cvd-pro-multi.input.smallBelow', message: '多大以下算小单（0 = 自动）' }),
  'study.cvd-pro-multi.input.session': () => i18n._({ id: 'study.cvd-pro-multi.input.session', message: '按会话清零' }),
  'study.cvd-pro-multi.input.session.option.custom': () =>
    i18n._({ id: 'study.cvd-pro-multi.input.session.option.custom', message: '自定开始时间' }),
  'study.cvd-pro-multi.input.session.option.default': () =>
    i18n._({ id: 'study.cvd-pro-multi.input.session.option.default', message: '每个会话（UTC 日）' }),
  'study.cvd-pro-multi.input.session.option.none': () =>
    i18n._({ id: 'study.cvd-pro-multi.input.session.option.none', message: '不清零' }),
  'study.cvd-pro-multi.input.sessionStart': () =>
    i18n._({ id: 'study.cvd-pro-multi.input.sessionStart', message: '会话开始（UTC 几点）' }),
  'study.cvd-pro-multi.plot.large': (values) =>
    i18n._({ id: 'study.cvd-pro-multi.plot.large', message: '大单', values }),
  'study.cvd-pro-multi.plot.medium': (values) =>
    i18n._({ id: 'study.cvd-pro-multi.plot.medium', message: '中单', values }),
  'study.cvd-pro-multi.plot.small': (values) =>
    i18n._({ id: 'study.cvd-pro-multi.plot.small', message: '小单', values }),
  'study.cvd-pro-multi.short': () => i18n._({ id: 'study.cvd-pro-multi.short', message: '大小单 CVD' }),
  'study.cvd-pro-multi.text.bounds': (values) =>
    i18n._({ id: 'study.cvd-pro-multi.text.bounds', message: '小单 < {small}，大单 ≥ {large}；0 以上是净买', values }),
  'study.cvd-pro-multi.text.restarted': (values) =>
    i18n._({
      id: 'study.cvd-pro-multi.text.restarted',
      message: '小单 < {small}，大单 ≥ {large}；0 以上是净买；前面有缺，从 {since} UTC 起重新累计',
      values,
    }),
  'study.cvd-pro-multi.text.short': (values) =>
    i18n._({ id: 'study.cvd-pro-multi.text.short', message: '之前不到 1000 笔单，还定不出大小单的界限', values }),
  'study.cvd-pro-multi.text.missing': (values) =>
    i18n._({ id: 'study.cvd-pro-multi.text.missing', message: '这根没有单笔大小', values }),
  'study.cvd.input.mode': () => i18n._({ id: 'study.cvd.input.mode', message: '样式' }),
  'study.cvd.input.mode.option.bars': () => i18n._({ id: 'study.cvd.input.mode.option.bars', message: '柱状' }),
  'study.cvd.input.mode.option.candles': () => i18n._({ id: 'study.cvd.input.mode.option.candles', message: '蜡烛' }),
  'study.cvd.input.mode.option.line': () => i18n._({ id: 'study.cvd.input.mode.option.line', message: '线' }),
  'study.cvd.input.session': () => i18n._({ id: 'study.cvd.input.session', message: '会话清零' }),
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
  'study.delta.input.absorption': () => i18n._({ id: 'study.delta.input.absorption', message: '吸收点' }),
  'study.delta.input.absorptionValue': () =>
    i18n._({ id: 'study.delta.input.absorptionValue', message: '吸收阈值（影线长度）' }),
  'study.delta.input.barsDirection': () => i18n._({ id: 'study.delta.input.barsDirection', message: 'K 线方向' }),
  'study.delta.input.barsDirection.option.any': () =>
    i18n._({ id: 'study.delta.input.barsDirection.option.any', message: '全部' }),
  'study.delta.input.barsDirection.option.bearish': () =>
    i18n._({ id: 'study.delta.input.barsDirection.option.bearish', message: '只看阴线' }),
  'study.delta.input.barsDirection.option.bullish': () =>
    i18n._({ id: 'study.delta.input.barsDirection.option.bullish', message: '只看阳线' }),
  'study.delta.input.deltaType': () => i18n._({ id: 'study.delta.input.deltaType', message: 'Delta 正负' }),
  'study.delta.input.deltaType.option.any': () =>
    i18n._({ id: 'study.delta.input.deltaType.option.any', message: '全部' }),
  'study.delta.input.deltaType.option.negative': () =>
    i18n._({ id: 'study.delta.input.deltaType.option.negative', message: '只看负的' }),
  'study.delta.input.deltaType.option.positive': () =>
    i18n._({ id: 'study.delta.input.deltaType.option.positive', message: '只看正的' }),
  'study.delta.input.divergence': () => i18n._({ id: 'study.delta.input.divergence', message: '背离柱涂橙色' }),
  'study.delta.input.divergenceDots': () =>
    i18n._({ id: 'study.delta.input.divergenceDots', message: '主图上标背离点' }),
  'study.delta.input.filter': () => i18n._({ id: 'study.delta.input.filter', message: '最小 |Delta|' }),
  'study.delta.input.minimized': () => i18n._({ id: 'study.delta.input.minimized', message: '取绝对值' }),
  'study.delta.input.mode': () => i18n._({ id: 'study.delta.input.mode', message: '样式' }),
  'study.delta.input.mode.option.bars': () => i18n._({ id: 'study.delta.input.mode.option.bars', message: '美国线' }),
  'study.delta.input.mode.option.candles': () =>
    i18n._({ id: 'study.delta.input.mode.option.candles', message: '蜡烛' }),
  'study.delta.input.mode.option.highLow': () =>
    i18n._({ id: 'study.delta.input.mode.option.highLow', message: '高低柱' }),
  'study.delta.input.mode.option.histogram': () =>
    i18n._({ id: 'study.delta.input.mode.option.histogram', message: '柱状' }),
  'study.delta.plot.absorption': () => i18n._({ id: 'study.delta.plot.absorption', message: '吸收' }),
  'study.delta.plot.high': () => i18n._({ id: 'study.delta.plot.high', message: '最高' }),
  'study.delta.plot.low': () => i18n._({ id: 'study.delta.plot.low', message: '最低' }),
  'study.double-stochastic-bressert.input.length': () =>
    i18n._({ id: 'study.double-stochastic-bressert.input.length', message: '周期' }),
  'study.double-stochastic-bressert.input.lower': () =>
    i18n._({ id: 'study.double-stochastic-bressert.input.lower', message: '超卖线' }),
  'study.double-stochastic-bressert.input.smooth': () =>
    i18n._({ id: 'study.double-stochastic-bressert.input.smooth', message: '再平滑' }),
  'study.double-stochastic-bressert.input.smoothing': () =>
    i18n._({ id: 'study.double-stochastic-bressert.input.smoothing', message: 'EMA 平滑' }),
  'study.double-stochastic-bressert.input.upper': () =>
    i18n._({ id: 'study.double-stochastic-bressert.input.upper', message: '超买线' }),
  'study.double-stochastic-bressert.short': () =>
    i18n._({ id: 'study.double-stochastic-bressert.short', message: '布氏双随机' }),
  'study.double-stochastic.input.length': () => i18n._({ id: 'study.double-stochastic.input.length', message: '周期' }),
  'study.double-stochastic.input.lower': () => i18n._({ id: 'study.double-stochastic.input.lower', message: '超卖线' }),
  'study.double-stochastic.input.smoothing': () =>
    i18n._({ id: 'study.double-stochastic.input.smoothing', message: 'EMA 平滑' }),
  'study.double-stochastic.input.upper': () => i18n._({ id: 'study.double-stochastic.input.upper', message: '超买线' }),
  'study.dynamic-levels-channel.input.mode': () =>
    i18n._({ id: 'study.dynamic-levels-channel.input.mode', message: '计算方式' }),
  'study.dynamic-levels-channel.input.mode.option.delta': () =>
    i18n._({ id: 'study.dynamic-levels-channel.input.mode.option.delta', message: 'Delta（绝对值）' }),
  'study.dynamic-levels-channel.input.mode.option.negDelta': () =>
    i18n._({ id: 'study.dynamic-levels-channel.input.mode.option.negDelta', message: '负 Delta' }),
  'study.dynamic-levels-channel.input.mode.option.posDelta': () =>
    i18n._({ id: 'study.dynamic-levels-channel.input.mode.option.posDelta', message: '正 Delta' }),
  'study.dynamic-levels-channel.input.mode.option.volume': () =>
    i18n._({ id: 'study.dynamic-levels-channel.input.mode.option.volume', message: '成交量' }),
  'study.dynamic-levels-channel.input.period': () =>
    i18n._({ id: 'study.dynamic-levels-channel.input.period', message: '周期（根）' }),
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
  'study.exhaustion.input.amount': () => i18n._({ id: 'study.exhaustion.input.amount', message: '连着几档' }),
  'study.exhaustion.input.cells': () => i18n._({ id: 'study.exhaustion.input.cells', message: '涂格子' }),
  'study.exhaustion.input.mode': () => i18n._({ id: 'study.exhaustion.input.mode', message: '按什么算' }),
  'study.exhaustion.input.mode.option.ask': () =>
    i18n._({ id: 'study.exhaustion.input.mode.option.ask', message: 'Ask（从最高价往下）' }),
  'study.exhaustion.input.mode.option.bid': () =>
    i18n._({ id: 'study.exhaustion.input.mode.option.bid', message: 'Bid（从最低价往上）' }),
  'study.exhaustion.input.mode.option.bidAndAsk': () =>
    i18n._({ id: 'study.exhaustion.input.mode.option.bidAndAsk', message: 'Bid 与 Ask' }),
  'study.exhaustion.input.mode.option.volume': () =>
    i18n._({ id: 'study.exhaustion.input.mode.option.volume', message: '成交量（两头）' }),
  'study.exhaustion.short': () => i18n._({ id: 'study.exhaustion.short', message: '衰竭' }),
  'study.gaps.input.downColor': () => i18n._({ id: 'study.gaps.input.downColor', message: '向下缺口' }),
  'study.gaps.input.limitTrail': () => i18n._({ id: 'study.gaps.input.limitTrail', message: '限制缺口最长几根' }),
  'study.gaps.input.max': () => i18n._({ id: 'study.gaps.input.max', message: '最多显示几个缺口' }),
  'study.gaps.input.minDeviation': () => i18n._({ id: 'study.gaps.input.minDeviation', message: '最小偏离（%）' }),
  'study.gaps.input.partial': () => i18n._({ id: 'study.gaps.input.partial', message: '部分回补' }),
  'study.gaps.input.trailLength': () => i18n._({ id: 'study.gaps.input.trailLength', message: '最长几根' }),
  'study.gaps.input.upColor': () => i18n._({ id: 'study.gaps.input.upColor', message: '向上缺口' }),
  'study.gaps.short': () => i18n._({ id: 'study.gaps.short', message: '缺口' }),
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
  'study.imbalance-ratio.input.bottom': () =>
    i18n._({ id: 'study.imbalance-ratio.input.bottom', message: '显示下方数框（Delta ≥ 0 的柱）' }),
  'study.imbalance-ratio.input.difference': () =>
    i18n._({ id: 'study.imbalance-ratio.input.difference', message: '两边至少差多少（差不超过的不比）' }),
  'study.imbalance-ratio.input.ignoreZero': () =>
    i18n._({ id: 'study.imbalance-ratio.input.ignoreZero', message: '忽略零值' }),
  'study.imbalance-ratio.input.ratio': () =>
    i18n._({ id: 'study.imbalance-ratio.input.ratio', message: '失衡倍数（一边超过另一边几倍）' }),
  'study.imbalance-ratio.input.top': () =>
    i18n._({ id: 'study.imbalance-ratio.input.top', message: '显示上方数框（Delta < 0 的柱）' }),
  'study.imbalance-ratio.input.volume': () =>
    i18n._({ id: 'study.imbalance-ratio.input.volume', message: '失衡那一档至少多少量（0 不限）' }),
  'study.imbalance-ratio.short': () => i18n._({ id: 'study.imbalance-ratio.short', message: '失衡比率' }),
  'study.initial-balance.input.days': () =>
    i18n._({ id: 'study.initial-balance.input.days', message: '只算最近几个会话（0 是全部）' }),
  'study.initial-balance.input.extensions': () =>
    i18n._({ id: 'study.initial-balance.input.extensions', message: '延伸线' }),
  'study.initial-balance.input.openRange': () =>
    i18n._({ id: 'study.initial-balance.input.openRange', message: '开盘区间底色' }),
  'study.initial-balance.input.period': () => i18n._({ id: 'study.initial-balance.input.period', message: '区间长度' }),
  'study.initial-balance.input.periodType': () =>
    i18n._({ id: 'study.initial-balance.input.periodType', message: '区间按' }),
  'study.initial-balance.input.periodType.option.bars': () =>
    i18n._({ id: 'study.initial-balance.input.periodType.option.bars', message: '根数' }),
  'study.initial-balance.input.periodType.option.minutes': () =>
    i18n._({ id: 'study.initial-balance.input.periodType.option.minutes', message: '分钟' }),
  'study.initial-balance.input.session': () => i18n._({ id: 'study.initial-balance.input.session', message: '会话' }),
  'study.initial-balance.input.session.option.custom': () =>
    i18n._({ id: 'study.initial-balance.input.session.option.custom', message: '自定会话开始' }),
  'study.initial-balance.input.session.option.default': () =>
    i18n._({ id: 'study.initial-balance.input.session.option.default', message: '每个会话（UTC 日）' }),
  'study.initial-balance.input.sessionStart': () =>
    i18n._({ id: 'study.initial-balance.input.sessionStart', message: '自定会话开始（UTC 时）' }),
  'study.initial-balance.input.x1': () => i18n._({ id: 'study.initial-balance.input.x1', message: '延伸倍数 1' }),
  'study.initial-balance.input.x2': () => i18n._({ id: 'study.initial-balance.input.x2', message: '延伸倍数 2' }),
  'study.initial-balance.input.x3': () => i18n._({ id: 'study.initial-balance.input.x3', message: '延伸倍数 3' }),
  'study.kama.input.fast': () => i18n._({ id: 'study.kama.input.fast', message: '快线长度' }),
  'study.kama.input.length': () => i18n._({ id: 'study.kama.input.length', message: 'ER 长度' }),
  'study.kama.input.slow': () => i18n._({ id: 'study.kama.input.slow', message: '慢线长度' }),
  'study.kama.input.source': () => i18n._({ id: 'study.kama.input.source', message: '来源' }),
  'study.kd-fast.input.d': () => i18n._({ id: 'study.kd-fast.input.d', message: '%D 周期' }),
  'study.kd-fast.input.k': () => i18n._({ id: 'study.kd-fast.input.k', message: '%K 周期' }),
  'study.kd-fast.input.lower': () => i18n._({ id: 'study.kd-fast.input.lower', message: '超卖线' }),
  'study.kd-fast.input.upper': () => i18n._({ id: 'study.kd-fast.input.upper', message: '超买线' }),
  'study.kd-fast.short': () => i18n._({ id: 'study.kd-fast.short', message: '快速 KD' }),
  'study.kd-slow.input.d': () => i18n._({ id: 'study.kd-slow.input.d', message: '%D 周期' }),
  'study.kd-slow.input.k': () => i18n._({ id: 'study.kd-slow.input.k', message: '%K 周期' }),
  'study.kd-slow.input.lower': () => i18n._({ id: 'study.kd-slow.input.lower', message: '超卖线' }),
  'study.kd-slow.input.slow': () => i18n._({ id: 'study.kd-slow.input.slow', message: '慢 %D 周期' }),
  'study.kd-slow.input.upper': () => i18n._({ id: 'study.kd-slow.input.upper', message: '超买线' }),
  'study.kd-slow.short': () => i18n._({ id: 'study.kd-slow.short', message: '慢速 KD' }),
  'study.kdj.input.d': () => i18n._({ id: 'study.kdj.input.d', message: '%D 周期' }),
  'study.kdj.input.k': () => i18n._({ id: 'study.kdj.input.k', message: '%K 周期' }),
  'study.kdj.input.lower': () => i18n._({ id: 'study.kdj.input.lower', message: '超卖线' }),
  'study.kdj.input.slow': () => i18n._({ id: 'study.kdj.input.slow', message: '慢 %D 周期' }),
  'study.kdj.input.upper': () => i18n._({ id: 'study.kdj.input.upper', message: '超买线' }),
  'study.key-levels.input.showSr': () => i18n._({ id: 'study.key-levels.input.showSr', message: '成交密集区' }),
  'study.key-levels.input.showPivot': () => i18n._({ id: 'study.key-levels.input.showPivot', message: '枢轴点' }),
  'study.key-levels.input.showExtreme': () => i18n._({ id: 'study.key-levels.input.showExtreme', message: '前高前低' }),
  'study.key-levels.input.showBoll': () => i18n._({ id: 'study.key-levels.input.showBoll', message: '布林带' }),
  'study.key-levels.input.showKeltnerS': () =>
    i18n._({ id: 'study.key-levels.input.showKeltnerS', message: 'Keltner 短期' }),
  'study.key-levels.input.showKeltnerM': () =>
    i18n._({ id: 'study.key-levels.input.showKeltnerM', message: 'Keltner 中期' }),
  'study.key-levels.input.showKeltnerL': () =>
    i18n._({ id: 'study.key-levels.input.showKeltnerL', message: 'Keltner 长期' }),
  'study.key-levels.input.showAtr': () => i18n._({ id: 'study.key-levels.input.showAtr', message: 'ATR 波动通道' }),
  'study.key-levels.input.showGap': () => i18n._({ id: 'study.key-levels.input.showGap', message: '缺口位' }),
  'study.key-levels.input.showFib': () => i18n._({ id: 'study.key-levels.input.showFib', message: '斐波那契' }),
  'study.key-levels.input.showRound': () => i18n._({ id: 'study.key-levels.input.showRound', message: '整数关口' }),
  'study.key-levels.input.pivotRank': () =>
    i18n._({ id: 'study.key-levels.input.pivotRank', message: '枢轴点画到第几档' }),
  'study.key-levels.short': () => i18n._({ id: 'study.key-levels.short', message: '价位组' }),
  'study.key-levels.plot.boll-upper': () => i18n._({ id: 'study.key-levels.plot.boll-upper', message: '布林上轨' }),
  'study.key-levels.plot.boll-basis': () => i18n._({ id: 'study.key-levels.plot.boll-basis', message: '布林中轨' }),
  'study.key-levels.plot.boll-lower': () => i18n._({ id: 'study.key-levels.plot.boll-lower', message: '布林下轨' }),
  'study.key-levels.plot.keltner-s-upper': () =>
    i18n._({ id: 'study.key-levels.plot.keltner-s-upper', message: 'Keltner 短期上轨' }),
  'study.key-levels.plot.keltner-s-lower': () =>
    i18n._({ id: 'study.key-levels.plot.keltner-s-lower', message: 'Keltner 短期下轨' }),
  'study.key-levels.plot.keltner-m-upper': () =>
    i18n._({ id: 'study.key-levels.plot.keltner-m-upper', message: 'Keltner 中期上轨' }),
  'study.key-levels.plot.keltner-m-lower': () =>
    i18n._({ id: 'study.key-levels.plot.keltner-m-lower', message: 'Keltner 中期下轨' }),
  'study.key-levels.plot.keltner-l-upper': () =>
    i18n._({ id: 'study.key-levels.plot.keltner-l-upper', message: 'Keltner 长期上轨' }),
  'study.key-levels.plot.keltner-l-lower': () =>
    i18n._({ id: 'study.key-levels.plot.keltner-l-lower', message: 'Keltner 长期下轨' }),
  'study.key-levels.plot.atr-upper': () => i18n._({ id: 'study.key-levels.plot.atr-upper', message: 'ATR 上轨 +2' }),
  'study.key-levels.plot.atr-lower': () => i18n._({ id: 'study.key-levels.plot.atr-lower', message: 'ATR 下轨 −2' }),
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
  'study.limit-board.input.downSide': () =>
    i18n._({ id: 'study.limit-board.input.downSide', message: '标跌停一侧（跌停、翘板、天地板）' }),
  'study.limit-board.input.opened': () => i18n._({ id: 'study.limit-board.input.opened', message: '标炸板与翘板' }),
  'study.limit-board.short': () => i18n._({ id: 'study.limit-board.short', message: '涨跌停' }),
  'study.limit-board.text.boards': (values) =>
    i18n._({ id: 'study.limit-board.text.boards', message: '{n}板', values }),
  'study.limit-board.text.upPrice': (values) =>
    i18n._({ id: 'study.limit-board.text.upPrice', message: '涨停价 {price}（收盘 ≥ {at} 算涨停）', values }),
  'study.limit-board.text.downPrice': (values) =>
    i18n._({
      id: 'study.limit-board.text.downPrice',
      message: '跌停价 {price}（收盘 ≤ {at} 算跌停）· 涨跌幅 ±{percent}%',
      values,
    }),
  'study.limit-board.text.bar': (values) =>
    i18n._({ id: 'study.limit-board.text.bar', message: '最高 {high} · 最低 {low} · 收盘 {close}', values }),
  'study.limit-board.text.broken': () => i18n._({ id: 'study.limit-board.text.broken', message: '炸板' }),
  'study.limit-board.text.ceilingToFloor': () =>
    i18n._({ id: 'study.limit-board.text.ceilingToFloor', message: '天地板' }),
  'study.limit-board.text.dailyOnly': () =>
    i18n._({ id: 'study.limit-board.text.dailyOnly', message: '只在日 K 上标' }),
  'study.limit-board.text.down': () => i18n._({ id: 'study.limit-board.text.down', message: '跌停' }),
  'study.limit-board.text.downs': (values) =>
    i18n._({ id: 'study.limit-board.text.downs', message: '{n}连跌停', values }),
  'study.limit-board.text.first': () => i18n._({ id: 'study.limit-board.text.first', message: '首板' }),
  'study.limit-board.text.floorToCeiling': () =>
    i18n._({ id: 'study.limit-board.text.floorToCeiling', message: '地天板' }),
  'study.limit-board.text.noLimits': () =>
    i18n._({ id: 'study.limit-board.text.noLimits', message: '这个品种没有涨跌幅限制' }),
  'study.limit-board.text.recovery': () => i18n._({ id: 'study.limit-board.text.recovery', message: '翘板' }),
  'study.limit-board.text.verdictBroken': () =>
    i18n._({ id: 'study.limit-board.text.verdictBroken', message: '炸板：最高触及涨停，收盘没封住' }),
  'study.limit-board.text.verdictCeilingToFloor': (values) =>
    i18n._({
      id: 'study.limit-board.text.verdictCeilingToFloor',
      message: '天地板：盘中涨停，收在跌停 · 连续第 {n} 个跌停',
      values,
    }),
  'study.limit-board.text.verdictDown': (values) =>
    i18n._({ id: 'study.limit-board.text.verdictDown', message: '跌停 · 连续第 {n} 个', values }),
  'study.limit-board.text.verdictFloorToCeiling': (values) =>
    i18n._({
      id: 'study.limit-board.text.verdictFloorToCeiling',
      message: '地天板：盘中跌停，收在涨停 · 第 {n} 板',
      values,
    }),
  'study.limit-board.text.verdictRecovery': () =>
    i18n._({ id: 'study.limit-board.text.verdictRecovery', message: '翘板：最低触及跌停，收盘打开' }),
  'study.limit-board.text.verdictUp': (values) =>
    i18n._({ id: 'study.limit-board.text.verdictUp', message: '涨停 · 第 {n} 板', values }),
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
  'study.ma-price-cross.input.confirm': () => i18n._({ id: 'study.ma-price-cross.input.confirm', message: '确认根数' }),
  'study.ma-price-cross.input.length': () => i18n._({ id: 'study.ma-price-cross.input.length', message: '长度' }),
  'study.ma-price-cross.input.source': () => i18n._({ id: 'study.ma-price-cross.input.source', message: '来源' }),
  'study.ma-price-cross.input.type': () => i18n._({ id: 'study.ma-price-cross.input.type', message: '均线类型' }),
  'study.ma-price-cross.short': () => i18n._({ id: 'study.ma-price-cross.short', message: '价穿均线' }),
  'study.ma2-cross.input.fast': () => i18n._({ id: 'study.ma2-cross.input.fast', message: '快线长度' }),
  'study.ma2-cross.input.slow': () => i18n._({ id: 'study.ma2-cross.input.slow', message: '慢线长度' }),
  'study.ma2-cross.input.source': () => i18n._({ id: 'study.ma2-cross.input.source', message: '来源' }),
  'study.ma2-cross.input.type': () => i18n._({ id: 'study.ma2-cross.input.type', message: '均线类型' }),
  'study.ma2-cross.plot.fast': () => i18n._({ id: 'study.ma2-cross.plot.fast', message: '快线' }),
  'study.ma2-cross.plot.slow': () => i18n._({ id: 'study.ma2-cross.plot.slow', message: '慢线' }),
  'study.ma2-cross.short': () => i18n._({ id: 'study.ma2-cross.short', message: '双均线交叉' }),
  'study.macd.input.fast': () => i18n._({ id: 'study.macd.input.fast', message: '快线' }),
  'study.macd.input.oscillatorType': () => i18n._({ id: 'study.macd.input.oscillatorType', message: '震荡线均线类型' }),
  'study.macd.input.signal': () => i18n._({ id: 'study.macd.input.signal', message: '信号线' }),
  'study.macd.input.signalType': () => i18n._({ id: 'study.macd.input.signalType', message: '信号线均线类型' }),
  'study.macd.input.slow': () => i18n._({ id: 'study.macd.input.slow', message: '慢线' }),
  'study.macd.input.source': () => i18n._({ id: 'study.macd.input.source', message: '来源' }),
  'study.macd.plot.hist': (values) => i18n._({ id: 'study.macd.plot.hist', message: '柱', values }),
  'study.macd.plot.signal': (values) => i18n._({ id: 'study.macd.plot.signal', message: '信号', values }),
  'study.maximum-levels.input.length': () =>
    i18n._({ id: 'study.maximum-levels.input.length', message: '线长（像素）' }),
  'study.maximum-levels.input.lineWidth': () => i18n._({ id: 'study.maximum-levels.input.lineWidth', message: '线宽' }),
  'study.maximum-levels.input.period': () => i18n._({ id: 'study.maximum-levels.input.period', message: '时间段' }),
  'study.maximum-levels.input.period.option.contract': () =>
    i18n._({ id: 'study.maximum-levels.input.period.option.contract', message: '全部' }),
  'study.maximum-levels.input.period.option.currentDay': () =>
    i18n._({ id: 'study.maximum-levels.input.period.option.currentDay', message: '今天' }),
  'study.maximum-levels.input.period.option.currentMonth': () =>
    i18n._({ id: 'study.maximum-levels.input.period.option.currentMonth', message: '本月' }),
  'study.maximum-levels.input.period.option.currentWeek': () =>
    i18n._({ id: 'study.maximum-levels.input.period.option.currentWeek', message: '本周' }),
  'study.maximum-levels.input.period.option.lastDay': () =>
    i18n._({ id: 'study.maximum-levels.input.period.option.lastDay', message: '昨天' }),
  'study.maximum-levels.input.period.option.lastMonth': () =>
    i18n._({ id: 'study.maximum-levels.input.period.option.lastMonth', message: '上月' }),
  'study.maximum-levels.input.period.option.lastWeek': () =>
    i18n._({ id: 'study.maximum-levels.input.period.option.lastWeek', message: '上周' }),
  'study.maximum-levels.input.showText': () =>
    i18n._({ id: 'study.maximum-levels.input.showText', message: '线上写时间段' }),
  'study.maximum-levels.input.showValue': () =>
    i18n._({ id: 'study.maximum-levels.input.showValue', message: '线上写量' }),
  'study.maximum-levels.input.textOffset': () =>
    i18n._({ id: 'study.maximum-levels.input.textOffset', message: '字离右边（像素）' }),
  'study.maximum-levels.input.type': () => i18n._({ id: 'study.maximum-levels.input.type', message: '找哪一种最大' }),
  'study.maximum-levels.input.type.option.ask': () =>
    i18n._({ id: 'study.maximum-levels.input.type.option.ask', message: 'Ask（主动买）' }),
  'study.maximum-levels.input.type.option.bid': () =>
    i18n._({ id: 'study.maximum-levels.input.type.option.bid', message: 'Bid（主动卖）' }),
  'study.maximum-levels.input.type.option.negativeDelta': () =>
    i18n._({ id: 'study.maximum-levels.input.type.option.negativeDelta', message: '负 Delta' }),
  'study.maximum-levels.input.type.option.positiveDelta': () =>
    i18n._({ id: 'study.maximum-levels.input.type.option.positiveDelta', message: '正 Delta' }),
  'study.maximum-levels.input.type.option.ticks': () =>
    i18n._({ id: 'study.maximum-levels.input.type.option.ticks', message: '笔数' }),
  'study.maximum-levels.input.type.option.volume': () =>
    i18n._({ id: 'study.maximum-levels.input.type.option.volume', message: '成交量' }),
  'study.maximum-levels.short': () => i18n._({ id: 'study.maximum-levels.short', message: '最大价位' }),
  'study.maximum-levels.text.currentDay': () => i18n._({ id: 'study.maximum-levels.text.currentDay', message: '今天' }),
  'study.maximum-levels.text.lastDay': () => i18n._({ id: 'study.maximum-levels.text.lastDay', message: '昨天' }),
  'study.maximum-levels.text.currentWeek': () =>
    i18n._({ id: 'study.maximum-levels.text.currentWeek', message: '本周' }),
  'study.maximum-levels.text.lastWeek': () => i18n._({ id: 'study.maximum-levels.text.lastWeek', message: '上周' }),
  'study.maximum-levels.text.currentMonth': () =>
    i18n._({ id: 'study.maximum-levels.text.currentMonth', message: '本月' }),
  'study.maximum-levels.text.lastMonth': () => i18n._({ id: 'study.maximum-levels.text.lastMonth', message: '上月' }),
  'study.maximum-levels.text.contract': () => i18n._({ id: 'study.maximum-levels.text.contract', message: '全部' }),
  'study.mfi.input.length': () => i18n._({ id: 'study.mfi.input.length', message: '长度' }),
  'study.mfi.input.lower': () => i18n._({ id: 'study.mfi.input.lower', message: '超卖线' }),
  'study.mfi.input.upper': () => i18n._({ id: 'study.mfi.input.upper', message: '超买线' }),
  'study.moving-median.input.length': () => i18n._({ id: 'study.moving-median.input.length', message: '长度' }),
  'study.moving-median.input.source': () => i18n._({ id: 'study.moving-median.input.source', message: '来源' }),
  'study.pivots-high-low.input.highLabelColor': () =>
    i18n._({ id: 'study.pivots-high-low.input.highLabelColor', message: '高点 标签色' }),
  'study.pivots-high-low.input.highLeft': () =>
    i18n._({ id: 'study.pivots-high-low.input.highLeft', message: '高点 左边几根' }),
  'study.pivots-high-low.input.highRight': () =>
    i18n._({ id: 'study.pivots-high-low.input.highRight', message: '高点 右边几根' }),
  'study.pivots-high-low.input.highTextColor': () =>
    i18n._({ id: 'study.pivots-high-low.input.highTextColor', message: '高点 字色' }),
  'study.pivots-high-low.input.lowLabelColor': () =>
    i18n._({ id: 'study.pivots-high-low.input.lowLabelColor', message: '低点 标签色' }),
  'study.pivots-high-low.input.lowLeft': () =>
    i18n._({ id: 'study.pivots-high-low.input.lowLeft', message: '低点 左边几根' }),
  'study.pivots-high-low.input.lowRight': () =>
    i18n._({ id: 'study.pivots-high-low.input.lowRight', message: '低点 右边几根' }),
  'study.pivots-high-low.input.lowTextColor': () =>
    i18n._({ id: 'study.pivots-high-low.input.lowTextColor', message: '低点 字色' }),
  'study.pivots-high-low.short': () => i18n._({ id: 'study.pivots-high-low.short', message: '高低点枢轴' }),
  'study.pivots.input.back': () => i18n._({ id: 'study.pivots.input.back', message: '往回画几段' }),
  'study.pivots.input.color': () => i18n._({ id: 'study.pivots.input.color', message: '线色' }),
  'study.pivots.input.labelsPosition': () => i18n._({ id: 'study.pivots.input.labelsPosition', message: '标签位置' }),
  'study.pivots.input.labelsPosition.option.left': () =>
    i18n._({ id: 'study.pivots.input.labelsPosition.option.left', message: '左' }),
  'study.pivots.input.labelsPosition.option.right': () =>
    i18n._({ id: 'study.pivots.input.labelsPosition.option.right', message: '右' }),
  'study.pivots.input.showLabels': () => i18n._({ id: 'study.pivots.input.showLabels', message: '显示标签' }),
  'study.pivots.input.showPrices': () => i18n._({ id: 'study.pivots.input.showPrices', message: '显示价格' }),
  'study.pivots.input.timeframe': () => i18n._({ id: 'study.pivots.input.timeframe', message: '枢轴周期' }),
  'study.pivots.input.timeframe.option.12M': () =>
    i18n._({ id: 'study.pivots.input.timeframe.option.12M', message: '年' }),
  'study.pivots.input.timeframe.option.1D': () =>
    i18n._({ id: 'study.pivots.input.timeframe.option.1D', message: '日' }),
  'study.pivots.input.timeframe.option.1M': () =>
    i18n._({ id: 'study.pivots.input.timeframe.option.1M', message: '月' }),
  'study.pivots.input.timeframe.option.1W': () =>
    i18n._({ id: 'study.pivots.input.timeframe.option.1W', message: '周' }),
  'study.pivots.input.timeframe.option.3M': () =>
    i18n._({ id: 'study.pivots.input.timeframe.option.3M', message: '季' }),
  'study.pivots.input.timeframe.option.auto': () =>
    i18n._({ id: 'study.pivots.input.timeframe.option.auto', message: '自动' }),
  'study.pivots.input.type': () => i18n._({ id: 'study.pivots.input.type', message: '算法' }),
  'study.pivots.input.type.option.camarilla': () =>
    i18n._({ id: 'study.pivots.input.type.option.camarilla', message: 'Camarilla' }),
  'study.pivots.input.type.option.classic': () =>
    i18n._({ id: 'study.pivots.input.type.option.classic', message: 'Classic' }),
  'study.pivots.input.type.option.fibonacci': () =>
    i18n._({ id: 'study.pivots.input.type.option.fibonacci', message: 'Fibonacci' }),
  'study.pivots.input.type.option.traditional': () =>
    i18n._({ id: 'study.pivots.input.type.option.traditional', message: 'Traditional' }),
  'study.pivots.input.type.option.woodie': () =>
    i18n._({ id: 'study.pivots.input.type.option.woodie', message: 'Woodie' }),
  'study.pivots.input.width': () => i18n._({ id: 'study.pivots.input.width', message: '线宽' }),
  'study.pivots.short': () => i18n._({ id: 'study.pivots.short', message: '枢轴点' }),
  'study.pmo.input.length1': () => i18n._({ id: 'study.pmo.input.length1', message: '长度 1' }),
  'study.pmo.input.length2': () => i18n._({ id: 'study.pmo.input.length2', message: '长度 2' }),
  'study.pmo.input.signal': () => i18n._({ id: 'study.pmo.input.signal', message: '信号线长度' }),
  'study.pmo.input.source': () => i18n._({ id: 'study.pmo.input.source', message: '来源' }),
  'study.pmo.plot.signal': (values) => i18n._({ id: 'study.pmo.plot.signal', message: '信号线', values }),
  'study.psar.input.max': () => i18n._({ id: 'study.psar.input.max', message: '最大值' }),
  'study.psar.input.step': () => i18n._({ id: 'study.psar.input.step', message: '加速因子' }),
  'study.rsi-divergence.input.hidden': () => i18n._({ id: 'study.rsi-divergence.input.hidden', message: '隐藏背离' }),
  'study.rsi-divergence.input.left': () => i18n._({ id: 'study.rsi-divergence.input.left', message: '枢轴左侧根数' }),
  'study.rsi-divergence.input.length': () => i18n._({ id: 'study.rsi-divergence.input.length', message: '长度' }),
  'study.rsi-divergence.input.rangeLower': () =>
    i18n._({ id: 'study.rsi-divergence.input.rangeLower', message: '最少隔几根' }),
  'study.rsi-divergence.input.rangeUpper': () =>
    i18n._({ id: 'study.rsi-divergence.input.rangeUpper', message: '最多隔几根' }),
  'study.rsi-divergence.input.regular': () => i18n._({ id: 'study.rsi-divergence.input.regular', message: '常规背离' }),
  'study.rsi-divergence.input.right': () => i18n._({ id: 'study.rsi-divergence.input.right', message: '枢轴右侧根数' }),
  'study.rsi-divergence.input.source': () => i18n._({ id: 'study.rsi-divergence.input.source', message: '来源' }),
  'study.rsi-divergence.short': () => i18n._({ id: 'study.rsi-divergence.short', message: 'RSI 背离' }),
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
  'study.source.close': () => i18n._({ id: 'study.source.close', message: '收盘' }),
  'study.source.high': () => i18n._({ id: 'study.source.high', message: '最高' }),
  'study.source.hl2': () => i18n._({ id: 'study.source.hl2', message: '(高+低)/2' }),
  'study.source.hlc3': () => i18n._({ id: 'study.source.hlc3', message: '(高+低+收)/3' }),
  'study.source.low': () => i18n._({ id: 'study.source.low', message: '最低' }),
  'study.source.ohlc4': () => i18n._({ id: 'study.source.ohlc4', message: '(开+高+低+收)/4' }),
  'study.source.open': () => i18n._({ id: 'study.source.open', message: '开盘' }),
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
  'study.spread-volumes.input.count': () => i18n._({ id: 'study.spread-volumes.input.count', message: '画最近几段' }),
  'study.spread-volumes.input.offset': () =>
    i18n._({ id: 'study.spread-volumes.input.offset', message: '离最后一根柱（px）' }),
  'study.spread-volumes.input.spacing': () =>
    i18n._({ id: 'study.spread-volumes.input.spacing', message: '格间距（px）' }),
  'study.spread-volumes.input.width': () => i18n._({ id: 'study.spread-volumes.input.width', message: '格宽（px）' }),
  'study.spread-volumes.short': () => i18n._({ id: 'study.spread-volumes.short', message: '价差成交量' }),
  'study.stacked-imbalance.input.days': () =>
    i18n._({ id: 'study.stacked-imbalance.input.days', message: '只算最近几个会话（0 是全部）' }),
  'study.stacked-imbalance.input.ignoreZero': () =>
    i18n._({ id: 'study.stacked-imbalance.input.ignoreZero', message: '忽略零值' }),
  'study.stacked-imbalance.input.length': () =>
    i18n._({ id: 'study.stacked-imbalance.input.length', message: '线往右画几根（0 是画到被碰到）' }),
  'study.stacked-imbalance.input.lineWidth': () =>
    i18n._({ id: 'study.stacked-imbalance.input.lineWidth', message: '线宽' }),
  'study.stacked-imbalance.input.range': () =>
    i18n._({ id: 'study.stacked-imbalance.input.range', message: '连着几档' }),
  'study.stacked-imbalance.input.ratio': () =>
    i18n._({ id: 'study.stacked-imbalance.input.ratio', message: '失衡比例（%）' }),
  'study.stacked-imbalance.input.tillTouch': () =>
    i18n._({ id: 'study.stacked-imbalance.input.tillTouch', message: '画到被价格碰到' }),
  'study.stacked-imbalance.input.volume': () =>
    i18n._({ id: 'study.stacked-imbalance.input.volume', message: '失衡那一档至少多少量（0 不限）' }),
  'study.stacked-imbalance.short': () => i18n._({ id: 'study.stacked-imbalance.short', message: '堆叠失衡' }),
  'study.stochastic-dinapoli.input.d': () => i18n._({ id: 'study.stochastic-dinapoli.input.d', message: '%D 周期' }),
  'study.stochastic-dinapoli.input.k': () => i18n._({ id: 'study.stochastic-dinapoli.input.k', message: '%K 周期' }),
  'study.stochastic-dinapoli.input.lower': () =>
    i18n._({ id: 'study.stochastic-dinapoli.input.lower', message: '超卖线' }),
  'study.stochastic-dinapoli.input.slow': () =>
    i18n._({ id: 'study.stochastic-dinapoli.input.slow', message: '慢 %D 周期' }),
  'study.stochastic-dinapoli.input.upper': () =>
    i18n._({ id: 'study.stochastic-dinapoli.input.upper', message: '超买线' }),
  'study.stochastic-dinapoli.plot.fast': () => i18n._({ id: 'study.stochastic-dinapoli.plot.fast', message: '快线' }),
  'study.stochastic-dinapoli.plot.slow': () => i18n._({ id: 'study.stochastic-dinapoli.plot.slow', message: '慢线' }),
  'study.stochastic-dinapoli.short': () => i18n._({ id: 'study.stochastic-dinapoli.short', message: '迪纳波利随机' }),
  'study.stochastic-momentum.input.d': () => i18n._({ id: 'study.stochastic-momentum.input.d', message: '%D 周期' }),
  'study.stochastic-momentum.input.ema': () =>
    i18n._({ id: 'study.stochastic-momentum.input.ema', message: 'EMA 平滑' }),
  'study.stochastic-momentum.input.k': () => i18n._({ id: 'study.stochastic-momentum.input.k', message: '%K 周期' }),
  'study.stochastic-percentile.input.length': () =>
    i18n._({ id: 'study.stochastic-percentile.input.length', message: '周期' }),
  'study.stochastic-percentile.input.lower': () =>
    i18n._({ id: 'study.stochastic-percentile.input.lower', message: '超卖线' }),
  'study.stochastic-percentile.input.smoothing': () =>
    i18n._({ id: 'study.stochastic-percentile.input.smoothing', message: 'SMA 平滑' }),
  'study.stochastic-percentile.input.source': () =>
    i18n._({ id: 'study.stochastic-percentile.input.source', message: '来源' }),
  'study.stochastic-percentile.input.upper': () =>
    i18n._({ id: 'study.stochastic-percentile.input.upper', message: '超买线' }),
  'study.stochastic-percentile.plot.percentile': () =>
    i18n._({ id: 'study.stochastic-percentile.plot.percentile', message: '百分位' }),
  'study.stochastic.input.d': () => i18n._({ id: 'study.stochastic.input.d', message: '%D 平滑' }),
  'study.stochastic.input.k': () => i18n._({ id: 'study.stochastic.input.k', message: '%K 长度' }),
  'study.stochastic.input.lower': () => i18n._({ id: 'study.stochastic.input.lower', message: '超卖线' }),
  'study.stochastic.input.smooth': () => i18n._({ id: 'study.stochastic.input.smooth', message: '%K 平滑' }),
  'study.stochastic.input.upper': () => i18n._({ id: 'study.stochastic.input.upper', message: '超买线' }),
  'study.stochastic.short': () => i18n._({ id: 'study.stochastic.short', message: '随机 KD' }),
  'study.t3.input.factor': () => i18n._({ id: 'study.t3.input.factor', message: '体积因子' }),
  'study.t3.input.length': () => i18n._({ id: 'study.t3.input.length', message: '周期' }),
  'study.t3.input.source': () => i18n._({ id: 'study.t3.input.source', message: '来源' }),
  'study.triangular-ma.input.length': () => i18n._({ id: 'study.triangular-ma.input.length', message: '长度' }),
  'study.triangular-ma.input.source': () => i18n._({ id: 'study.triangular-ma.input.source', message: '来源' }),
  'study.unfinished-auction.input.askFilter': () =>
    i18n._({ id: 'study.unfinished-auction.input.askFilter', message: '最高价那档主动买至少（0 不限）' }),
  'study.unfinished-auction.input.bidFilter': () =>
    i18n._({ id: 'study.unfinished-auction.input.bidFilter', message: '最低价那档主动卖至少（0 不限）' }),
  'study.unfinished-auction.input.days': () =>
    i18n._({ id: 'study.unfinished-auction.input.days', message: '只算最近几个会话（0 是全部）' }),
  'study.unfinished-auction.input.lineWidth': () =>
    i18n._({ id: 'study.unfinished-auction.input.lineWidth', message: '线宽' }),
  'study.unfinished-auction.short': () => i18n._({ id: 'study.unfinished-auction.short', message: '未完成拍卖' }),
  'study.visible-average-price.input.priceLine': () =>
    i18n._({ id: 'study.visible-average-price.input.priceLine', message: '价格轴上标出' }),
  'study.visible-average-price.input.source': () =>
    i18n._({ id: 'study.visible-average-price.input.source', message: '来源' }),
  'study.visible-average-price.input.width': () =>
    i18n._({ id: 'study.visible-average-price.input.width', message: '线宽' }),
  'study.visible-average-price.short': () => i18n._({ id: 'study.visible-average-price.short', message: '可见区均价' }),
  'study.volume-bar-range-ratio.plot.vbrr': () =>
    i18n._({ id: 'study.volume-bar-range-ratio.plot.vbrr', message: '量程比' }),
  'study.volume-bar-range-ratio.short': () => i18n._({ id: 'study.volume-bar-range-ratio.short', message: '量程比' }),
  'study.volume-per-trade.plot.vpt': () => i18n._({ id: 'study.volume-per-trade.plot.vpt', message: '每笔' }),
  'study.volume-per-trade.short': () => i18n._({ id: 'study.volume-per-trade.short', message: '每笔量' }),
  'study.volume-profile-auto-anchored.input.anchor': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.anchor', message: '锚点' }),
  'study.volume-profile-auto-anchored.input.anchor.option.auto': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.anchor.option.auto', message: '自动' }),
  'study.volume-profile-auto-anchored.input.anchor.option.century': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.anchor.option.century', message: '百年' }),
  'study.volume-profile-auto-anchored.input.anchor.option.decade': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.anchor.option.decade', message: '十年' }),
  'study.volume-profile-auto-anchored.input.anchor.option.highestHigh': () =>
    i18n._({
      id: 'study.volume-profile-auto-anchored.input.anchor.option.highestHigh',
      message: '最高价最高（Highest high）',
    }),
  'study.volume-profile-auto-anchored.input.anchor.option.highestVolume': () =>
    i18n._({
      id: 'study.volume-profile-auto-anchored.input.anchor.option.highestVolume',
      message: '成交量最大（Highest volume）',
    }),
  'study.volume-profile-auto-anchored.input.anchor.option.lowestLow': () =>
    i18n._({
      id: 'study.volume-profile-auto-anchored.input.anchor.option.lowestLow',
      message: '最低价最低（Lowest low）',
    }),
  'study.volume-profile-auto-anchored.input.anchor.option.month': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.anchor.option.month', message: '月' }),
  'study.volume-profile-auto-anchored.input.anchor.option.quarter': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.anchor.option.quarter', message: '季' }),
  'study.volume-profile-auto-anchored.input.anchor.option.session': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.anchor.option.session', message: '时段（日）' }),
  'study.volume-profile-auto-anchored.input.anchor.option.week': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.anchor.option.week', message: '周' }),
  'study.volume-profile-auto-anchored.input.anchor.option.year': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.anchor.option.year', message: '年' }),
  'study.volume-profile-auto-anchored.input.developingPoc': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.developingPoc', message: '画动态 POC' }),
  'study.volume-profile-auto-anchored.input.developingVa': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.developingVa', message: '画动态价值区' }),
  'study.volume-profile-auto-anchored.input.extendPoc': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.extendPoc', message: 'POC 线画到图的右边' }),
  'study.volume-profile-auto-anchored.input.extendValueArea': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.extendValueArea', message: '价值区的线画到图的右边' }),
  'study.volume-profile-auto-anchored.input.layout': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.layout', message: '行怎么分' }),
  'study.volume-profile-auto-anchored.input.layout.option.rows': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.layout.option.rows', message: '按行数' }),
  'study.volume-profile-auto-anchored.input.layout.option.ticks': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.layout.option.ticks', message: '按每行几个最小价位' }),
  'study.volume-profile-auto-anchored.input.length': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.length', message: '找锚点的根数（最高、最低、最大量）' }),
  'study.volume-profile-auto-anchored.input.placement': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.placement', message: '画在' }),
  'study.volume-profile-auto-anchored.input.placement.option.left': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.placement.option.left', message: '左边' }),
  'study.volume-profile-auto-anchored.input.placement.option.right': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.placement.option.right', message: '右边' }),
  'study.volume-profile-auto-anchored.input.poc': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.poc', message: '画 POC 线' }),
  'study.volume-profile-auto-anchored.input.rows': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.rows', message: '行数 / 每行几个最小价位' }),
  'study.volume-profile-auto-anchored.input.valueArea': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.valueArea', message: '价值区（%）' }),
  'study.volume-profile-auto-anchored.input.valueAreaLines': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.valueAreaLines', message: '画价值区上下沿的线' }),
  'study.volume-profile-auto-anchored.input.volume': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.volume', message: '量' }),
  'study.volume-profile-auto-anchored.input.volume.option.total': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.volume.option.total', message: '总量' }),
  'study.volume-profile-auto-anchored.input.volume.option.trades': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.volume.option.trades', message: '笔数' }),
  'study.volume-profile-auto-anchored.input.volume.option.upDown': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.volume.option.upDown', message: '买卖' }),
  'study.volume-profile-auto-anchored.input.width': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.input.width', message: '最长的行占框宽（%）' }),
  'study.volume-profile-auto-anchored.plot.developingPoc': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.plot.developingPoc', message: '动态 POC' }),
  'study.volume-profile-auto-anchored.plot.developingVah': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.plot.developingVah', message: '动态价值区上沿' }),
  'study.volume-profile-auto-anchored.plot.developingVal': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.plot.developingVal', message: '动态价值区下沿' }),
  'study.volume-profile-auto-anchored.short': () =>
    i18n._({ id: 'study.volume-profile-auto-anchored.short', message: '自动锚定分布' }),
  'study.volume-profile-tpo.input.count': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.count', message: '只画最近几个时段（0 是全部）' }),
  'study.volume-profile-tpo.input.developingPoc': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.developingPoc', message: '画动态 POC' }),
  'study.volume-profile-tpo.input.developingVa': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.developingVa', message: '画动态价值区' }),
  'study.volume-profile-tpo.input.extendPoc': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.extendPoc', message: 'POC 线画到图的右边' }),
  'study.volume-profile-tpo.input.extendValueArea': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.extendValueArea', message: '价值区的线画到图的右边' }),
  'study.volume-profile-tpo.input.layout': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.layout', message: '行怎么分' }),
  'study.volume-profile-tpo.input.layout.option.rows': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.layout.option.rows', message: '按行数' }),
  'study.volume-profile-tpo.input.layout.option.ticks': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.layout.option.ticks', message: '按每行几个最小价位' }),
  'study.volume-profile-tpo.input.period': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.period', message: '时段' }),
  'study.volume-profile-tpo.input.period.option.day': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.period.option.day', message: '日' }),
  'study.volume-profile-tpo.input.period.option.h1': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.period.option.h1', message: '1 小时' }),
  'study.volume-profile-tpo.input.period.option.h2': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.period.option.h2', message: '2 小时' }),
  'study.volume-profile-tpo.input.period.option.h4': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.period.option.h4', message: '4 小时' }),
  'study.volume-profile-tpo.input.period.option.h6': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.period.option.h6', message: '6 小时' }),
  'study.volume-profile-tpo.input.period.option.month': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.period.option.month', message: '月' }),
  'study.volume-profile-tpo.input.period.option.week': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.period.option.week', message: '周' }),
  'study.volume-profile-tpo.input.placement': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.placement', message: '从时段的哪边画' }),
  'study.volume-profile-tpo.input.placement.option.left': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.placement.option.left', message: '左边（开始）' }),
  'study.volume-profile-tpo.input.placement.option.right': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.placement.option.right', message: '右边（结束）' }),
  'study.volume-profile-tpo.input.poc': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.poc', message: '画 POC 线' }),
  'study.volume-profile-tpo.input.rows': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.rows', message: '行数 / 每行几个最小价位' }),
  'study.volume-profile-tpo.input.sessionStart': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.sessionStart', message: '日、周从几点开始（UTC）' }),
  'study.volume-profile-tpo.input.valueArea': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.valueArea', message: '价值区（%）' }),
  'study.volume-profile-tpo.input.valueAreaLines': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.valueAreaLines', message: '画价值区上下沿的线' }),
  'study.volume-profile-tpo.input.volume': () => i18n._({ id: 'study.volume-profile-tpo.input.volume', message: '量' }),
  'study.volume-profile-tpo.input.volume.option.total': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.volume.option.total', message: '总量' }),
  'study.volume-profile-tpo.input.volume.option.trades': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.volume.option.trades', message: '笔数' }),
  'study.volume-profile-tpo.input.volume.option.upDown': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.volume.option.upDown', message: '买卖' }),
  'study.volume-profile-tpo.input.width': () =>
    i18n._({ id: 'study.volume-profile-tpo.input.width', message: '最长的行占框宽（%）' }),
  'study.volume-profile-tpo.plot.developingPoc': () =>
    i18n._({ id: 'study.volume-profile-tpo.plot.developingPoc', message: '动态 POC' }),
  'study.volume-profile-tpo.plot.developingVah': () =>
    i18n._({ id: 'study.volume-profile-tpo.plot.developingVah', message: '动态价值区上沿' }),
  'study.volume-profile-tpo.plot.developingVal': () =>
    i18n._({ id: 'study.volume-profile-tpo.plot.developingVal', message: '动态价值区下沿' }),
  'study.volume-profile-tpo.short': () => i18n._({ id: 'study.volume-profile-tpo.short', message: '成交量分布' }),
  'study.volume-profile-visible.input.developingPoc': () =>
    i18n._({ id: 'study.volume-profile-visible.input.developingPoc', message: '画动态 POC' }),
  'study.volume-profile-visible.input.developingVa': () =>
    i18n._({ id: 'study.volume-profile-visible.input.developingVa', message: '画动态价值区' }),
  'study.volume-profile-visible.input.extendPoc': () =>
    i18n._({ id: 'study.volume-profile-visible.input.extendPoc', message: 'POC 线画到图的右边' }),
  'study.volume-profile-visible.input.extendValueArea': () =>
    i18n._({ id: 'study.volume-profile-visible.input.extendValueArea', message: '价值区的线画到图的右边' }),
  'study.volume-profile-visible.input.layout': () =>
    i18n._({ id: 'study.volume-profile-visible.input.layout', message: '行怎么分' }),
  'study.volume-profile-visible.input.layout.option.rows': () =>
    i18n._({ id: 'study.volume-profile-visible.input.layout.option.rows', message: '按行数' }),
  'study.volume-profile-visible.input.layout.option.ticks': () =>
    i18n._({ id: 'study.volume-profile-visible.input.layout.option.ticks', message: '按每行几个最小价位' }),
  'study.volume-profile-visible.input.placement': () =>
    i18n._({ id: 'study.volume-profile-visible.input.placement', message: '画在' }),
  'study.volume-profile-visible.input.placement.option.left': () =>
    i18n._({ id: 'study.volume-profile-visible.input.placement.option.left', message: '左边' }),
  'study.volume-profile-visible.input.placement.option.right': () =>
    i18n._({ id: 'study.volume-profile-visible.input.placement.option.right', message: '右边' }),
  'study.volume-profile-visible.input.poc': () =>
    i18n._({ id: 'study.volume-profile-visible.input.poc', message: '画 POC 线' }),
  'study.volume-profile-visible.input.rows': () =>
    i18n._({ id: 'study.volume-profile-visible.input.rows', message: '行数 / 每行几个最小价位' }),
  'study.volume-profile-visible.input.valueArea': () =>
    i18n._({ id: 'study.volume-profile-visible.input.valueArea', message: '价值区（%）' }),
  'study.volume-profile-visible.input.valueAreaLines': () =>
    i18n._({ id: 'study.volume-profile-visible.input.valueAreaLines', message: '画价值区上下沿的线' }),
  'study.volume-profile-visible.input.volume': () =>
    i18n._({ id: 'study.volume-profile-visible.input.volume', message: '量' }),
  'study.volume-profile-visible.input.volume.option.total': () =>
    i18n._({ id: 'study.volume-profile-visible.input.volume.option.total', message: '总量' }),
  'study.volume-profile-visible.input.volume.option.trades': () =>
    i18n._({ id: 'study.volume-profile-visible.input.volume.option.trades', message: '笔数' }),
  'study.volume-profile-visible.input.volume.option.upDown': () =>
    i18n._({ id: 'study.volume-profile-visible.input.volume.option.upDown', message: '买卖' }),
  'study.volume-profile-visible.input.width': () =>
    i18n._({ id: 'study.volume-profile-visible.input.width', message: '最长的行占框宽（%）' }),
  'study.volume-profile-visible.plot.developingPoc': () =>
    i18n._({ id: 'study.volume-profile-visible.plot.developingPoc', message: '动态 POC' }),
  'study.volume-profile-visible.plot.developingVah': () =>
    i18n._({ id: 'study.volume-profile-visible.plot.developingVah', message: '动态价值区上沿' }),
  'study.volume-profile-visible.plot.developingVal': () =>
    i18n._({ id: 'study.volume-profile-visible.plot.developingVal', message: '动态价值区下沿' }),
  'study.volume-profile-visible.short': () =>
    i18n._({ id: 'study.volume-profile-visible.short', message: '可见范围分布' }),
  'study.volume-ratio.input.length': () => i18n._({ id: 'study.volume-ratio.input.length', message: '前几天的均量' }),
  'study.volume-ratio.plot.ratio': (values) => i18n._({ id: 'study.volume-ratio.plot.ratio', message: '量比', values }),
  'study.volume-ratio.short': () => i18n._({ id: 'study.volume-ratio.short', message: '量比' }),
  'study.pivot-points-high-low-multi-time-frame.text.lowerTimeframe': () =>
    i18n._({
      id: 'study.pivot-points-high-low-multi-time-frame.text.lowerTimeframe',
      message: '周期比图表短，按图表周期算',
    }),
  'study.volume-ratio.text.dailyOnly': () =>
    i18n._({ id: 'study.volume-ratio.text.dailyOnly', message: '只在日 K 上算' }),
  'study.volume-ratio.text.projected': (values) =>
    i18n._({ id: 'study.volume-ratio.text.projected', message: '折算中 · 已过 {n} 分钟', values }),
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
  'study.volume.input.ma2': () => i18n._({ id: 'study.volume.input.ma2', message: '第二条均线长度（0 = 不画）' }),
  'study.volume.plot.ma': (values) => i18n._({ id: 'study.volume.plot.ma', message: '均量', values }),
  'study.volume.plot.ma2': (values) => i18n._({ id: 'study.volume.plot.ma2', message: '均量 2', values }),
  'study.volume.plot.volume': (values) => i18n._({ id: 'study.volume.plot.volume', message: '量', values }),
  'study.vsa-better-volume.input.blue': () => i18n._({ id: 'study.vsa-better-volume.input.blue', message: '普通' }),
  'study.vsa-better-volume.input.green': () =>
    i18n._({ id: 'study.vsa-better-volume.input.green', message: '高量低幅' }),
  'study.vsa-better-volume.input.lookBack': () =>
    i18n._({ id: 'study.vsa-better-volume.input.lookBack', message: '回看根数' }),
  'study.vsa-better-volume.input.magenta': () =>
    i18n._({ id: 'study.vsa-better-volume.input.magenta', message: '高潮且低幅' }),
  'study.vsa-better-volume.input.period': () =>
    i18n._({ id: 'study.vsa-better-volume.input.period', message: '平均线根数' }),
  'study.vsa-better-volume.input.red': () => i18n._({ id: 'study.vsa-better-volume.input.red', message: '上涨高潮' }),
  'study.vsa-better-volume.input.white': () =>
    i18n._({ id: 'study.vsa-better-volume.input.white', message: '下跌高潮' }),
  'study.vsa-better-volume.input.yellow': () => i18n._({ id: 'study.vsa-better-volume.input.yellow', message: '低量' }),
  'study.vsa-better-volume.plot.volume': () => i18n._({ id: 'study.vsa-better-volume.plot.volume', message: '成交量' }),
  'study.vsa-better-volume.short': () => i18n._({ id: 'study.vsa-better-volume.short', message: 'VSA 优选成交量' }),
  'study.vsa-wsd.input.period': () => i18n._({ id: 'study.vsa-wsd.input.period', message: '均线周期' }),
  'study.vsa-wsd.plot.average': () => i18n._({ id: 'study.vsa-wsd.plot.average', message: '均线' }),
  'study.vsa-wsd.plot.buy': () => i18n._({ id: 'study.vsa-wsd.plot.buy', message: '买点' }),
  'study.vsa-wsd.plot.lower': () => i18n._({ id: 'study.vsa-wsd.plot.lower', message: '下影' }),
  'study.vsa-wsd.plot.neutral': () => i18n._({ id: 'study.vsa-wsd.plot.neutral', message: '中性点' }),
  'study.vsa-wsd.plot.range': () => i18n._({ id: 'study.vsa-wsd.plot.range', message: '高低差' }),
  'study.vsa-wsd.plot.sell': () => i18n._({ id: 'study.vsa-wsd.plot.sell', message: '卖点' }),
  'study.vsa-wsd.plot.upper': () => i18n._({ id: 'study.vsa-wsd.plot.upper', message: '上影' }),
  'study.vwap-twap.input.anchor': () => i18n._({ id: 'study.vwap-twap.input.anchor', message: '重置周期' }),
  'study.vwap-twap.input.anchor.option.day': () =>
    i18n._({ id: 'study.vwap-twap.input.anchor.option.day', message: '日' }),
  'study.vwap-twap.input.anchor.option.month': () =>
    i18n._({ id: 'study.vwap-twap.input.anchor.option.month', message: '月' }),
  'study.vwap-twap.input.anchor.option.week': () =>
    i18n._({ id: 'study.vwap-twap.input.anchor.option.week', message: '周' }),
  'study.vwap-twap.input.band1': () => i18n._({ id: 'study.vwap-twap.input.band1', message: '带 1 倍数' }),
  'study.vwap-twap.input.band2': () => i18n._({ id: 'study.vwap-twap.input.band2', message: '带 2 倍数' }),
  'study.vwap-twap.input.source': () => i18n._({ id: 'study.vwap-twap.input.source', message: '来源' }),
  'study.vwap-twap.plot.lower1': () => i18n._({ id: 'study.vwap-twap.plot.lower1', message: '下带 1' }),
  'study.vwap-twap.plot.lower2': () => i18n._({ id: 'study.vwap-twap.plot.lower2', message: '下带 2' }),
  'study.vwap-twap.plot.upper1': () => i18n._({ id: 'study.vwap-twap.plot.upper1', message: '上带 1' }),
  'study.vwap-twap.plot.upper2': () => i18n._({ id: 'study.vwap-twap.plot.upper2', message: '上带 2' }),
  'study.zigzag.input.depth': () => i18n._({ id: 'study.zigzag.input.depth', message: '枢轴腿' }),
  'study.zigzag.input.deviation': () => i18n._({ id: 'study.zigzag.input.deviation', message: '反转价格偏离（%）' }),
  'study.zigzag.input.extendLast': () => i18n._({ id: 'study.zigzag.input.extendLast', message: '延伸到最后一根' }),
  'study.zigzag.input.lineColor': () => i18n._({ id: 'study.zigzag.input.lineColor', message: '线色' }),
  'study.zigzag.input.priceDiff': () => i18n._({ id: 'study.zigzag.input.priceDiff', message: '价格变化按' }),
  'study.zigzag.input.priceDiff.option.Absolute': () =>
    i18n._({ id: 'study.zigzag.input.priceDiff.option.Absolute', message: '价差' }),
  'study.zigzag.input.priceDiff.option.Percent': () =>
    i18n._({ id: 'study.zigzag.input.priceDiff.option.Percent', message: '百分比' }),
  'study.zigzag.input.showChange': () => i18n._({ id: 'study.zigzag.input.showChange', message: '显示反转价格变化' }),
  'study.zigzag.input.showPrice': () => i18n._({ id: 'study.zigzag.input.showPrice', message: '显示反转价' }),
  'study.zigzag.input.showVolume': () => i18n._({ id: 'study.zigzag.input.showVolume', message: '显示累计成交量' }),
  'study.zlema.input.length': () => i18n._({ id: 'study.zlema.input.length', message: '长度' }),
  'study.zlema.input.source': () => i18n._({ id: 'study.zlema.input.source', message: '来源' }),
  'study.trend-candles.short': () => i18n._({ id: 'study.trend-candles.short', message: '趋势 K 线' }),
  'study.trend-candles.input.fast': () => i18n._({ id: 'study.trend-candles.input.fast', message: '快线周期' }),
  'study.trend-candles.input.slow': () => i18n._({ id: 'study.trend-candles.input.slow', message: '慢线周期' }),
  'study.trend-candles.plot.fast': () => i18n._({ id: 'study.trend-candles.plot.fast', message: '快线' }),
  'study.trend-candles.plot.slow': () => i18n._({ id: 'study.trend-candles.plot.slow', message: '慢线' }),
  'study.trend-candles.text.up': (values) =>
    i18n._({ id: 'study.trend-candles.text.up', message: '上涨 · 已持续 {n} 根', values }),
  'study.trend-candles.text.down': (values) =>
    i18n._({ id: 'study.trend-candles.text.down', message: '下跌 · 已持续 {n} 根', values }),
  'study.trend-candles.text.middle': (values) =>
    i18n._({ id: 'study.trend-candles.text.middle', message: '震荡 · 已持续 {n} 根', values }),
  'study.session-color.short': () => i18n._({ id: 'study.session-color.short', message: '时段框' }),
  'study.session-color.text.intraday': () =>
    i18n._({ id: 'study.session-color.text.intraday', message: '只在日内周期显示' }),
  'study.session-color.text.asia': () => i18n._({ id: 'study.session-color.text.asia', message: '亚洲' }),
  'study.session-color.input.asiaStart': () =>
    i18n._({ id: 'study.session-color.input.asiaStart', message: '亚洲开始（UTC）' }),
  'study.session-color.input.asiaEnd': () =>
    i18n._({ id: 'study.session-color.input.asiaEnd', message: '亚洲结束（UTC）' }),
  'study.session-color.text.london': () => i18n._({ id: 'study.session-color.text.london', message: '伦敦' }),
  'study.session-color.input.londonStart': () =>
    i18n._({ id: 'study.session-color.input.londonStart', message: '伦敦开始（冬令时 UTC）' }),
  'study.session-color.input.londonEnd': () =>
    i18n._({ id: 'study.session-color.input.londonEnd', message: '伦敦结束（冬令时 UTC）' }),
  'study.session-color.text.ny': () => i18n._({ id: 'study.session-color.text.ny', message: '纽约' }),
  'study.session-color.input.nyStart': () =>
    i18n._({ id: 'study.session-color.input.nyStart', message: '纽约开始（冬令时 UTC）' }),
  'study.session-color.input.nyEnd': () =>
    i18n._({ id: 'study.session-color.input.nyEnd', message: '纽约结束（冬令时 UTC）' }),
  'study.supply-demand-zones.short': () => i18n._({ id: 'study.supply-demand-zones.short', message: '供需区' }),
  'study.supply-demand-zones.input.left': () =>
    i18n._({ id: 'study.supply-demand-zones.input.left', message: '左侧根数' }),
  'study.supply-demand-zones.input.right': () =>
    i18n._({ id: 'study.supply-demand-zones.input.right', message: '右侧确认根数' }),
  'study.supply-demand-zones.text.waiting': () =>
    i18n._({ id: 'study.supply-demand-zones.text.waiting', message: '等待高低点确认' }),
  'study.volume-heat-hours.short': () => i18n._({ id: 'study.volume-heat-hours.short', message: '整点量热' }),
  'study.volume-heat-hours.input.threshold': () =>
    i18n._({ id: 'study.volume-heat-hours.input.threshold', message: '标注放量倍数' }),
  'study.volume-heat-hours.text.short': () =>
    i18n._({ id: 'study.volume-heat-hours.text.short', message: '请切到 1 小时以下' }),
  'study.volume-heat-hours.text.history': () =>
    i18n._({ id: 'study.volume-heat-hours.text.history', message: '缺少连续 24 小时成交量' }),
  'study.volume-heat-hours.text.zero': () =>
    i18n._({ id: 'study.volume-heat-hours.text.zero', message: '平均小时量为零' }),
  'study.volume-heat-hours.text.missing': () =>
    i18n._({ id: 'study.volume-heat-hours.text.missing', message: '本小时成交量不全' }),
}

/** 一条指标文字；这里没有的返回 undefined，图表包用它自带的英文默认。 */
export const studyLabel = (id: string, values?: Values): string | undefined => STUDY_LABELS[id]?.(values)

/** 这个文件里所有的 id（单测对照图表包的输入用）。 */
export const studyLabelIds = (): string[] => Object.keys(STUDY_LABELS)
