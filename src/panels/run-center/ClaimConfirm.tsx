// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { sameClaim, type ClaimView } from './attention-model'

/** 账户、模拟盘还是实盘、每条仓。分组和确认框写同一份。 */
export function ClaimFacts({ view }: { view: ClaimView }) {
  const { t } = useLingui()
  const { account } = view
  return (
    <>
      <p>
        {t`账户 ${account}`} · <strong>{view.simulated ? t`模拟盘` : t`实盘`}</strong>
      </p>
      <ul>
        {view.legs.map(({ instrumentId, quantity, avgPrice }) => {
          const short = quantity.startsWith('-')
          const direction = short ? t`空` : t`多`
          const size = short ? quantity.slice(1) : quantity
          return <li key={instrumentId}>{t`${instrumentId} · ${direction} · 数量 ${size} · 均价 ${avgPrice}`}</li>
        })}
      </ul>
    </>
  )
}

/** 接管前的确认。开着的时候仓位变了，确认钮换成「看过新的数量了」，认下新数量才能再确认。焦点不落在确认钮上。 */
export function ClaimConfirm({
  id,
  seen,
  latest,
  current,
  onCancel,
  onRenew,
  onConfirm,
}: {
  id: string
  seen: ClaimView
  /** 眼下待认领的那一份；已经没有是 null。 */
  latest: ClaimView | null
  /** 快照是不是眼下的。 */
  current: boolean
  onCancel: () => void
  onRenew: (view: ClaimView) => void
  onConfirm: () => void
}) {
  const { t } = useLingui()
  const changed = latest !== null && !sameClaim(seen, latest)
  return (
    <ConsoleDialog
      open
      plain
      onOpenChange={(next) => !next && onCancel()}
      title={t`接管仓位`}
      description={t`把 ${id} 上认不出来源的仓记到策略名下`}
      width={420}
      footer={
        <>
          <Button onClick={onCancel}>{t`取消`}</Button>
          {latest !== null &&
            (changed ? (
              <Button key="renew" disabled={!current} onClick={() => onRenew(latest)}>
                {t`看过新的数量了`}
              </Button>
            ) : (
              <Button key="confirm" variant="primary" disabled={!current} onClick={onConfirm}>
                {t`确认接管`}
              </Button>
            ))}
        </>
      }
    >
      <div className="kc-run-confirm">
        <p>{t`实例 ${id}`}</p>
        <ClaimFacts view={latest ?? seen} />
        <p className="kc-run-warn">{t`之后策略可能会平掉这些仓`}</p>
        {changed && (
          <p className="kc-run-warn" role="alert">
            {t`仓位变了，没有发送。上面是现在的数量，看过再确认。`}
          </p>
        )}
        {latest === null && (
          <p className="kc-run-warn" role="alert">
            {t`这些仓已经不在待认领里，没有发送。`}
          </p>
        )}
        {!current && (
          <p className="kc-run-warn" role="alert">
            {t`快照过期，核对不了仓位，现在不能发`}
          </p>
        )}
      </div>
    </ConsoleDialog>
  )
}
