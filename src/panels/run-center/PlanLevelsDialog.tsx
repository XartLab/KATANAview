// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import type { EnginePlanLevelsInput, EngineSnapshot } from '@katanaview/market/wire/engine'
import { useRef, useState } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import { instanceNotes } from './run-center-model'

// 改计划持仓的止损、止盈价（k-atana instance.set_plan_levels，接口暂定 k-atana#4104）。
// 面板不算价、不判放宽：只把改过的项发给引擎，成没成、要不要确认都照回执说。

/** 点开框时的现价。 */
export type PlanLevelsDraft = { id: string; stop: string | null; takeProfit: string | null }

const PRICE = /^(?=.*[1-9])\d+(\.\d+)?$/

/** 只带和点开时不一样的项；止盈清空是撤掉。填得不对或什么都没改是 null。 */
export function planLevelsChange(
  opened: PlanLevelsDraft,
  stopText: string,
  takeProfitText: string,
): Omit<EnginePlanLevelsInput, 'confirmed'> | null {
  const stop = stopText.trim()
  const takeProfit = takeProfitText.trim()
  const change: Omit<EnginePlanLevelsInput, 'confirmed'> = {}
  if (stop !== (opened.stop ?? '')) {
    if (!PRICE.test(stop)) return null
    change.stop = stop
  }
  if (takeProfit !== (opened.takeProfit ?? '')) {
    if (takeProfit && !PRICE.test(takeProfit)) return null
    change.takeProfit = takeProfit || null
  }
  return Object.keys(change).length > 0 ? change : null
}

export function PlanLevelsDialog({
  opened,
  snapshot,
  current,
  live,
  locked,
  store,
  onClose,
  onDone,
}: {
  opened: PlanLevelsDraft
  snapshot: EngineSnapshot
  /** false：快照过期，不让改。 */
  current: boolean
  live: boolean
  /** 全局交易锁锁着：放宽会被服务拒。 */
  locked: boolean
  store: EngineStore
  onClose: () => void
  /** 引擎回执改成了：传回要显示的那句话。 */
  onDone: (notice: string) => void
}) {
  const { t } = useLingui()
  const cancel = useRef<HTMLButtonElement>(null)
  const [stop, setStop] = useState(opened.stop ?? '')
  const [takeProfit, setTakeProfit] = useState(opened.takeProfit ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // 引擎说这次是放宽：原话摆出来，再点一次才带 confirmed 发。
  const [loosens, setLoosens] = useState<string[] | null>(null)
  const { id } = opened
  const instance = snapshot.instances.find((item) => item.id === id)
  const levels = instance?.planLevels
  const change = planLevelsChange(opened, stop, takeProfit)
  const onExchange = instanceNotes(snapshot, id).stop
  const account = instance?.account ?? ''
  const edit = (set: (value: string) => void) => (value: string) => {
    set(value)
    setLoosens(null)
    setError(null)
  }
  const send = async () => {
    if (!change) return
    setBusy(true)
    setError(null)
    const result = await store.setPlanLevels(id, { ...change, confirmed: loosens !== null })
    setBusy(false)
    if (result.ok) {
      const message = result.message
      return onDone(message ? t`改价 ${id}：引擎已受理。${message}` : t`改价 ${id}：引擎已受理。`)
    }
    const message = result.message
    if (result.loosens) return setLoosens(result.loosens)
    setLoosens(null)
    setError(
      result.unanswered
        ? t`没收到引擎回执，不知道改没改成。看场上的止损价，并到交易所核对挂单。（${message}）`
        : t`没改成：${message}。原来的单还在。`,
    )
  }
  const nowStop = levels?.stop ?? t`无`
  const nowTakeProfit = levels?.takeProfit ?? t`无`
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`改止损、止盈：${id}`}
      description={t`改 ${id} 这笔计划持仓的止损、止盈价`}
      initialFocus={cancel}
      footer={
        <>
          <Button ref={cancel} onClick={onClose}>{t`取消`}</Button>
          <Button
            variant={loosens ? 'danger' : 'primary'}
            disabled={busy || !change || !levels || !current}
            onClick={() => void send()}
          >
            {loosens ? t`确认放宽` : t`改价`}
          </Button>
        </>
      }
    >
      <div className="kc-run-confirm">
        {levels ? (
          <p>{t`现在的计划价：止损 ${nowStop}，止盈 ${nowTakeProfit}。`}</p>
        ) : (
          <p className="kc-run-warn" role="alert">{t`这个实例现在没有计划持仓，不能改价。`}</p>
        )}
        {onExchange && <p>{t`场上：${onExchange}`}</p>}
        {(
          [
            [t`止损价`, stop, setStop],
            [t`止盈价`, takeProfit, setTakeProfit],
          ] as const
        ).map(([label, value, set]) => (
          <div key={label} className="kc-run-field">
            <label>
              <span>{label}</span>
              <TextInput
                aria-label={label}
                inputMode="decimal"
                autoComplete="off"
                value={value}
                onChange={(event) => edit(set)(event.target.value)}
              />
            </label>
          </div>
        ))}
        {opened.takeProfit !== null &&
          (takeProfit.trim() === '' ? (
            <p className="kc-run-warn">{t`提交后撤掉止盈单。`}</p>
          ) : (
            <p className="kc-run-reason-hint">{t`清空止盈价再提交，就是撤掉止盈单。`}</p>
          ))}
        {!current && <p className="kc-run-warn" role="alert">{t`快照过期或读不到，现在不能改价。`}</p>}
        {locked && <p className="kc-run-reason-hint">{t`交易锁锁着：收紧照常，放宽会被拒。`}</p>}
        {live && (
          <p className="kc-run-warn">
            <Trans>实盘账户 {account}，改价会动场上的真实挂单。</Trans>
          </p>
        )}
        {loosens && (
          <div role="alert">
            {loosens.map((line) => (
              <p key={line} className="kc-run-warn">
                {line}
              </p>
            ))}
          </div>
        )}
        {error && (
          <p className="kc-run-warn" role="alert">
            {error}
          </p>
        )}
      </div>
    </ConsoleDialog>
  )
}
