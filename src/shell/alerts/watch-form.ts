// SPDX-License-Identifier: AGPL-3.0-only
import {
  conditionKind,
  isBand,
  type AlertCondition,
  type AlertRule,
  type AlertWatchDraft,
  type ConditionKind,
  type PriceAlert,
  type WatchTiming,
} from '@katanaview/alerts'
import type { WatchLine, WatchOffer } from '../../panels/kit/alerts/watch-offer'
import { studyAhead } from '@katanaview/chart'
import { autoCondition } from './alert-form'

// 建提醒窗里看图上指标、画线、策略信号的那几格（#1991）：看哪条、什么条件、跟谁比、收盘后还是盘中实时。
// 照 TradingView 的 Condition 一栏：第一格选指标的哪条线，第二格选条件，第三格选一个数或另一条线。

export type WatchForm = {
  left: number
  /** 跟谁比：lines 的下标；'value' 一个数（或一段）；'line' 右键的那条画线。 */
  right: number | 'value' | 'line'
  condition: AlertCondition
  value: number
  upper: number
  timing: WatchTiming
}

/** 选好的两边能用哪几类条件。 */
export function watchKinds(offer: WatchOffer, form: Pick<WatchForm, 'left' | 'right'>): ConditionKind[] {
  if (offer.lines[form.left]!.mark) return ['signal']
  if (form.right === 'line') return [isBand(offer.line!.line) ? 'channel' : 'level']
  return form.right === 'value' ? ['level', 'channel'] : ['level']
}

/** 第三格能选的另一条线：自己和只出现一下的标记不算。 */
export const rightLines = (offer: WatchOffer, left: number): { line: WatchLine; index: number }[] =>
  offer.lines.flatMap((line, index) => (index === left || line.mark ? [] : [{ line, index }]))

/** 选的线往左平移了几根：这一根的值要等后面几根收了才有，没有盘中的值可判。 */
export const waitsFor = (offer: WatchOffer, form: Pick<WatchForm, 'left' | 'right'>): number =>
  Math.max(
    ...[offer.lines[form.left], typeof form.right === 'number' ? offer.lines[form.right] : undefined].map((line) =>
      line?.series.kind === 'study' ? studyAhead(line.series.study, line.series.inputs, line.series.plot) : 0,
    ),
  )

/** 换了两边之后条件配不上的，换成那一类最常用的：线是穿越，通道是进入，跟数比照现在在哪一边。 */
function settle(offer: WatchOffer, chosen: WatchForm): WatchForm {
  const form: WatchForm = waitsFor(offer, chosen) > 0 ? { ...chosen, timing: 'close' } : chosen
  const kinds = watchKinds(offer, form)
  if (kinds.includes(conditionKind(form.condition))) return form
  if (kinds[0] === 'signal') return { ...form, condition: 'signal' }
  if (kinds[0] === 'channel') return { ...form, condition: 'enter' }
  return {
    ...form,
    condition: form.right === 'value' ? autoCondition(form.value, offer.lines[form.left]!.last) : 'cross',
  }
}

/** 区间的默认上沿：下沿往上 1%（起步值，待定：TradingView 的帮助页没写默认区间）；0 附近没有比例可言，加 1。 */
const above = (value: number) => (value === 0 ? 1 : Number((value + Math.abs(value) * 0.01).toPrecision(6)))
/** 填进数字框的默认数：指标算出来的有十几位小数，留六位有效数字。 */
const tidy = (value: number) => Number(value.toPrecision(6))

export function initialWatch(offer: WatchOffer, editing: PriceAlert | null): WatchForm {
  const value = editing?.watch ? editing.price : tidy(offer.value ?? offer.lines[offer.left]!.last ?? 0)
  const form: WatchForm = {
    left: offer.left,
    right: offer.line ? 'line' : offer.right,
    condition: editing?.watch ? editing.condition : 'signal',
    value,
    upper: editing?.upper ?? above(value),
    timing: editing?.watch?.timing ?? 'close',
  }
  return settle(offer, form)
}

export function chooseLeft(offer: WatchOffer, form: WatchForm, left: number): WatchForm {
  const same = form.right === left
  const last = offer.lines[left]!.last
  const right = same ? 'value' : form.right
  // 换了一条线，原来那个数是照上一条线填的，跟着换。
  const value = right === 'value' && last !== null ? tidy(last) : form.value
  return settle(offer, { ...form, left, right, value, upper: value === form.value ? form.upper : above(value) })
}

export const chooseRight = (offer: WatchOffer, form: WatchForm, right: number | 'value'): WatchForm =>
  settle(offer, { ...form, right })

export function chooseWatchCondition(form: WatchForm, condition: AlertCondition): WatchForm {
  const upper = conditionKind(condition) === 'channel' && form.upper <= form.value ? above(form.value) : form.upper
  return { ...form, condition, upper }
}

/** 要存的条件与看的东西。 */
export function watchFields(offer: WatchOffer, form: WatchForm): AlertRule & { watch: AlertWatchDraft } {
  const left = offer.lines[form.left]!
  const kind = conditionKind(form.condition)
  const right = typeof form.right === 'number' && kind !== 'signal' ? offer.lines[form.right]! : null
  const line = form.right === 'line' ? offer.line! : null
  const numeric = form.right === 'value' && kind !== 'signal'
  return {
    condition: form.condition,
    price: numeric ? form.value : 0,
    upper: numeric && kind === 'channel' ? form.upper : null,
    window: null,
    watch: {
      interval: offer.interval,
      ...(offer.adjust ? { adjust: offer.adjust } : {}),
      timing: form.timing,
      panel: offer.panel,
      left: left.series,
      label: left.label,
      ...(right ? { right: right.series, against: right.label } : {}),
      ...(line ? { line: line.line, against: line.label } : {}),
    },
  }
}

/** 编辑已有的：从提醒里存着的那几条线拼回来（图上现在的值这里不知道）。 */
export function offerOf({ watch, price, condition }: PriceAlert): WatchOffer | null {
  if (!watch) return null
  const lines: WatchLine[] = [
    { series: watch.left, label: watch.label, mark: conditionKind(condition) === 'signal', last: null },
    ...(watch.right ? [{ series: watch.right, label: watch.against ?? '', mark: false, last: null }] : []),
  ]
  return {
    interval: watch.interval,
    ...(watch.adjust ? { adjust: watch.adjust } : {}),
    panel: watch.panel,
    lines,
    left: 0,
    right: watch.right ? 1 : 'value',
    value: price,
    ...(watch.line ? { line: { line: watch.line, label: watch.against ?? '' } } : {}),
  }
}
