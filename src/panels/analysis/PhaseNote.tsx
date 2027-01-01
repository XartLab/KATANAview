// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { cnMoment, type CnPhase } from '../../analysis/cn-phase'
import { now as clockNow } from '../../connections/clock'
import { useNow } from '../../ui/use-now'

const LIVE: ReadonlySet<CnPhase> = new Set(['auction', 'locked', 'morning', 'afternoon', 'closing'])

/** 日期旁边那句：A 股这会儿到哪一段、离下一段还有多久。在撮合的时候灯会呼吸，休息时灯是灭的。 */
export function PhaseNote() {
  const { t } = useLingui()
  const { phase, left, next } = cnMoment(useNow(10_000, clockNow))
  const day = next?.slice(5) ?? ''
  const wait = left === null ? '' : left >= 60 ? t`${Math.floor(left / 60)} 小时 ${left % 60} 分` : t`${left} 分`
  const [name, then] = {
    off: [t`休市`, t`${day} 开盘`],
    before: [t`盘前`, t`${wait}后竞价`],
    auction: [t`集合竞价`, t`还能撤单`],
    locked: [t`集合竞价`, t`不能撤单了`],
    priced: [t`竞价已出`, t`${wait}后开盘`],
    morning: [t`上午盘`, t`${wait}后午休`],
    noon: [t`午休`, t`${wait}后开盘`],
    afternoon: [t`下午盘`, t`${wait}后尾盘竞价`],
    closing: [t`尾盘竞价`, t`不能撤单了`],
    closed: [t`已收盘`, t`${day} 开盘`],
  }[phase]
  return (
    <span className="kc-phase kc-tool-hint" data-live={LIVE.has(phase) || undefined} data-testid="cn-phase">
      <i aria-hidden="true" />
      <b key={name}>{name}</b>
      <span>{then}</span>
    </span>
  )
}
