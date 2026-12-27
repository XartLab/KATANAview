// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { ENGINE_STOP_REASON_MAX, type EngineLock } from '@katanaview/market/wire/engine'
import { useRef, useState, useSyncExternalStore } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import { lockName, sameLock } from './run-center-model'

/**
 * 引擎锁着的每一把锁：原因和解开的后果照引擎原话写，解锁要在确认框里再点一次。老引擎不报锁，什么都不画。
 * 账户回撤停止（lock="account_drawdown"，一个账户一行）画在回撤闸那一处，按钮叫「恢复」；解不了的不给按钮。
 */
export function EngineLocks({
  locks,
  store,
  current,
  locked,
}: {
  locks: EngineLock[] | undefined
  store: EngineStore
  /** 快照是不是眼下的。 */
  current: boolean
  /** 全局交易锁锁着：解锁放开加仓，同恢复实例一样不让点。 */
  locked: boolean
}) {
  const { t } = useLingui()
  const [seen, setSeen] = useState<EngineLock | null>(null)
  const [pending, setPending] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  // 解开后引擎回执里的话。锁那一行随下一帧消失，这句留着。
  const [done, setDone] = useState<string | null>(null)
  if (!locks?.length && !seen && !refusal && !done) return null
  const send = async (lock: EngineLock, reason: string) => {
    setSeen(null)
    setPending(true)
    const result = await store.release({ lock: lock.lock, id: lock.id, token: lock.token, reason })
    setPending(false)
    setRefusal(result.ok ? null : result.message)
    setDone(result.ok ? (result.message ?? null) : null)
  }
  return (
    <>
      {locks?.map((lock, index) => (
        <div key={`${lock.lock}|${lock.id}|${index}`} className="kc-run-note is-warn" role="status">
          <LockText lock={lock} />
          {isAccountStop(lock) && !lock.releasable ? (
            // 为什么解不了就是上面引擎那句 effect；一句都没给时说明白。
            !lock.effect && <p>{t`引擎没有说原因`}</p>
          ) : (
            <>
              <Button
                size="sm"
                disabled={!current || !lock.releasable || pending || locked}
                onClick={() => {
                  setRefusal(null)
                  setDone(null)
                  setSeen(lock)
                }}
              >
                {isAccountStop(lock) ? t`恢复` : t`解锁…`}
              </Button>
              {locked && <span className="kc-run-note-inline">{t`先解开顶栏的交易锁`}</span>}
            </>
          )}
        </div>
      ))}
      {refusal && (
        <p className="kc-run-note is-danger" role="alert">
          {refusal}
        </p>
      )}
      {done && (
        <p className="kc-run-note" role="status">
          {done}
        </p>
      )}
      {seen && (
        <ReleaseDialog
          seen={seen}
          store={store}
          current={current}
          locked={locked}
          onClose={() => setSeen(null)}
          onSend={send}
        />
      )}
    </>
  )
}

export const isAccountStop = (lock: EngineLock) => lock.lock === 'account_drawdown'

function LockText({ lock }: { lock: EngineLock }) {
  const { t } = useLingui()
  // 引擎给的百分数原样写；读不到的照实说，不推算。
  const pct = (value: string | null | undefined) => (value == null ? t`读不到` : `${value}%`)
  const drawdown = pct(lock.drawdown_pct)
  const stop = pct(lock.stop_pct)
  const next = pct(lock.next_stop_pct)
  return (
    <>
      <strong>
        {lockName(lock.lock)}
        {lock.id !== null && ` · ${isAccountStop(lock) && lock.id === 'daily' ? t`日终账户回撤闸` : lock.id}`}
      </strong>
      <p>{lock.why}</p>
      {isAccountStop(lock) && <p>{t`当前回撤 ${drawdown} · 停止线 ${stop} · 下一条停止线 ${next}`}</p>}
      <p>{lock.effect}</p>
    </>
  )
}

function ReleaseDialog({
  seen,
  store,
  current,
  locked,
  onClose,
  onSend,
}: {
  seen: EngineLock
  store: EngineStore
  current: boolean
  locked: boolean
  onClose: () => void
  onSend: (lock: EngineLock, reason: string) => void
}) {
  const { t } = useLingui()
  const cancel = useRef<HTMLButtonElement>(null)
  const [reason, setReason] = useState('')
  const [refused, setRefused] = useState(false)
  const state = useSyncExternalStore(store.subscribe, store.get, store.get)
  const changed = refused || !sameLock(seen, state.view?.snapshot?.engine.locks)
  const confirm = () => {
    // 点下去这一刻再对一次：画面还没跟上最新一帧时也不发旧的。
    if (!sameLock(seen, store.get().view?.snapshot?.engine.locks)) return setRefused(true)
    onSend(seen, reason)
  }
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={isAccountStop(seen) ? t`恢复` : t`解锁`}
      description={isAccountStop(seen) ? t`确认解除这个账户的回撤停止` : t`确认解除引擎的这把锁`}
      initialFocus={cancel}
      led="warn"
      width={420}
      footer={
        <>
          {/* 默认焦点在取消上：回车不会解锁。 */}
          <Button ref={cancel} onClick={onClose}>{t`取消`}</Button>
          <Button variant="danger" disabled={!current || changed || locked} onClick={confirm}>
            {isAccountStop(seen) ? t`确认恢复` : t`确认解锁`}
          </Button>
        </>
      }
    >
      <div className="kc-run-confirm">
        <LockText lock={seen} />
        {locked && (
          <p className="kc-run-warn" role="alert">
            {t`先解开顶栏的交易锁`}
          </p>
        )}
        {changed && (
          <p className="kc-run-warn" role="alert">
            <Trans>锁的内容变了，没有发送。关掉后看最新的再确认。</Trans>
          </p>
        )}
        <label className="kc-run-reason">
          <span>{t`原因（可不填）`}</span>
          <TextInput
            aria-label={t`原因`}
            value={reason}
            maxLength={ENGINE_STOP_REASON_MAX}
            autoComplete="off"
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
      </div>
    </ConsoleDialog>
  )
}
