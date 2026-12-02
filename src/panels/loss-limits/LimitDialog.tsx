// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import type { MessageDescriptor } from '@lingui/core'
import { useEffect, useEffectEvent, useState } from 'react'
import type { Translated } from '../../i18n/translate-message'
import type { RiskLimitStatus } from '@katanaview/market/wire/trading'
import {
  type AccountRiskView,
  checkLimit,
  LIMIT_INFO,
  LIMIT_KINDS,
  limitName,
  previewChange,
  type Limit,
  type LimitAction,
  type LimitKind,
} from '../../execution/risk'
import { canon, D, type Account } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { NumberInput } from '../../ui/NumberInput'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { usePanelHost } from '../kit/host'
import { FormMessage } from '../ledger-tables/FormMessage'
import { FormRow } from '../ledger-tables/FormRow'
import { ACTION_NAMES, currentText, limitText } from '../ledger-tables/loss-limits-model'

// 设限额 / 删限额的对话框（决策记录 0021）：先填，再看确认页（旧值 → 新值、立即生效还是放宽要冷却、会不会马上越限），点「确认设置」才写。
// 写只经 host.riskAction（发给服务里的风控）。收紧和新增立即生效；放宽（调高、动作变弱、删除）进待生效，24 小时后再确认一次。

const DEFAULTS: Record<LimitKind, number> = {
  dailyLoss: 1000,
  dailyProfit: 2000,
  consecutiveLosses: 3,
  maxTrades: 20,
  grossExposure: 50_000,
  topConcentration: 50,
}
const UNIT_STEP: Record<string, number> = { money: 100, count: 1, percent: 5 }
const ACTION_HINT: Record<LimitAction, MessageDescriptor> = {
  notify: msg({ message: '只提示，不拦下单', context: 'tooltip' }),
  reduceOnly: msg({ message: '新开仓、加仓、反向开仓的单都拒；平仓、减仓、撤单照常', context: 'tooltip' }),
  lock: msg({ message: '拒新单、改单、接受待确认订单；平仓与撤单照常放行', context: 'tooltip' }),
}

export type LimitDialogTarget = { mode: 'edit'; limit: Limit | null } | { mode: 'delete'; limit: Limit }

export function LimitDialog({
  account,
  view,
  target,
  onClose,
  onDone,
}: {
  account: Account
  view: AccountRiskView
  target: LimitDialogTarget
  onClose: () => void
  onDone: (message: string) => void
}) {
  const { t } = useLingui()
  const accountName = account.name
  const title =
    target.mode === 'delete'
      ? t`删除限额 · ${accountName}`
      : target.limit
        ? t`改限额 · ${accountName}`
        : t`添加限额 · ${accountName}`
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={title}
      description={t`设置账户的风险限额。保存前会先给一个确认页，说明这次改动怎么生效。`}
      width={560}
      className="kc-lt-dialog"
    >
      <LimitForm account={account} view={view} target={target} onClose={onClose} onDone={onDone} />
    </ConsoleDialog>
  )
}

function LimitForm({
  account,
  view,
  target,
  onClose,
  onDone,
}: {
  account: Account
  view: AccountRiskView
  target: LimitDialogTarget
  onClose: () => void
  onDone: (message: string) => void
}) {
  const { i18n, t } = useLingui()
  const host = usePanelHost()
  const taken = new Set(view.limits.map((limit) => limit.kind))
  const free = LIMIT_KINDS.filter((kind) => !taken.has(kind))
  const existing = target.limit
  const [kind, setKind] = useState<LimitKind>(existing?.kind ?? free[0] ?? 'dailyLoss')
  const info = LIMIT_INFO[kind]
  const [value, setValue] = useState<number>(existing ? Number(existing.value) : DEFAULTS[kind])
  const [threshold, setThreshold] = useState<number>(existing?.lossThreshold ? Number(existing.lossThreshold) : 0)
  const [action, setAction] = useState<LimitAction>(existing?.action ?? 'reduceOnly')
  const [confirming, setConfirming] = useState(target.mode === 'delete')
  const [message, setMessage] = useState<string | null>(null)

  const draft = {
    kind,
    accountId: account.id,
    value: canon(new D(value)),
    action: info.actions.includes(action) ? action : 'reduceOnly',
    lossThreshold: kind === 'consecutiveLosses' ? canon(new D(threshold)) : null,
  }
  const checked = target.mode === 'delete' ? null : checkLimit(draft)
  const invalid = typeof checked === 'string' ? checked : null
  const next: Limit | null = target.mode === 'delete' ? null : typeof checked === 'string' ? null : checked
  const preview =
    confirming && (target.mode === 'delete' || next)
      ? previewChange(view.limits, next, { accountId: account.id, kind })
      : null
  // 「设了以后马上会越限」的提醒：问服务里的风控，如果设了这条限额现在的使用度是多少（异步，问到之前不显示）
  const probeKey = next && preview?.immediate ? JSON.stringify(next) : ''
  const [probed, setProbed] = useState<{ key: string; status: Translated<RiskLimitStatus> | null }>({
    key: '',
    status: null,
  })
  const askProbe = useEffectEvent(async () => {
    const answer = await host.execution.risk.probe(account.id, next!)
    return answer.ok && 'status' in answer ? answer.status : null
  })
  useEffect(() => {
    if (probeKey === '') return
    let current = true
    void askProbe().then((status) => {
      if (current) setProbed({ key: probeKey, status })
    })
    return () => {
      // 这个变量是 effect 或渲染里自己声明的局部量，不是 props / state；react/immutability 把它当成「渲染后重赋值」（oxlint 1.x 新规则的误报）。
      // oxlint-disable-next-line react/immutability
      current = false
    }
  }, [probeKey])
  const probe = probeKey !== '' && probed.key === probeKey ? probed.status : null

  const hasPending = view.pending.some((item) => item.key === `${kind}@${account.id}`)
  const noChange = preview?.change === 'same' && !hasPending

  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true)
    try {
      const result = await host.riskAction(
        target.mode === 'delete'
          ? { type: 'limit.delete', accountId: account.id, kind, confirmed: true }
          : { type: 'limit.set', limit: next!, confirmed: true },
      )
      if (!result.ok) return setMessage(result.message)
      onDone(result.message)
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const currency = account.currency
  const infoName = info.name
  const currentValue = probe && probe.current !== null ? currentText(kind, probe.current, account) : ''
  const actionName = next ? i18n._(ACTION_NAMES[next.action]) : ''
  const actionHint = next ? i18n._(ACTION_HINT[next.action]) : ''

  return confirming ? (
    <>
      <div className="kc-ll-confirm">
        <h4>{t`确认这次改动`}</h4>
        <p className="kc-ll-change">
          <span>{limitName(kind)}</span>
          <b>
            {preview?.before
              ? `${limitText(preview.before, account)} · ${i18n._(ACTION_NAMES[preview.before.action])}`
              : t`（还没有）`}
          </b>
          <span aria-hidden="true">→</span>
          <b>
            {preview?.after
              ? `${limitText(preview.after, account)} · ${i18n._(ACTION_NAMES[preview.after.action])}`
              : t`（删除）`}
          </b>
        </p>
        {preview?.change === 'same' ? (
          <p className="kc-lt-summary">
            {t`和现在的限额一样，没有改动。`}
            {hasPending ? t`确认后，这条限额待生效的放宽会被取消。` : ''}
          </p>
        ) : preview?.immediate ? (
          <p className="kc-lt-summary">
            {preview.change === 'new' ? t`新增限额，确认后立即生效。` : t`收紧，确认后立即生效。`}
          </p>
        ) : (
          <p className="kc-lt-summary" data-testid="cooldown-note">
            {preview?.change === 'delete' ? (
              <Trans>
                删除限额是放宽：不会马上生效。<b>旧限额继续管用</b>，冷却 24 小时后， 回到这里再确认一次才换；7
                天内不确认就作废。收紧和新增不用冷却。
              </Trans>
            ) : (
              <Trans>
                这是放宽：不会马上生效。<b>旧限额继续管用</b>，冷却 24 小时后， 回到这里再确认一次才换；7
                天内不确认就作废。收紧和新增不用冷却。
              </Trans>
            )}
          </p>
        )}
        {probe && probe.level === 'breached' && probe.current !== null && next && (
          <p className="kc-lt-hint is-warn" role="alert">
            {t`按现在的数（当前 ${currentValue}，估算），这条限额一生效就已经越限：`}
            {LIMIT_INFO[kind].type === 'state'
              ? next.action === 'notify'
                ? t`会提示一次。`
                : t`账户会马上${actionName}，到当天 24:00 才解除。`
              : next.action === 'notify'
                ? t`会提示。`
                : t`会加仓的新单会马上被拒。`}
          </p>
        )}
        {next && <p className="kc-lt-hint">{t`${actionName}：${actionHint}。`}</p>}
        {!view.enforced && (
          <p className="kc-lt-hint">{t`这个账户的单不是在这里下的：限额只显示使用度，拦不住下单。`}</p>
        )}
        <FormMessage text={message} bad />
      </div>
      <div className="k-dlg-foot kc-ll-foot">
        {target.mode === 'edit' && <Button onClick={() => setConfirming(false)}>{t`返回修改`}</Button>}
        <Button onClick={onClose}>{t`取消`}</Button>
        <Button variant={target.mode === 'delete' ? 'danger' : 'primary'} disabled={noChange || busy} onClick={submit}>
          {target.mode === 'delete' ? t`确认删除` : t`确认设置`}
        </Button>
      </div>
    </>
  ) : (
    <>
      <div className="kc-lt-form">
        <FormRow label={t`限额`} hint={info.basis}>
          {existing ? (
            <span className="kc-lt-file">{info.name}</span>
          ) : (
            <Select
              label={t`限额类型`}
              value={kind}
              options={free.map((item) => [item, LIMIT_INFO[item].name] as const)}
              onValue={(item) => {
                const nextKind = item as LimitKind
                setKind(nextKind)
                setValue(DEFAULTS[nextKind])
                if (!LIMIT_INFO[nextKind].actions.includes(action)) setAction('reduceOnly')
              }}
              width={200}
            />
          )}
        </FormRow>
        <FormRow label={info.unit === 'money' ? t`额度（${currency}）` : info.unit === 'percent' ? t`上限` : t`笔数`}>
          <NumberInput
            label={t`${infoName}额度`}
            value={value}
            min={0}
            step={UNIT_STEP[info.unit]}
            unit={info.unit === 'money' ? account.currency : info.unit === 'percent' ? '%' : t`笔`}
            onValue={setValue}
            width={160}
            invalid={invalid !== null}
          />
        </FormRow>
        {kind === 'consecutiveLosses' && (
          <FormRow
            label={t`亏损阈值`}
            hint={t({ message: '亏损要达到这个金额才算一次亏；0 是任何亏损都算', context: 'tooltip' })}
          >
            <NumberInput
              label={t`亏损阈值`}
              value={threshold}
              min={0}
              step={10}
              unit={account.currency}
              onValue={setThreshold}
              width={160}
            />
          </FormRow>
        )}
        <FormRow label={t`越限时`} hint={i18n._(ACTION_HINT[draft.action])}>
          <Segmented
            label={t`越限动作`}
            value={draft.action}
            options={info.actions.map((item) => [item, i18n._(ACTION_NAMES[item])] as const)}
            onValue={(item) => setAction(item as LimitAction)}
          />
        </FormRow>
      </div>
      <div className="k-dlg-foot kc-ll-foot">
        <FormMessage text={invalid} bad />
        <Button onClick={onClose}>{t`取消`}</Button>
        <Button variant="primary" disabled={invalid !== null} onClick={() => setConfirming(true)}>
          {t`下一步：确认…`}
        </Button>
      </div>
    </>
  )
}
