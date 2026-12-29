// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { EngineInstance, EngineSnapshot } from '@katanaview/market/wire/engine'
import { heldUnits, type HeldUnits } from './held-size'
import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import {
  attentionItems,
  bySeverity,
  claimsFor,
  claimView,
  engineCurrent,
  sameClaim,
  type ClaimAnswer,
  type ClaimView,
} from './attention-model'
import { ClaimConfirm, ClaimFacts, ClaimRefused } from './ClaimConfirm'
import { ExceptionFacts, isDrawdownStop } from './ExceptionFacts'
import { closeStopOffer } from './run-center-model'
import { useExceptionResolve } from './use-exception-resolve'
import './attention.css'

/** 引擎的帧眼下能不能当现状看：连着、没过时、协议对得上。 */
export function useEngineCurrent(store: EngineStore, now: number): boolean {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get)
  return engineCurrent(state, now)
}

/** 超过这么多件就收起一部分知会的事（网关拒单、本来就不设的止损），收成一行「还有 N 项」：实例列表第一屏尽量看得到 10 行。要紧的事优先于这 10 行。 */
const FOLD_ABOVE = 3

/** 实例列表顶上的「要处理 · N 件」；没有事不画。快照过期时不拿旧事实当现状，只说不知道。 */
export function AttentionList({
  snapshot,
  store,
  current,
  locked = false,
  onSelect,
  onCloseAgain,
}: {
  snapshot: EngineSnapshot
  store: EngineStore
  current: boolean
  /** 全局交易锁锁着：关例外单放开加仓，不让点。 */
  locked?: boolean
  onSelect: (id: string) => void
  /** 打开这个实例现成的「平仓并停止」确认框。 */
  onCloseAgain?: (id: string) => void
}) {
  const { t } = useLingui()
  const { view } = useSyncExternalStore(store.subscribe, store.get, store.get)
  const prefix = useId()
  const resolve = useExceptionResolve({ store, current, locked })
  const [open, setOpen] = useState(false)
  const claims = claimsFor(store)
  const answers = useSyncExternalStore(claims.subscribe, claims.get, claims.get)
  const unclaimed = snapshot.instances.filter((instance) => instance.unclaimed?.length)
  const waiting = unclaimed.map((instance) => instance.id).join('\n')
  useEffect(() => {
    if (current) claims.prune(waiting.split('\n'))
  }, [claims, current, waiting])
  // 切走视图时收起确认框：回来不该有一个自己开着的框。
  useEffect(
    () => () => {
      for (const id of claims.get().keys()) claims.cancel(id)
    },
    [claims],
  )
  const dialogs = [...answers]
    .filter(([, answer]) => answer.confirming)
    .map(([id, answer]) => {
      const instance = unclaimed.find((item) => item.id === id)
      return (
        <ClaimConfirm
          key={id}
          id={id}
          seen={answer.seen}
          latest={instance ? claimView(instance) : null}
          current={current}
          instruments={heldUnits(snapshot, instance?.account)}
          onCancel={() => claims.cancel(id)}
          onRenew={(view) => claims.acknowledge(id, view)}
          onConfirm={() => void claims.answer('adopt_position', id)}
        />
      )
    })
  // 拒单与干预带时刻：显示时区变了要重画。
  useDisplayZone()
  if (!current)
    return (
      <>
        <p className="kc-attention is-unknown" role="status">
          {t`快照过期，现在有没有要处理的事不知道`}
        </p>
        {/* 连不上时发出去的认领：原因不能跟着列表一起藏掉。 */}
        {[...answers].map(([id, answer]) => (
          <ClaimError key={id} id={id} answer={answer} />
        ))}
        {dialogs}
        {resolve.outcome}
      </>
    )
  // 挡着开仓的例外单全是严重的：一张一行，全摆出来，在下面的折叠之外。
  const exceptions = snapshot.engine.exceptions ?? []
  const items = attentionItems(snapshot, view?.records ?? {}, view?.orderRejects ?? [])
  // 被拒之后仓已经不在待认领里（比如场上数量归零）：引擎的原话还要摆着，看过才收。
  const gone = [...answers].filter(
    ([id, answer]) => answer.error !== null && !unclaimed.some((instance) => instance.id === id),
  )
  const count = exceptions.length + items.length + unclaimed.length + gone.length
  if (count === 0)
    return (
      <>
        {dialogs}
        {resolve.outcome}
      </>
    )
  const { severe, info } = bySeverity(items)
  // 收起时连同「还有 N 项」那一行尽量是 FOLD_ABOVE 行；要紧的超过了就照样全摆。
  const room = items.length > FOLD_ABOVE ? Math.max(0, FOLD_ABOVE - 1 - severe.length) : info.length
  const folded = Math.max(0, info.length - room)
  const shown = [...severe, ...(open ? info : info.slice(0, room))]
  return (
    <section className="kc-attention" aria-label={t`要处理`}>
      <h4 className="kc-attention-title">{t`要处理 · ${count} 件`}</h4>
      {exceptions.map((row, index) => (
        <div
          key={`${row.id}|${index}`}
          className="kc-attention-claim"
          role="group"
          // 回撤闸下面那一句点过来落在这里。
          {...(isDrawdownStop(row) ? { 'data-drawdown-stop': true, tabIndex: -1 } : {})}
        >
          <ExceptionFacts row={row} />
          {resolve.button(row)}
        </div>
      ))}
      {resolve.outcome}
      {unclaimed.map((instance) => (
        <UnclaimedGroup
          key={instance.id}
          instance={instance}
          view={claimView(instance)}
          answer={answers.get(instance.id)}
          claims={claims}
          instruments={heldUnits(snapshot, instance.account)}
        />
      ))}
      {gone.map(([id, answer]) => (
        <div key={id} className="kc-attention-claim">
          <ClaimError id={id} answer={answer} />
          <Button size="sm" onClick={() => claims.forget(id)}>
            {t`知道了`}
          </Button>
        </div>
      ))}
      {dialogs}
      <ul>
        {shown.map(({ key, text, at, instanceId, full, closeAgain }) => (
          <li key={key}>
            <span
              id={`${prefix}${key}`}
              className={full ? 'kc-attention-text is-full' : 'kc-attention-text'}
              title={text}
            >
              {at !== null && <span className="kc-attention-at">{formatTime(at)} </span>}
              {text}
            </span>
            {closeAgain &&
              closeStopOffer(
                snapshot.instances.find((item) => item.id === instanceId),
                current,
              ) !== null && (
                <Button size="sm" aria-describedby={`${prefix}${key}`} onClick={() => onCloseAgain?.(instanceId!)}>
                  {t`平仓并停止…`}
                </Button>
              )}
            {instanceId !== null && (
              <Button size="sm" aria-describedby={`${prefix}${key}`} onClick={() => onSelect(instanceId)}>
                {t`查看`}
              </Button>
            )}
          </li>
        ))}
        {folded > 0 && (
          <li>
            <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? t`收起` : t`还有 ${folded} 项`}
            </Button>
          </li>
        )}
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

/** 一个实例认不出来源的仓：列全部条目，两个回答都是一次答全部；不给默认项、不抢焦点。接管要再确认一步。 */
function UnclaimedGroup({
  instance,
  view,
  answer,
  claims,
  instruments,
}: {
  instruments: HeldUnits
  instance: EngineInstance
  view: ClaimView
  answer: ClaimAnswer | undefined
  claims: ReturnType<typeof claimsFor>
}) {
  const { t } = useLingui()
  const titleId = useId()
  const { id } = instance
  const changed = !!answer && !sameClaim(answer.seen, view)
  const refused = answer?.error != null
  const blocked = (answer?.pending ?? false) || changed || refused
  useEffect(() => claims.see(id, view), [claims, id, view])
  return (
    <div className="kc-attention-claim" role="group" aria-labelledby={titleId}>
      <p id={titleId}>{t`${id} 上有认不出来源的仓位，等你认领（下面的回答对全部条目一起生效）`}</p>
      <ClaimFacts view={view} instruments={instruments} />
      {view.claimable ? (
        <>
          <p>{t`接管：这些仓记到策略名下，之后策略可能会平掉这些仓。`}</p>
          <p>{t`别动：这些仓记为你自己的，策略不碰它们，照常开仓。`}</p>
          {(changed || refused) && (
            <p className="kc-run-note is-warn" role="alert">
              {refused ? t`上面是现在的数量，看过再回答。` : t`仓位变了，没有发送。上面是现在的数量，看过再回答。`}{' '}
              <Button size="sm" onClick={() => claims.acknowledge(id, view)}>
                {t`看过新的数量了`}
              </Button>
            </p>
          )}
          <span className="kc-attention-choices">
            <Button size="sm" disabled={blocked} aria-describedby={titleId} onClick={() => claims.confirm(id)}>
              {t`是策略的，接管`}
            </Button>
            <Button
              size="sm"
              disabled={blocked}
              aria-describedby={titleId}
              onClick={() => void claims.answer('leave_position', id)}
            >
              {t`是我自己的，别动`}
            </Button>
          </span>
        </>
      ) : (
        <ClaimRefused />
      )}
      <ClaimError id={id} answer={answer} />
    </div>
  )
}
