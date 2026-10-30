// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import {
  ENGINE_STOP_REASON_MAX,
  type EngineBudgetState,
  type EngineGuardMode,
  type EngineOrderRejectRecord,
  type EngineInstanceCommand,
  type EngineSnapshot,
} from '@katanaview/market/wire'
import { Fragment, useState } from 'react'
import type { EngineStore } from '../../connections/engine'
import { formatTime } from '../../time/format'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Led } from '../../ui/Led'
import { TextInput } from '../../ui/TextInput'
import { InstanceBudgetForm } from './InstanceBudgetForm'
import { InstanceParamsForm } from './InstanceParamsForm'
import {
  budgetSummary,
  guardHint,
  orderCheckName,
  effectiveState,
  instanceActionName,
  instanceActions,
  instanceCommandHint,
  instanceLed,
  instanceRows,
  instanceStateName,
  isLiveExec,
  minutesUntil,
  type InstanceRow,
} from './run-center-model'

// 实例列表（#1478，ADR 0042）：一行一个实例，列是策略（名字加版本）、账户（带实盘或模拟牌）、品种、状态灯、操作。
// 按钮只给当下合法的那几个（迁移表在 run-center-model 的 instanceActions）。暂停、只停开仓、停止点了弹一个能不填的原因框（不是确认：减风险的永远发得出去）；
// 恢复要确认，框里写明账户和是否实盘，交易锁锁着时按钮灰着。「参数」在行内展开成表单。

type Dialog = { command: EngineInstanceCommand; row: InstanceRow }

export function InstancesView({
  snapshot,
  store,
  locked,
  budgets,
  guards,
  rejects,
  now,
}: {
  snapshot: EngineSnapshot
  store: EngineStore
  /** 服务存的各实例额度、回撤和风控暂停（engine.watch 的 view.budgets）。 */
  budgets: Record<string, EngineBudgetState>
  /** 各账户怎么守额度（engine.watch 的 view.accountGuards）。 */
  guards: Record<string, EngineGuardMode>
  /** 最近被网关拒的引擎下单（view.orderRejects），新的在前。 */
  rejects: EngineOrderRejectRecord[]
  now: number
  /** 全局交易锁锁着：恢复是加风险的，锁着时不让恢复。 */
  locked: boolean
}) {
  const { t } = useLingui()
  const rows = instanceRows(snapshot)
  const live = isLiveExec(snapshot.engine.exec)
  const [open, setOpen] = useState<{ id: string; kind: 'params' | 'budget' } | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  return (
    <section aria-label={t`实例`}>
      <h4 className="kc-run-title">
        {t`实例`} <span>{t`${rows.length} 个实例`}</span>
      </h4>
      {rows.length === 0 ? (
        <p className="kc-run-empty">{t`引擎里没有实例`}</p>
      ) : (
        <table className="kc-run-table kc-run-instances">
          <thead>
            <tr>
              <th>{t`策略`}</th>
              <th>{t`账户`}</th>
              <th>{t`品种`}</th>
              <th>{t`状态`}</th>
              <th>{t`额度`}</th>
              <th>{t`操作`}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const { instance } = row
              const budget = budgets[instance.id]
              const state = effectiveState(instance, budget)
              const stateText = instanceStateName(state)
              return (
                <Fragment key={instance.id}>
                  <tr data-instance={instance.id}>
                    <td>
                      <strong>{row.name}</strong> <span className="kc-run-strategy-id">{row.version}</span>
                      <div className="kc-run-strategy-id">{instance.id}</div>
                    </td>
                    <td>
                      {instance.account}{' '}
                      <span className={`kc-run-exec${live ? ' is-live' : ''}`}>{live ? t`实盘` : t`模拟`}</span>
                    </td>
                    <td>{instance.symbols.join(' / ')}</td>
                    <td>
                      <span className="kc-run-instance-state">
                        <Led state={instanceLed(state)} label={t`状态：${stateText}`} />
                        {stateText}
                      </span>
                    </td>
                    <td className="kc-run-budget-cell">
                      <div>{budgetSummary(budget?.budget ?? null)}</div>
                      {budget?.drawdown != null && <div>{t`当前回撤 ${budget.drawdown}`}</div>}
                      {budget?.pending && (
                        <div className="kc-run-note-inline is-warn">
                          {now < budget.pending.confirmableAt
                            ? t`放宽待生效：${minutesUntil(budget.pending.confirmableAt, now)} 分钟后生效`
                            : t`放宽冷却已到，等你确认`}
                        </div>
                      )}
                      <div className="kc-run-budget-hint">{guardHint(guards[instance.account])}</div>
                    </td>
                    <td>
                      <span className="kc-run-actions">
                        {instanceActions(state).map((command) => {
                          const blocked = command === 'resume' && locked
                          const name = instanceActionName(command)
                          return (
                            <span key={command} title={blocked ? t`交易锁锁着` : undefined}>
                              <Button
                                size="sm"
                                variant={command === 'stop' ? 'danger' : undefined}
                                disabled={blocked}
                                aria-label={t`${name} ${instance.id}`}
                                onClick={() => {
                                  setNotice(null)
                                  setDialog({ command, row })
                                }}
                              >
                                {name}
                              </Button>
                            </span>
                          )
                        })}
                        <Button
                          size="sm"
                          aria-expanded={open?.id === instance.id && open.kind === 'params'}
                          aria-label={t`参数 ${instance.id}`}
                          onClick={() =>
                            setOpen(
                              open?.id === instance.id && open.kind === 'params'
                                ? null
                                : { id: instance.id, kind: 'params' },
                            )
                          }
                        >
                          {t`参数`}
                        </Button>
                        <Button
                          size="sm"
                          aria-expanded={open?.id === instance.id && open.kind === 'budget'}
                          aria-label={t`额度 ${instance.id}`}
                          onClick={() =>
                            setOpen(
                              open?.id === instance.id && open.kind === 'budget'
                                ? null
                                : { id: instance.id, kind: 'budget' },
                            )
                          }
                        >
                          {t`额度`}
                        </Button>
                      </span>
                    </td>
                  </tr>
                  {open?.id === instance.id && (
                    <tr className="kc-run-params-row">
                      <td colSpan={6}>
                        {open.kind === 'params' ? (
                          <InstanceParamsForm row={row} live={live} store={store} />
                        ) : (
                          <InstanceBudgetForm
                            row={row}
                            state={budget}
                            now={now}
                            store={store}
                            guard={guards[instance.account]}
                          />
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      )}
      {rejects.length > 0 && (
        <div aria-label={t`被拒的下单`}>
          <h4 className="kc-run-title">
            {t`被拒的下单`} <span>{t`最近 ${rejects.length} 条`}</span>
          </h4>
          <table className="kc-run-table">
            <thead>
              <tr>
                <th>{t`时间`}</th>
                <th>{t`实例`}</th>
                <th>{t`拦在`}</th>
                <th>{t`原因`}</th>
              </tr>
            </thead>
            <tbody>
              {rejects.map((reject) => (
                <tr key={`${reject.at}-${reject.clientOrderId}`}>
                  <td>{formatTime(reject.at)}</td>
                  <td>{reject.instance}</td>
                  <td>{orderCheckName(reject.check)}</td>
                  <td>{reject.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {notice && (
        <p className="kc-run-note is-warn" role="alert">
          {notice}
        </p>
      )}
      <CommandDialog
        dialog={dialog}
        live={live}
        budgets={budgets}
        onClose={() => setDialog(null)}
        onSend={async (command, id, reason) => {
          setDialog(null)
          const result = await store.instance(command, id, reason)
          if (!result.ok) {
            const name = instanceActionName(command)
            const message = result.message
            setNotice(t`${name} ${id} 没成功：${message}`)
          }
        }}
      />
    </section>
  )
}

function CommandDialog({
  dialog,
  live,
  budgets,
  onClose,
  onSend,
}: {
  dialog: Dialog | null
  live: boolean
  budgets: Record<string, EngineBudgetState>
  onClose: () => void
  onSend: (command: EngineInstanceCommand, id: string, reason: string) => void
}) {
  const { t } = useLingui()
  const [reason, setReason] = useState('')
  const [shown, setShown] = useState<Dialog | null>(null)
  // 每次打开都从空的原因起步（上一次的不带过来）：由 props 推导的状态在渲染时调整。
  if (dialog && dialog !== shown) {
    setShown(dialog)
    setReason('')
  }
  const current = dialog ?? shown
  if (!current) return null
  const { command, row } = current
  const id = row.instance.id
  const name = instanceActionName(command)
  const send = () => onSend(command, id, reason)
  const account = row.instance.account
  const mode = live ? t`实盘，真钱` : t`模拟`
  return (
    <ConsoleDialog
      open={dialog !== null}
      onOpenChange={(next) => !next && onClose()}
      title={t`${name}实例`}
      description={t`对实例 ${id} 发出${name}`}
      led={command === 'resume' ? 'warn' : 'off'}
      width={420}
      footer={
        <>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant={command === 'resume' ? 'primary' : command === 'stop' ? 'danger' : undefined} onClick={send}>
            {name}
          </Button>
        </>
      }
    >
      <div className="kc-run-confirm">
        <p>{instanceCommandHint(command, id)}</p>
        {command === 'resume' && (
          <p className="kc-run-warn">
            <Trans>
              账户 {account}（{mode}）：恢复后策略会按规则重新下单。
            </Trans>
          </p>
        )}
        {command === 'resume' && budgets[id]?.riskPaused && (
          <p className="kc-run-warn">
            {t`风控暂停：回撤 ${budgets[id].riskPaused.drawdown} 碰到了线 ${budgets[id].riskPaused.line}；当前回撤 ${budgets[id].drawdown ?? '—'}。`}
          </p>
        )}
        <label className="kc-run-reason">
          <span>{t`原因（可不填）`}</span>
          <TextInput
            aria-label={t`原因`}
            placeholder={t`例：核对持仓`}
            value={reason}
            maxLength={ENGINE_STOP_REASON_MAX}
            autoComplete="off"
            onChange={(event) => setReason(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                send()
              }
            }}
          />
        </label>
        <p className="kc-run-reason-hint">{t`写进引擎的干预日志；不填也能发。`}</p>
      </div>
    </ConsoleDialog>
  )
}
