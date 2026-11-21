// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { credentialsClient, type CredentialRow } from '../../connections/builtin-credentials'
import { getBuiltinToolHost } from '../../connections/builtin-chat'
import { tasksClient, type Task } from '../../connections/tasks'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { TextInput, inputClass } from '../../ui/TextInput'
import { CN_EXCHANGE_ZONE, formHint } from './task-time'
import {
  EMPTY_DRAFT,
  TRIGGER_KINDS,
  draftInput,
  draftOf,
  triggerName,
  type DraftField,
  type TaskDraft,
} from './task-runs-model'

// 新建 / 改一个无人值守任务（#1915 第五刀）。上限三项必填、没有默认值：空着不让存，也不替用户猜。
// 工具默认只读；勾「可以用写工具」时列进来这个模型被允许碰的写工具，它们在无人值守的运行里一律只进待确认，人不点不生效。

export function TaskForm({
  open,
  task,
  now,
  onClose,
  onSaved,
}: {
  open: boolean
  /** 改这个任务；不给是新建。 */
  task: Task | null
  /** 换算时刻用的参考时刻（TaskRuns 给）。 */
  now: number
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = useLingui()
  // 显示时区变了提示行要跟着变（决策记录 0023）。
  const display = useDisplayZone()
  const [draft, setDraft] = useState<TaskDraft>(() => (task ? draftOf(task) : EMPTY_DRAFT))
  const [bad, setBad] = useState<DraftField | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [credentials, setCredentials] = useState<readonly CredentialRow[]>([])
  const set = <K extends keyof TaskDraft>(key: K, value: TaskDraft[K]) => setDraft((was) => ({ ...was, [key]: value }))

  useEffect(() => {
    void credentialsClient.list().then((list) => setCredentials(list?.credentials ?? []))
  }, [])

  const save = async () => {
    const host = getBuiltinToolHost()
    const credential = draft.credential || null
    // 写工具只列这个模型被允许碰的；不知道是谁（服务没配好模型）就只有读。
    const agent = draft.writes ? await tasksClient.agent(credential) : undefined
    const checked = draftInput(draft, [...(host?.specs(agent) ?? [])])
    if (!checked.ok) {
      setBad(checked.field)
      return
    }
    setBad(null)
    setSaving(true)
    const result = task ? await tasksClient.update(task.id, checked.input) : await tasksClient.create(checked.input)
    setSaving(false)
    if (!result.ok) {
      setFailed(result.status === 0 ? t`没有连上本机服务` : t`服务不收这个任务（${result.field ?? result.status}）`)
      return
    }
    onSaved()
  }

  const credentialOptions: (readonly [string, string])[] = [
    ['', t`服务环境变量里的模型`],
    ...credentials.flatMap((row) => (row.state === 'ok' ? [[row.slug, `${row.label} · ${row.model}`] as const] : [])),
  ]
  // A 股每日复盘的两份模板（#2165）：只填名称、提示词与时间，上限三项照旧由用户填。盘前 08:30、收盘后 15:30（#1980 的场景），只在交易日跑。
  const rules = t`每一句话里的数字、涨跌、家数都要来自数据集，句末用 [^dataset:编号] 标出处；没有数据支撑的不要写；不要给买卖建议，不下单。`
  const templates = [
    {
      label: t`盘前早报（08:30）`,
      draft: {
        name: t`A 股盘前早报`,
        prompt: t`写今天开盘前的 A 股早报：昨天的盘面（涨停、跌停、炸板、情绪）、题材强弱、今天开盘要看什么。${rules}`,
        trigger: 'cron' as const,
        cron: '30 8 * * 1-5',
        tradingDays: true,
      },
    },
    {
      label: t`收盘后复盘（15:30）`,
      draft: {
        name: t`A 股收盘后复盘`,
        prompt: t`写今天的 A 股复盘：一句话总结、涨停梯队与封板率、题材轮动、龙虎榜。${rules}`,
        trigger: 'cron' as const,
        cron: '30 15 * * 1-5',
        tradingDays: true,
      },
    },
  ]
  const input = (field: DraftField) => (bad === field ? { 'aria-invalid': true } : {})
  const cap = (field: 'maxSteps' | 'maxTokens' | 'maxDurationSec', label: string) => (
    <label className="kc-task-field">
      <span>{label}</span>
      <TextInput
        aria-label={label}
        inputMode="numeric"
        autoComplete="off"
        value={draft[field]}
        onChange={(event) => set(field, event.target.value)}
        {...input(field)}
      />
    </label>
  )

  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={task ? t`改任务` : t`新建任务`}
      description={t`无人值守任务：到点由本机服务里的助手跑，写好的报告放进收件箱`}
      led="off"
      width={520}
      footer={
        <>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" disabled={saving} onClick={() => void save()}>
            {t`保存`}
          </Button>
        </>
      }
    >
      <div className="kc-task-form">
        {!task && (
          <div className="kc-task-field">
            <span>{t`A 股复盘模板`}</span>
            <div className="kc-task-row">
              {templates.map((template) => (
                <Button
                  key={template.label}
                  size="sm"
                  onClick={() => setDraft((was) => ({ ...was, ...template.draft }))}
                >
                  {template.label}
                </Button>
              ))}
            </div>
          </div>
        )}
        <label className="kc-task-field">
          <span>{t`名称`}</span>
          <TextInput
            aria-label={t`任务名称`}
            autoComplete="off"
            value={draft.name}
            onChange={(event) => set('name', event.target.value)}
            {...input('name')}
          />
        </label>
        <label className="kc-task-field">
          <span>{t`提示词`}</span>
          <textarea
            className={inputClass({ multiline: true })}
            aria-label={t`任务提示词`}
            rows={4}
            value={draft.prompt}
            onChange={(event) => set('prompt', event.target.value)}
            {...input('prompt')}
          />
        </label>
        <div className="kc-task-field">
          <span>{t`触发方式`}</span>
          <Segmented
            label={t`触发方式`}
            value={draft.trigger}
            options={TRIGGER_KINDS.map(
              (kind) => [kind, triggerName(kind === 'cron' ? { kind, cron: '' } : { kind })] as const,
            )}
            onValue={(value) => set('trigger', value as TaskDraft['trigger'])}
          />
        </div>
        {draft.trigger === 'cron' && (
          <div className="kc-task-row">
            <label className="kc-task-field">
              <span>{t`cron 表达式（分 时 日 月 周）`}</span>
              <TextInput
                aria-label={t`cron 表达式`}
                placeholder="30 15 * * 1-5"
                autoComplete="off"
                value={draft.cron}
                onChange={(event) => set('cron', event.target.value)}
                {...input('cron')}
              />
            </label>
            <label className="kc-task-field">
              <span>{t`时区（空着：跟你的显示时区）`}</span>
              <TextInput
                aria-label={t`时区`}
                autoComplete="off"
                placeholder={t`跟你的显示时区`}
                disabled={draft.tradingDays}
                value={draft.tradingDays ? CN_EXCHANGE_ZONE : draft.timezone}
                onChange={(event) => set('timezone', event.target.value)}
              />
            </label>
          </div>
        )}
        {draft.trigger === 'cron' && (
          <p className="kc-task-hint" role="note">
            {formHint(draft, display, now)}
          </p>
        )}
        {draft.trigger === 'cron' && (
          <Checkbox checked={draft.tradingDays} onChange={(checked) => set('tradingDays', checked)}>
            {t`只在 A 股交易日跑（休市日跳过，不补）`}
          </Checkbox>
        )}
        {(draft.trigger === 'cron' || draft.trigger === 'afterClose') && (
          <div className="kc-task-field">
            <span>{t`服务没开、错过了一次`}</span>
            <Segmented
              label={t`错过了怎么办`}
              value={draft.missed}
              options={[
                ['catchUp', t`开服务后补跑一次`],
                ['skip', t`跳过`],
              ]}
              onValue={(value) => set('missed', value as TaskDraft['missed'])}
            />
          </div>
        )}
        <div className="kc-task-field">
          <span>{t`模型`}</span>
          <Select
            label={t`任务用的模型`}
            value={draft.credential}
            options={credentialOptions}
            onValue={(value) => set('credential', value)}
          />
        </div>
        <fieldset className="kc-task-caps">
          <legend>{t`上限（必填，超过就停并写明原因）`}</legend>
          <div className="kc-task-row">
            {cap('maxSteps', t`最多几步（工具调用）`)}
            {cap('maxTokens', t`最多多少 token`)}
            {cap('maxDurationSec', t`最长几秒`)}
          </div>
        </fieldset>
        <Checkbox checked={draft.writes} onChange={(checked) => set('writes', checked)}>
          {t`可以用写工具（只进待确认，人不点不生效）`}
        </Checkbox>
        {bad && (
          <p className="kc-task-error" role="alert">
            {t`这一项还没填对`}
          </p>
        )}
        {failed && (
          <p className="kc-task-error" role="alert">
            {failed}
          </p>
        )}
      </div>
    </ConsoleDialog>
  )
}
