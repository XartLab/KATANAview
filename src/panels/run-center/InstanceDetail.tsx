// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import type { EngineBudgetState } from '@katanaview/market/wire/engine-budget'
import type { EngineGuardMode } from '@katanaview/market/wire/engine-orders'
import type { ReactNode } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import type { InstanceAlert } from './instance-alerts'
import { InstanceLimits } from './InstanceLimits'
import { InstancePositions } from './InstancePositions'
import { drawdownLineNote, guardHint, instanceNotes, quoteCurrencyOf, versionLabel } from './run-center-model'
import { blindTexts, drawdownLines, lineEffect, lineOwner, type WatchRow } from './watch-model'

/** 下面几块自己会写整句的提醒，上面就不再列一遍。 */
const SHOWN_BELOW = /^(setup:|cap:|no-stop$|stop$|elsewhere$)/

/** 点开一行看到的细节：行上放不下的整句提醒、两条回撤线各自的数、限额、持仓和最近的决定。 */
export function InstanceDetail({
  item,
  snapshot,
  budget,
  guard,
  alerts,
  current,
  now,
  store,
}: {
  item: WatchRow
  snapshot: EngineSnapshot
  budget: EngineBudgetState | undefined
  /** 这个实例的账户怎么守回撤线（view.accountGuards）。 */
  guard: EngineGuardMode | undefined
  alerts: readonly InstanceAlert[]
  current: boolean
  now: number
  store: EngineStore
}) {
  const { t } = useLingui()
  const { row } = item
  const { instance } = row
  const { stop, why } = instanceNotes(snapshot, instance.id)
  const lines = drawdownLines(instance, budget, quoteCurrencyOf(instance.symbols[0]))
  const strategy = snapshot.strategies.find((entry) => entry.strategyId === instance.id)
  const notes = alerts.filter((alert) => !SHOWN_BELOW.test(alert.key))
  return (
    <div className="kc-ins-detail">
      {notes.length > 0 && (
        <ul className="kc-ins-detail-alerts" aria-label={t`要留意的`}>
          {notes.map((alert) => (
            <li key={alert.key}>{alert.full}</li>
          ))}
        </ul>
      )}
      <Block title={t`回撤线，先碰到哪条就按哪条停`}>
        {lines.map((line) => (
          <p key={line.by}>
            {t`${lineOwner(line.by)}：${line.text}`}
            {line.set && <small>{lineEffect(line.by)}</small>}
          </p>
        ))}
        {item.ruler.blind.length > 0 && <p className="is-warn">{t`余量算不准：${blindTexts(item.ruler)}`}</p>}
        {item.ruler.state === 'tripped' && item.ruler.why && <p>{item.ruler.why}</p>}
        {budget?.budget && (
          <p>
            <small>
              {drawdownLineNote()} {guardHint(guard)}
            </small>
          </p>
        )}
      </Block>
      <Block title={t`单笔和仓位限额`}>
        {strategy?.limits === undefined && <small>{t`引擎没报`}</small>}
        <InstanceLimits instance={instance} strategy={strategy} now={now} store={store} />
      </Block>
      <Block title={t`持仓`}>
        <InstancePositions
          now={now}
          snapshot={snapshot}
          instanceId={instance.id}
          symbols={instance.symbols}
          current={current}
        />
        {stop && <p>{stop}</p>}
      </Block>
      <Block title={t`策略`}>
        <p>
          {row.name} · {versionLabel(row.version, row.versionDate)}
        </p>
        <p>
          {instance.account} · {instance.symbols.join(' / ')}
        </p>
        {why && <p>{t`最近的决定：${why}`}</p>}
      </Block>
    </div>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h5>{title}</h5>
      {children}
    </section>
  )
}
