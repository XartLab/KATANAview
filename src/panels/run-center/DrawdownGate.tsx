// SPDX-License-Identifier: AGPL-3.0-only
import { Trans } from '@lingui/react/macro'
import { type EngineSnapshot } from '@katanaview/market/wire/engine'

/**
 * 运行页上的回撤闸。引擎只给两条配置线和缺什么，没给「现在有没有触发」，所以这里不说闸是否在拦单。
 * 没报这一项（老引擎）也要明说，不能和「没什么要说」看着一样。
 */
export function DrawdownGate({ gate }: { gate: EngineSnapshot['engine']['drawdownGate'] }) {
  if (!gate)
    return (
      <p className="kc-run-note is-warn" role="status">
        <Trans>引擎没有报回撤闸状态，不能确认有没有闸。</Trans>
      </p>
    )
  const { warnPct: warn, stopPct: stop, missing } = gate
  const lines = warn !== null && stop !== null && (
    <p>
      <Trans>
        配置的线：警戒线 {warn}%，停止线 {stop}%。这不表示当前有没有触发。
      </Trans>
    </p>
  )
  if (missing.length > 0)
    return (
      <div className="kc-run-note is-warn" role="status">
        <strong>{lines ? <Trans>回撤闸没在起作用</Trans> : <Trans>没有回撤闸</Trans>}</strong>
        <ul>
          {missing.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
        {lines}
      </div>
    )
  return <div className="kc-run-note">{lines}</div>
}
