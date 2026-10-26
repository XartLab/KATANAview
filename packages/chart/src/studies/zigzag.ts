// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { calculate as zigzagCalculate } from './pine/vendor/standard/zigzag'
import { decimalPlaces } from './decimals'
import {
  emptyOutput,
  type MarkSegment,
  type MarkShape,
  type StudyEnv,
  type StudyInputs,
  type StudyOutput,
} from './types'

// 之字转向（Zig Zag，照 TradingView 帮助中心 https://www.tradingview.com/support/solutions/43000591664/ ，2026-10-26 读）：
// 「枢轴腿」（Pivot legs）是确认一个枢轴要的总根数，左右各一半（向下取整）；只在高低交替、反转幅度不小于「反转价格偏离（%）」
// 的枢轴之间连线；同方向更远的新枢轴替换上一个点。标签：高点上方绿字、低点下方红字，可写反转价、价格变化与累计成交量。
// 算法不自己写：用搬来的 lightweight-charts-indicators 的 Zig Zag（./pine/vendor/standard/zigzag.ts，MIT，底下是 oakscriptjs 的
// ZigZag 库，照 TradingView 的 ZigZag library v7 / v8），这里只把它的画图对象（line.new、label.new）译成我们的输出：
// - 连线：线段的端点都在 K 线上，每条腿照原样出一段斜线段（marks.segments），画的时候两端各自按价格轴换算再连直线；不按价格逐根插值
//   成一条线（对数轴上逐根换算的插值是弯的：端点 100 与 400，插值中点 250，屏幕上直线的中点是 200）。第一个枢轴之前空着。
// - 标签：画在端点那根的高点之上 / 低点之下，不要底色（Pine 的 label.style_none）。上游把成交量另起一行，我们的标签只写一行，
//   用空格接在后面。上游没有品种信息，价格按固定最小价位 0.01 写两位（0.00123 写成 0.00）；我们按品种的最小价位（env.tick）实际的
//   小数位重写反转价与绝对变化，不知道最小价位时跟枢轴点一样写两位；百分比与成交量照上游的写法。
// 默认值照上游（偏离 5%、枢轴腿 10、线色 #2962FF、延伸到最后一根、三项标签都显示）；帮助页没写默认，待核对。
// 上游的「延伸到最后一根」是实线；帮助页现在的说法是「计算预测枢轴」（虚线、每根都可能变），我们照上游画实线（待核对）。

/** 时间 → K 线序号。 */
const indexOf = (bars: readonly Bar[]) => {
  const map = new Map<number, number>()
  bars.forEach((bar, index) => map.set(bar.time, index))
  return (time: number) => map.get(time)
}

/**
 * 按最小价位重写一个标签：start、end 是这条腿两端的价格，upstream 是上游写好的文字（「价 (变化) \n成交量」，各部分按开关有无）。
 * 百分比变化与成交量从上游的文字里原样取。
 */
function labelText(upstream: string, start: number, end: number, inputs: StudyInputs, digits: number) {
  const format = (value: number) => {
    const text = value.toFixed(digits)
    return Number(text) === 0 ? (0).toFixed(digits) : text
  }
  const parts: string[] = []
  if (inputs.showPrice === true) parts.push(format(end))
  if (inputs.showChange === true) {
    if (inputs.priceDiff === 'Percent') parts.push(/\([^)]*\)/.exec(upstream)?.[0] ?? '')
    else {
      const diff = end - start
      parts.push(`(${diff > 0 && Number(format(diff)) !== 0 ? '+' : ''}${format(diff)})`)
    }
  }
  const newline = upstream.indexOf('\n')
  if (inputs.showVolume === true && newline >= 0) parts.push(upstream.slice(newline + 1).trim())
  return parts.filter(Boolean).join(' ')
}

export function zigzag(bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv): StudyOutput {
  if (bars.length === 0) return emptyOutput()
  const result = zigzagCalculate(bars.slice(), {
    deviation: Number(inputs.deviation),
    depth: Number(inputs.depth),
    lineColor: String(inputs.lineColor),
    extendLast: inputs.extendLast === true,
    showPrice: inputs.showPrice === true,
    showVolume: inputs.showVolume === true,
    showChange: inputs.showChange === true,
    priceDiff: inputs.priceDiff === 'Percent' ? 'Percent' : 'Absolute',
  })
  const at = indexOf(bars)
  const color = String(inputs.lineColor)
  const segments: MarkSegment[] = []
  for (const line of result.lines) {
    const from = at(line.time1)
    const to = at(line.time2)
    // 上游给第一个枢轴的那条线长度是 0（起点终点同一根），画不出东西，不要。
    if (from === undefined || to === undefined || from === to) continue
    segments.push({ from, fromPrice: line.price1, to, toPrice: line.price2, color, width: 2 })
  }
  const digits = env.tick > 0 ? decimalPlaces(env.tick) : 2
  const shapes: MarkShape[] = []
  // 上游每个枢轴先出一条线、再出它的标签，两边一一对应：标签的变化 = 这条线终点价 − 起点价。
  for (const [k, label] of result.labels.entries()) {
    const line = result.lines[k]
    const index = at(label.time)
    if (index === undefined) continue
    shapes.push({
      index,
      position: label.yloc === 'abovebar' ? 'above' : 'below',
      shape: 'label',
      color: 'transparent',
      textColor: label.textColor ?? color,
      text: labelText(label.text, line.price1, line.price2, inputs, digits),
    })
  }
  const marks = { ...(segments.length > 0 ? { segments } : {}), ...(shapes.length > 0 ? { shapes } : {}) }
  return segments.length > 0 || shapes.length > 0 ? { ...emptyOutput(), marks } : emptyOutput()
}
