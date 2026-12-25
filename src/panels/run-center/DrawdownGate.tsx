// SPDX-License-Identifier: AGPL-3.0-only
import { Trans } from '@lingui/react/macro'
import { type EngineSnapshot } from '@katanaview/market/wire/engine'

/** 运行页上的回撤闸：有就写两条线，没有就写缺什么。引擎没报这一项时不下判断。 */
export function DrawdownGate({ gate }: { gate: EngineSnapshot['engine']['drawdownGate'] }) {
  if (!gate) return null
  const { warnPct: warn, stopPct: stop, missing } = gate
  if (missing.length > 0)
    return (
      <div className="kc-run-note is-warn" role="status">
        <strong>
          <Trans>没有回撤闸</Trans>
        </strong>
        <ul>
          {missing.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </div>
    )
  return (
    <p className="kc-run-note">
      <Trans>
        账户回撤闸：警戒线 {warn}%，停止线 {stop}%
      </Trans>
    </p>
  )
}
