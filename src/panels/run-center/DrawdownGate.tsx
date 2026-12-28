// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { type EngineSnapshot } from '@katanaview/market/wire/engine'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { gateReasonHint } from './gate-reasons'

/** 运行页上的回撤闸：状态和数值照引擎给的写，不另算；没报的不能和「正常」看着一样。 */
export function DrawdownGate({
  gate,
  current,
  ticketsUnreadable = false,
}: {
  gate: EngineSnapshot['engine']['drawdownGate']
  /** 快照是不是眼下的；过期时不说闸现在是什么状态。 */
  current: boolean
  /** 例外单读不到：账户回撤停止单开没开着不知道，除了「已停」不下别的结论。 */
  ticketsUnreadable?: boolean
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  if (!gate)
    return (
      <p className="kc-run-note is-warn" role="status">
        <Trans>引擎没有报回撤闸状态，不能确认有没有闸。</Trans>
      </p>
    )
  const { warnPct: warn, stopPct: stop, missing, status, at } = gate
  const configured = warn !== null && stop !== null
  // 停止单开着最要紧；missing 非空就是没有闸在起作用，线配没配分开叫（引擎一侧：回放、拿不到权益时线还在）
  const title = !current
    ? t`回撤闸：当前状态不知道`
    : status === 'stopped'
      ? t`回撤闸：已停止加仓（减仓和止损照常）`
      : ticketsUnreadable
        ? t`回撤闸：例外单读不到，有没有停着不知道`
        : missing.length > 0
          ? configured
            ? t`回撤闸没在起作用`
            : t`没有回撤闸`
          : status === 'warn'
            ? t`回撤闸：警戒`
            : status === 'ok'
              ? t`回撤闸：正常`
              : status === 'unknown'
                ? t`回撤闸：无法判断`
                : t`引擎没有报回撤闸当前状态，不能确认有没有触发`
  const tone = !current
    ? ' is-warn'
    : status === 'stopped'
      ? ' is-danger'
      : missing.length === 0 && status === 'ok' && !ticketsUnreadable
        ? ''
        : ' is-warn'
  const currency = gate.currency ?? ''
  const values: [string, string][] = []
  if (gate.drawdownPct !== null) values.push([t`当前回撤`, `${gate.drawdownPct}%`])
  if (gate.peakEquity !== null) values.push([t`账户高点`, `${gate.peakEquity} ${currency}`])
  if (gate.equity !== null) values.push([t`当前权益`, `${gate.equity} ${currency}`])
  if (at !== null) values.push([t`判定于`, formatTime(at, false, zone)])
  return (
    <div className={`kc-run-note kc-run-gate${tone}`} role="status">
      <strong>{title}</strong>
      {missing.length > 0 && (
        <ul>
          {missing.map((reason) => {
            const hint = gateReasonHint(reason, gate.enabled !== undefined)
            return (
              <li key={reason}>
                {reason}
                {hint && <p>{hint}</p>}
              </li>
            )
          })}
        </ul>
      )}
      {values.length > 0 && <p>{values.map(([name, value]) => `${name} ${value}`).join(' · ')}</p>}
      {configured && (
        <p>
          <Trans>
            配置的线：警戒线 {warn}%，停止线 {stop}%
          </Trans>
        </p>
      )}
    </div>
  )
}
