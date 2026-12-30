// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useRef, useState } from 'react'
import { engineStageText, type EngineProcessPhase } from '../../connections/service/engine-process'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { useEngineProcess } from '../kit/use-engine-process'

// 运行中心头上起停引擎进程（#3198 判据 5）：就是「策略引擎」连接的连上 / 断开（本机服务起进程、整棵收掉），
// 不另开旁路。跟「停止引擎」是两回事：那个叫节点停开仓、进程照跑；这个把进程关掉。

export function EngineProcessControl() {
  const engine = useEngineProcess()
  if (!engine) return null
  return (
    <EngineProcessView
      phase={engine.phase}
      failure={engine.failure}
      step={engineStageText(engine.row?.stage)}
      reason={engine.row?.reason}
      onStart={engine.start}
      onStop={engine.stop}
      onRetry={engine.restart}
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
