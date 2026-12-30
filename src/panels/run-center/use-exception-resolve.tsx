// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { ENGINE_STOP_REASON_MAX, type EngineException } from '@katanaview/market/wire/engine'
import { useRef, useState, useSyncExternalStore } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import { ExceptionFacts, isDrawdownStop } from './ExceptionFacts'
import { sameConfirm } from './run-center-model'

/**
 * 回撤停止单的 releases 带现价回撤；token 只由单号和停止台阶算（k-atana drawdown_live.stop_locks），
 * 停止线改了 token 不换，所以两条线单独对。别的单子话是固定的，逐字对。
 */
export function sameException(seen: EngineException, latest: readonly EngineException[] | undefined) {
  const live = isDrawdownStop(seen)
  return sameConfirm(
    seen,
    latest?.find((item) => item.id === seen.id),
    (row) => (live ? [row.why, row.stop_pct, row.next_stop_pct] : [row.why, row.releases]),
    (row) => (live ? row.releases : ''),
  )
}

/**
 * 「恢复」这类按钮背后的一套：按钮、确认框、发 exception.resolve、回执的话。
 * 单子关掉后那一行随下一帧消失，回执的话留在 outcome 里。
 */
export function useExceptionResolve({
  store,
  current,
  locked,
}: {
  store: EngineStore
  /** 快照是不是眼下的。 */
  current: boolean
  /** 全局交易锁锁着：关单放开加仓，不让点。 */
  locked: boolean
}) {
  const { t } = useLingui()
  const [seen, setSeen] = useState<EngineException | null>(null)
  const [pending, setPending] = useState(false)
  const [answer, setAnswer] = useState<{ ok: boolean; message: string } | null>(null)
  const send = async (row: EngineException, reason: string) => {
    setSeen(null)
    setPending(true)
    const result = await store.resolve({ id: row.id, token: row.token, reason })
    setPending(false)
    setAnswer(result.message === undefined ? null : { ok: result.ok, message: result.message })
  }
  /** 只有要人点（confirm、venue）且能点的单子有按钮；还差什么（missing）时没有。 */
  const button = (row: EngineException) => {
    if ((row.action !== 'confirm' && row.action !== 'venue') || row.missing !== null || !row.releasable) return null
    return (
      <>
        <Button
          size="sm"
          disabled={!current || pending || locked}
          onClick={() => {
            setAnswer(null)
            setSeen(row)
          }}
        >
          {isDrawdownStop(row) ? t`恢复` : row.action === 'venue' ? t`交易所处理好了…` : t`处理…`}
        </Button>
        {locked && <span className="kc-run-note-inline">{t`先解开顶栏的交易锁`}</span>}
      </>
    )
  }
  const outcome = (
    <>
      {answer && (
        <p className={`kc-run-note${answer.ok ? '' : ' is-danger'}`} role={answer.ok ? 'status' : 'alert'}>
          {answer.message}
        </p>
      )}
      {seen && (
        <ResolveDialog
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
  return { button, outcome }
}

function ResolveDialog({
  seen,
  store,
  current,
  locked,
  onClose,
  onSend,
}: {
  seen: EngineException
  store: EngineStore
  current: boolean
  locked: boolean
  onClose: () => void
  onSend: (row: EngineException, reason: string) => void
}) {
  const { t } = useLingui()
  const cancel = useRef<HTMLButtonElement>(null)
  const [reason, setReason] = useState('')
  const [refused, setRefused] = useState(false)
  const state = useSyncExternalStore(store.subscribe, store.get, store.get)
  const latest = sameException(seen, state.view?.snapshot?.engine.exceptions)
  const changed = refused || !latest
  // 现价数跟着最新一帧走；变了就停在人最后看到的那版。
  const [shown, setShown] = useState(seen)
  if (!changed && latest && latest !== shown) setShown(latest)
  const confirm = () => {
    // 点下去这一刻再对一次：画面还没跟上最新一帧时也不发旧的。
    if (!sameException(seen, store.get().view?.snapshot?.engine.exceptions)) return setRefused(true)
    onSend(seen, reason)
  }
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={isDrawdownStop(seen) ? t`恢复` : t`处理例外单`}
      description={isDrawdownStop(seen) ? t`确认解除这个账户的回撤停止` : t`确认关掉这张例外单`}
      initialFocus={cancel}
      led="warn"
      width={420}
      footer={
        <>
          {/* 默认焦点在取消上：回车不会确认。 */}
          <Button ref={cancel} onClick={onClose}>{t`取消`}</Button>
          <Button variant="danger" disabled={!current || changed || locked} onClick={confirm}>
            {isDrawdownStop(seen) ? t`确认恢复` : t`确认处理`}
          </Button>
        </>
      }
    >
      <div className="kc-run-attach">
        <ExceptionFacts row={shown} />
        <label className="kc-field">
          <span>
            <Trans>原因（可不填）</Trans>
          </span>
          <TextInput
            value={reason}
            maxLength={ENGINE_STOP_REASON_MAX}
            autoComplete="off"
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        {changed && (
          <p className="kc-run-note is-danger" role="alert">
            <Trans>单子的内容变了，没有发送。关掉后看最新的再确认。</Trans>
          </p>
        )}
      </div>
    </ConsoleDialog>
  )
}
