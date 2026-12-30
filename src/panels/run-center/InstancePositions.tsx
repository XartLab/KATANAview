// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import { useDirectoryView } from '../../connections/sources/data-sources'
import { instrumentCode } from '../ledger-tables/ledger-view'
import { heldSize, heldUnits } from './held-size'
import { heldElsewhere, heldPositions } from './attention-model'
import { EnginePnl } from './EnginePnl'
import { ENGINE_RISK, liquidationHint, liquidationText } from '../ledger-tables/position-risk'
import { pnlTone, sideName } from './run-center-model'

/** 实例行里这个实例的持仓：一条持仓一行，数量按合约乘数折算（见 held-size），浮动盈亏照引擎给的原样写，不相加。 */
export function InstancePositions({
  snapshot,
  instanceId,
  symbols,
  current,
  now,
}: {
  snapshot: EngineSnapshot
  instanceId: string
  symbols: readonly string[]
  /** false：快照过期，写明是过期前的。 */
  current: boolean
  now: number
}) {
  const { t } = useLingui()
  const { byRef } = useDirectoryView()
  const held = heldPositions(snapshot, instanceId)
  const instruments = heldUnits(snapshot)
  const liquidation = liquidationText(ENGINE_RISK)
  return (
    <div className="kc-run-holding">
      {!current && <div className="kc-attention-stale">{t`过期前的持仓`}</div>}
      {held.length === 0 ? (
        heldElsewhere(snapshot, instanceId, symbols) ? (
          <div className="kc-run-note-inline is-warn">{t`有仓位，没记在本实例名下`}</div>
        ) : (
          <div>{t`空仓`}</div>
        )
      ) : (
        held.map(({ position, sharedInstrument }) => {
          const code = instrumentCode(position.instrumentId)
          const side = sideName(position.positionSide)
          const { text: quantity, hint } = heldSize(instruments, position.instrumentId, position.quantity, byRef)
          return (
            <div key={`${position.instrumentId}:${position.positionSide}`}>
              <div title={hint}>{`${code} ${side} ${quantity}`}</div>
              {sharedInstrument && position.priceTs === undefined ? (
                <div className="kc-run-note-inline">{t`浮盈不分策略：引擎只给了品种合计`}</div>
              ) : (
                <div>
                  {t`浮动盈亏`}{' '}
                  {position.priceTs === undefined ? (
                    <OldPnl value={position.unrealizedPnl} />
                  ) : (
                    <EnginePnl value={position.unrealizedPnl} priceTs={position.priceTs} now={now} />
                  )}
                </div>
              )}
              <div className="kc-run-note-inline" title={liquidationHint(ENGINE_RISK)}>
                {t`强平价 ${liquidation}`}
              </div>
            </div>
          )
        })
      )}
    </div>
  )
}

/** 旧引擎：照原样写。 */
function OldPnl({ value }: { value: string | null }) {
  const tone = pnlTone(value)
  return <span className={`kc-run-pnl${tone ? ` is-${tone}` : ''}`}>{value ?? '—'}</span>
}
