// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { engineFresh, type EngineInstance, type EngineSnapshot } from '@katanaview/market/wire/engine'
import { useId, useSyncExternalStore } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { attentionItems, claimKey, claimsFor, type ClaimAnswer, type ClaimCommand } from './attention-model'
import './attention.css'

/** 引擎的帧眼下能不能当现状看：连着、没过时、协议对得上。 */
export function useEngineCurrent(store: EngineStore, now: number): boolean {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get)
  return !state.code && !!state.view && !state.view.protocolMismatch && engineFresh(state.view, now)
}

/** 实例列表顶上的「要处理 · N 件」；没有事不画。快照过期时不拿旧事实当现状，只说不知道。 */
export function AttentionList({
  snapshot,
  store,
  current,
  onSelect,
}: {
  snapshot: EngineSnapshot
  store: EngineStore
  current: boolean
  onSelect: (id: string) => void
}) {
  const { t } = useLingui()
  const { view } = useSyncExternalStore(store.subscribe, store.get, store.get)
  const prefix = useId()
  const claims = claimsFor(store)
  const answers = useSyncExternalStore(claims.subscribe, claims.get, claims.get)
  const unclaimed = snapshot.instances.filter((instance) => instance.unclaimed?.length)
  // 拒单与干预带时刻：显示时区变了要重画。
  useDisplayZone()
  if (!current)
    return (
      <>
        <p className="kc-attention is-unknown" role="status">
          {t`快照过期，现在有没有要处理的事不知道`}
        </p>
        {/* 连不上时发出去的认领：原因不能跟着列表一起藏掉。 */}
        {unclaimed.map((instance) => (
          <ClaimError key={instance.id} id={instance.id} answer={answers.get(claimKey(instance))} />
        ))}
      </>
    )
  const items = attentionItems(snapshot, view?.budgets ?? {}, view?.orderRejects ?? [])
  const count = items.length + unclaimed.length
  if (count === 0) return null
  return (
    <section className="kc-attention" aria-label={t`要处理`}>
      <h4 className="kc-attention-title">{t`要处理 · ${count} 件`}</h4>
      {unclaimed.map((instance) => (
        <UnclaimedGroup
          key={instance.id}
          instance={instance}
          answer={answers.get(claimKey(instance))}
          onAnswer={(command) => void claims.answer(command, instance)}
        />
      ))}
      <ul>
        {items.map(({ key, text, at, instanceId }) => (
          <li key={key}>
            <span id={`${prefix}${key}`} className="kc-attention-text" title={text}>
              {at !== null && <span className="kc-attention-at">{formatTime(at)} </span>}
              {text}
            </span>
            {instanceId !== null && (
              <Button size="sm" aria-describedby={`${prefix}${key}`} onClick={() => onSelect(instanceId)}>
                {t`查看`}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function ClaimError({ id, answer }: { id: string; answer: ClaimAnswer | undefined }) {
  const { t } = useLingui()
  const message = answer?.error
  if (message == null) return null
  return (
    <p className="kc-run-note is-warn" role="alert">
      {t`${id} 的认领没成功：${message}`}
    </p>
  )
}

/** 一个实例认不出来源的仓：列全部条目，两个回答都是一次答全部；不给默认项、不抢焦点。 */
function UnclaimedGroup({
  instance,
  answer,
  onAnswer,
}: {
  instance: EngineInstance
  answer: ClaimAnswer | undefined
  onAnswer: (command: ClaimCommand) => void
}) {
  const { t } = useLingui()
  const titleId = useId()
  const { id } = instance
  const pending = answer?.pending ?? false
  return (
    <div className="kc-attention-claim" role="group" aria-labelledby={titleId}>
      <p id={titleId}>{t`${id} 上有认不出来源的仓位，等你认领（下面的回答对全部条目一起生效）`}</p>
      <ul>
        {instance.unclaimed?.map(({ instrumentId, quantity, avgPrice }) => {
          const short = quantity.startsWith('-')
          const direction = short ? t`空` : t`多`
          const size = short ? quantity.slice(1) : quantity
          return <li key={instrumentId}>{t`${instrumentId} · ${direction} · 数量 ${size} · 均价 ${avgPrice}`}</li>
        })}
      </ul>
      <p>{t`接管：这些仓记到策略名下，之后由策略当自己的仓处理。`}</p>
      <p>{t`别动：这些仓记为你自己的，策略不碰它们，照常开仓。`}</p>
      <span className="kc-attention-choices">
        <Button size="sm" disabled={pending} aria-describedby={titleId} onClick={() => onAnswer('adopt_position')}>
          {t`是策略的，接管`}
        </Button>
        <Button size="sm" disabled={pending} aria-describedby={titleId} onClick={() => onAnswer('leave_position')}>
          {t`是我自己的，别动`}
        </Button>
      </span>
      <ClaimError id={id} answer={answer} />
    </div>
  )
}
