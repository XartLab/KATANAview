// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { ENGINE_STOP_REASON_MAX, type EngineLock } from '@katanaview/market/wire/engine'
import { useRef, useState, useSyncExternalStore } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import { lockName, sameLock } from './run-center-model'

/** 引擎锁着的每一把锁：原因和解开的后果照引擎原话写，解锁要在确认框里再点一次。老引擎不报锁，什么都不画。 */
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
  if (!locks?.length && !seen && !refusal) return null
  const send = async (lock: EngineLock, reason: string) => {
    setSeen(null)
    setPending(true)
    const result = await store.release({ lock: lock.lock, id: lock.id, token: lock.token, reason })
    setPending(false)
    setRefusal(result.ok ? null : result.message)
  }
  return (
    <>
      {locks?.map((lock, index) => (
        <div key={`${lock.lock}|${lock.id}|${index}`} className="kc-run-note is-warn" role="status">
          <LockText lock={lock} />
          <Button
            size="sm"
            disabled={!current || !lock.releasable || pending || locked}
            onClick={() => {
              setRefusal(null)
              setSeen(lock)
            }}
          >
            {t`解锁…`}
          </Button>
          {locked && <span className="kc-run-note-inline">{t`先解开顶栏的交易锁`}</span>}
        </div>
      ))}
      {refusal && (
        <p className="kc-run-note is-danger" role="alert">
          {refusal}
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

function LockText({ lock }: { lock: EngineLock }) {
  return (
    <>
      <strong>
        {lockName(lock.lock)}
        {lock.id !== null && ` · ${lock.id}`}
      </strong>
      <p>{lock.why}</p>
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
  const latest = sameLock(seen, state.view?.snapshot?.engine.locks)
  const changed = refused || !latest
  // 现价数跟着最新一帧走；变了就停在人最后看到的那版。
  const [shown, setShown] = useState(seen)
  if (!changed && latest && latest !== shown) setShown(latest)
  const confirm = () => {
    // 点下去这一刻再对一次：画面还没跟上最新一帧时也不发旧的。
    if (!sameLock(seen, store.get().view?.snapshot?.engine.locks)) return setRefused(true)
    onSend(seen, reason)
  }
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={t`解锁`}
      description={t`确认解除引擎的这把锁`}
      initialFocus={cancel}
      led="warn"
      width={420}
      footer={
        <>
          {/* 默认焦点在取消上：回车不会解锁。 */}
          <Button ref={cancel} onClick={onClose}>{t`取消`}</Button>
          <Button variant="danger" disabled={!current || changed || locked} onClick={confirm}>
            {t`确认解锁`}
          </Button>
        </>
      }
    >
      <div className="kc-run-confirm">
        <LockText lock={shown} />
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
