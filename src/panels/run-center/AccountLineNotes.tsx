// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { EngineInstance, EngineSnapshot } from '@katanaview/market/wire/engine'
import { gateReasonHint } from './gate-reasons'
import { accountLine, equityShare, lineSum } from './run-center-model'

/** 启动窗口回撤线下面的几句：这条线合多少、账户总回撤线在不在、各实例的线加起来有没有超过它。 */
export function AccountLineNotes({
  gate,
  instances,
  line,
  suggested,
  currency,
  equity,
}: {
  gate: EngineSnapshot['engine']['drawdownGate']
  instances: readonly EngineInstance[]
  /** 这次要带的回撤线金额；不带是空串。 */
  line: string
  /** 眼下填的是引擎的建议值。 */
  suggested: boolean
  /** 账户计价币和权益，照引擎的启动预估；没有是 null。 */
  currency: string | null
  equity: string | null
}) {
  const { t } = useLingui()
  const account = accountLine(gate)
  const sum = lineSum(instances, line, currency)
  const unit = currency ?? ''
  const share = equityShare(line, equity)
  const total = sum?.total ?? null
  const totalShare = total === null ? null : equityShare(total, equity)
  const own = share === null ? t`${line} ${unit}` : t`${line} ${unit}，账户权益的 ${share}%`
  const warnAt = account.kind === 'on' ? account.warnPct : null
  const stopAt = account.kind === 'on' || account.kind === 'idle' ? account.stopPct : ''
  const over = account.kind === 'on' && totalShare !== null && totalShare > Number(account.stopPct)
  return (
    <>
      {line.trim() !== '' && (
        <p className="kc-run-note-inline">{suggested ? t`建议值，可改：${own}` : t`回撤线 ${own}`}</p>
      )}
      {account.kind === 'on' && account.stopped ? (
        <p className="kc-run-note-inline is-warn">
          {t`账户总回撤线（${stopAt}%）已经到了：引擎停止加仓，减仓和止损照常。`}
        </p>
      ) : account.kind === 'idle' ? (
        <div className="kc-run-note-inline is-warn">
          <p>{t`账户配了总回撤线（回撤 ${stopAt}% 停止加仓），眼下没在起作用。引擎给的原因：`}</p>
          {account.reasons.map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
        </div>
      ) : account.kind === 'on' ? (
        <p className="kc-run-note-inline">
          {warnAt === null
            ? t`账户总回撤线（总上限）：回撤 ${stopAt}% 停止加仓。实例的线是第二道。`
            : t`账户总回撤线（总上限）：回撤 ${warnAt}% 警戒、${stopAt}% 停止加仓。实例的线是第二道。`}
        </p>
      ) : account.kind === 'off' ? (
        <div className="kc-run-note-inline is-warn">
          <p>
            {gate?.stopPct != null
              ? t`账户总回撤线设了，但眼下没在起作用。引擎给的原因：`
              : t`账户没有总回撤线。引擎给的原因：`}
          </p>
          {account.reasons.map((reason) => {
            const hint = gateReasonHint(reason, gate?.enabled !== undefined)
            return (
              <div key={reason}>
                <p>{reason}</p>
                {hint && <p>{hint}</p>}
              </div>
            )
          })}
        </div>
      ) : (
        <p className="kc-run-note-inline is-warn">{t`不能确认账户有没有总回撤线。`}</p>
      )}
      {sum &&
        (total === null ? (
          <p className="kc-run-note-inline is-warn">{t`别的实例也带着回撤线，但引擎给的数不够（币种不同或没报），算不出合计。`}</p>
        ) : (
          <p className={`kc-run-note-inline${over ? ' is-warn' : ''}`}>
            {totalShare === null
              ? t`各实例回撤线合计 ${total} ${unit}，没有账户权益，算不出占比。`
              : t`各实例回撤线合计 ${total} ${unit}，账户权益的 ${totalShare}%。`}
            {over && t`超过了账户总回撤线。`}
          </p>
        ))}
    </>
  )
}
