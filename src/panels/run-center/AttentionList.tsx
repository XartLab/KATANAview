// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { engineFresh, type EngineSnapshot } from '@katanaview/market/wire/engine'
import { useId, useSyncExternalStore } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { attentionItems } from './attention-model'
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
  // 拒单与干预带时刻：显示时区变了要重画。
  useDisplayZone()
  if (!current)
    return (
      <p className="kc-attention is-unknown" role="status">
        {t`快照过期，现在有没有要处理的事不知道`}
      </p>
    )
  const items = attentionItems(snapshot, view?.budgets ?? {}, view?.orderRejects ?? [])
  const count = items.length
  if (count === 0) return null
  return (
    <section className="kc-attention" aria-label={t`要处理`}>
      <h4 className="kc-attention-title">{t`要处理 · ${count} 件`}</h4>
      <ul>
        {items.map(({ key, text, at, instanceId, full }) => (
          <li key={key}>
            <span
              id={`${prefix}${key}`}
              className={full ? 'kc-attention-text is-full' : 'kc-attention-text'}
              title={text}
            >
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
