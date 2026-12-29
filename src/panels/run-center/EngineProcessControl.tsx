// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { engineProcessStore, requestEngineProcess, engineStageText } from '../../connections/service/engine-process'
import { localService } from '../../connections/service/local-service'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { usePanelHost } from '../kit/host'
import { engineProcessPhase, type EngineProcessPhase } from './run-center-model'

// 运行中心头上起停引擎进程（#3198 判据 5）：就是「策略引擎」连接的连上 / 断开（本机服务起进程、整棵收掉），
// 不另开旁路。跟「停止引擎」是两回事：那个叫节点停开仓、进程照跑；这个把进程关掉。

/** 起停中问得勤一点，跑稳了放慢（起步值，待定）。 */
const BUSY_POLL_MS = 2000
const STEADY_POLL_MS = 10_000

export function EngineProcessControl() {
  const host = usePanelHost()
  const connection = useSelector(host.store, (state) =>
    state.prefs.connections.find((item) => item.provider === 'engine'),
  )
  const { row } = useSyncExternalStore(engineProcessStore.subscribe, engineProcessStore.get, engineProcessStore.get)
  const status = () => localService.get().status
  const service = useSyncExternalStore(localService.subscribe, status, status)
  const [failure, setFailure] = useState('')
  const on = connection?.on === true
  const phase = engineProcessPhase(on, row)
  const configured = connection !== undefined
  useEffect(() => {
    if (!configured || service === 'checking') return
    const every = phase === 'running' || phase === 'off' ? STEADY_POLL_MS : BUSY_POLL_MS
    const ask = () => void requestEngineProcess(localService.endpoint(), undefined, undefined, 0)
    ask()
    const timer = setInterval(ask, every)
    return () => clearInterval(timer)
  }, [configured, service, phase])
  if (!connection) return null

  const set = (next: boolean) => {
    const result = host.connectionAction({ type: 'setOn', id: connection.id, on: next })
    setFailure(result.ok ? '' : (result.message ?? ''))
  }
  return (
    <EngineProcessView
      phase={phase}
      failure={failure}
      step={engineStageText(row?.stage)}
      reason={row?.reason}
      onStart={() => set(true)}
      onStop={() => set(false)}
      // 连接还记着「连着」而进程起不来：断开再连，服务重新起一次。
      onRetry={() => {
        set(false)
        set(true)
      }}
    />
  )
}

export function EngineProcessView({
  phase,
  failure,
  step,
  reason,
  onStart,
  onStop,
  onRetry,
}: {
  phase: EngineProcessPhase
  failure: string
  /** 启动到哪一步（engineStageText）。 */
  step?: string | undefined
  /** 起不来的原因（服务看护层给的最后几行）。 */
  reason?: string | undefined
  onStart: () => void
  onStop: () => void
  onRetry: () => void
}) {
  const { t } = useLingui()
  const cancel = useRef<HTMLButtonElement>(null)
  const [confirming, setConfirming] = useState(false)
  const words: Record<EngineProcessPhase, string> = {
    off: t`进程已关`,
    worker: t`工作进程仍在运行`,
    unknown: t`状态不明，请核对`,
    starting: t`进程启动中`,
    running: t`进程在跑`,
    restarting: t`进程重启中`,
    failed: t`进程起不来`,
  }
  return (
    <span className="kc-run-process" data-phase={phase}>
      <span role="status">
        {failure ||
          (phase === 'starting' && step) ||
          (phase === 'failed' && reason ? t`进程起不来：${reason}` : words[phase])}
      </span>
      {phase === 'off' ? (
        <Button size="sm" variant="primary" onClick={onStart}>
          {t`启动引擎`}
        </Button>
      ) : (
        <>
          {/* 状态不明时也能再启动：看护层自己也会重试，别让人卡在只能「关闭」上。 */}
          {phase === 'unknown' && <Button size="sm" onClick={onStart}>{t`启动引擎`}</Button>}
          {phase === 'failed' && (
            <Button size="sm" onClick={onRetry}>
              {t`重试`}
            </Button>
          )}
          {/* 在跑的引擎管着仓位，关之前问一次；还没跑起来的直接关。 */}
          <Button
            size="sm"
            variant="ghost"
            onClick={
              phase === 'running' || phase === 'worker' || phase === 'unknown' ? () => setConfirming(true) : onStop
            }
          >
            {t`关闭引擎进程`}
          </Button>
        </>
      )}
      <ConsoleDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t`关闭引擎进程`}
        description={t`确认关闭引擎进程`}
        initialFocus={cancel}
        led="warn"
        width={420}
        footer={
          <>
            <Button ref={cancel} onClick={() => setConfirming(false)}>{t`取消`}</Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirming(false)
                onStop()
              }}
            >
              {t`关闭`}
            </Button>
          </>
        }
      >
        <div className="kc-run-confirm">
          <p>{t`关闭后请核对工作进程是否已退出，策略可能仍在交易。已经挂在交易所的止损仍在。`}</p>
        </div>
      </ConsoleDialog>
    </span>
  )
}
