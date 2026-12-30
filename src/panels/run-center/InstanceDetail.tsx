// SPDX-License-Identifier: AGPL-3.0-only
import { commonQuote } from '../kit/engine-symbol'
import { useDirectoryView } from '../../connections/sources/data-sources'
import { useLingui } from '@lingui/react/macro'
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import type { ReactNode } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { AiAnswers } from './AiAnswers'
import { noStopCoversHeld, type InstanceAlert } from './instance-alerts'
import { InstanceLimits } from './InstanceLimits'
import { InstancePositions } from './InstancePositions'
import { instanceNotes, versionLabel, accountStopOf } from './run-center-model'
import { blindTexts, drawdownText, type WatchRow } from './watch-model'

/** 下面几块自己会写整句的提醒，上面就不再列一遍。 */
const SHOWN_BELOW = /^(setup:|cap:|no-stop(:|-design:|$)|stop$|elsewhere$)/

/** 点开一行看到的细节：行上放不下的整句提醒、两条回撤线各自的数、限额、持仓和最近的决定。 */
export function InstanceDetail({
  item,
  snapshot,
  alerts,
  current,
  now,
  store,
}: {
  item: WatchRow
  snapshot: EngineSnapshot
  alerts: readonly InstanceAlert[]
  current: boolean
  now: number
  store: EngineStore
}) {
  const { t } = useLingui()
  const { row } = item
  const { instance } = row
  const { stop, stopMissing, why } = instanceNotes(snapshot, instance.id)
  // 持着的品种引擎都说了为什么没挂（限额那一块里写着），持仓下面不再重复「没有止损单」。
  const stopSaid = stopMissing && noStopCoversHeld(snapshot, instance)
  const line = drawdownText(instance, commonQuote(instance.symbols, useDirectoryView().byRef))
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
      {strategy?.aiAnswers && (
        <Block title={t`AI 回答（来自 AI）`}>
          <AiAnswers answers={strategy.aiAnswers} />
        </Block>
      )}
      <Block title={t`回撤线`}>
        <p>
          {line.text}
          {line.set && <small>{t`到线后引擎只许减仓、撤掉未成交的加仓单，解锁后才能再加仓`}</small>}
        </p>
        {item.ruler.blind.length > 0 && <p className="is-warn">{t`余量算不准：${blindTexts(item.ruler)}`}</p>}
        {item.ruler.state === 'tripped' && item.ruler.why && <p>{item.ruler.why}</p>}
      </Block>
      <Block title={t`单笔和仓位限额`}>
        {strategy?.limits === undefined && <small>{t`引擎没报`}</small>}
        <InstanceLimits
          instance={instance}
          strategy={strategy}
          now={now}
          store={store}
          accountStop={accountStopOf(snapshot.engine.drawdownGate)}
        />
      </Block>
      <Block title={t`持仓`}>
        <InstancePositions
          now={now}
          snapshot={snapshot}
          instanceId={instance.id}
          symbols={instance.symbols}
          current={current}
        />
        {stop && !stopSaid && <p>{stop}</p>}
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
