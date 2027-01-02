// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { credentialsClient, type CredentialRow } from '../../connections/connect/builtin-credentials'
import { getBuiltinToolHost } from '../../connections/agent/builtin-chat'
import {
  tasksClient,
  type PushChannel,
  type PushPreview,
  type PushRecord,
  type Run,
  type Task,
} from '../../connections/sources/tasks'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { Textarea } from '@katana-ui/react'
import { TextInput } from '../../ui/TextInput'
import { PushChannelPicker } from './PushChannelPicker'
import { PushPreviewList } from './PushPreviewList'
import {
  EMPTY_DRAFT,
  TRIGGER_KINDS,
  draftInput,
  draftOf,
  stockReportTemplate,
  pushStatusName,
  triggerName,
  type DraftField,
  type TaskDraft,
} from './task-runs-model'

// 新建 / 改一个无人值守任务（#1915 第五刀）。上限三项必填、没有默认值：空着不让存，也不替用户猜。
// 工具默认只读；勾「可以用写工具」时列进来这个模型被允许碰的写工具，它们在无人值守的运行里一律只进待确认，人不点不生效。
// 完成后推送（#2774）：关 / 自动推到勾的通知渠道；开之前能拿这个任务上一份报告「预览消息」「测试发送」（没有报告就说清楚要先跑一次）。

export function TaskForm({
  open,
  task,
  onClose,
  onSaved,
  channels,
  pushAvailable,
  lastRun,
}: {
  open: boolean
  /** 改这个任务；不给是新建。 */
  task: Task | null
  onClose: () => void
  onSaved: () => void
  /** 可选的通知渠道。 */
  channels: readonly PushChannel[]
  pushAvailable: boolean
  /** 这个任务最近一份有报告的运行：预览与测试发送拿它；新任务没有。 */
  lastRun: Run | null
}) {
  const { t } = useLingui()
  const [draft, setDraft] = useState<TaskDraft>(() => (task ? draftOf(task) : EMPTY_DRAFT))
  const [bad, setBad] = useState<DraftField | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [credentials, setCredentials] = useState<readonly CredentialRow[]>([])
  const [preview, setPreview] = useState<readonly PushPreview[] | null>(null)
  const [tested, setTested] = useState<readonly PushRecord[] | null>(null)
  const [trying, setTrying] = useState<'preview' | 'test' | null>(null)
  const [tryFailed, setTryFailed] = useState<string | null>(null)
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

  // 预览与测试发送都拿上一份报告、按现在勾的渠道；结果只在表单里看，测试发送的结果也记在那次运行上（运行详情看得到）。
  const tryPush = async (kind: 'preview' | 'test') => {
    if (!lastRun) return
    setTrying(kind)
    setTryFailed(null)
    const channelIds = draft.pushChannels
    if (kind === 'preview') {
      const result = await tasksClient.preview(lastRun.id, channelIds, draft.name.trim() || undefined)
      setTrying(null)
      if (result.ok) setPreview(result.value)
      else setTryFailed(result.status === 0 ? t`没有连上本机服务` : t`没能预览（${result.field ?? result.status}）`)
      return
    }
    const result = await tasksClient.push(lastRun.id, channelIds, true)
    setTrying(null)
    if (result.ok) setTested(result.value.pushes.slice(-channelIds.length))
    else setTryFailed(result.status === 0 ? t`没有连上本机服务` : t`没能测试发送（${result.field ?? result.status}）`)
  }

  const credentialOptions: (readonly [string, string])[] = [
    ['', t`服务环境变量里的模型`],
    ...credentials.flatMap((row) => (row.state === 'ok' ? [[row.slug, `${row.label} · ${row.model}`] as const] : [])),
  ]
  // A 股每日复盘的两份模板（#2165）：只填名称、提示词与时间，上限三项照旧由用户填。盘前 08:30、收盘后 15:30（#1980 的场景），只在交易日跑。
  const rules = t`每一句话里的数字、涨跌、家数都要来自数据集，句末用 [^dataset:编号] 标出处；没有数据支撑的不要写；不要给买卖建议，不下单。`
  const [stock, setStock] = useState('')
  const [days, setDays] = useState('')
  const [showStock, setShowStock] = useState(false)
  const report = stockReportTemplate(stock, days, rules)
  const templates = [
    {
      label: t`盘前早报（08:30）`,
      draft: {
        name: t`A 股盘前早报`,
        prompt: t`盘前早报：昨日盘面（涨停、跌停、炸板、情绪）、题材强弱、今日看点。${rules}`,
        trigger: 'cron' as const,
        cron: '30 8 * * 1-5',
        timezone: 'Asia/Shanghai',
        tradingDays: true,
      },
    },
    {
      label: t`收盘后复盘（15:30）`,
      draft: {
        name: t`A 股收盘后复盘`,
        prompt: t`写今日复盘：一句话总结、涨停梯队与封板率、题材轮动、龙虎榜。${rules}`,
        trigger: 'cron' as const,
        cron: '30 15 * * 1-5',
        timezone: 'Asia/Shanghai',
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
                  onClick={() => {
                    setShowStock(false)
                    setDraft((was) => ({ ...was, ...template.draft }))
                  }}
                >
                  {template.label}
                </Button>
              ))}
              <Button
                size="sm"
                aria-expanded={showStock}
                onClick={() => setShowStock(!showStock)}
              >{t`个股量价报告`}</Button>
            </div>
            {showStock && (
              <>
                <label className="kc-task-field">
                  <span>{t`品种代码（六位代码加 .XSHG、.XSHE 或 .BJSE）`}</span>
                  <TextInput value={stock} autoComplete="off" onChange={(e) => setStock(e.target.value)} />
                </label>
                <label className="kc-task-field">
                  <span>{t`最近几个交易日`}</span>
                  <TextInput
                    value={days}
                    inputMode="numeric"
                    autoComplete="off"
                    onChange={(e) => setDays(e.target.value)}
                  />
                </label>
                <Button
                  size="sm"
                  disabled={!report}
                  onClick={() => {
                    if (report) {
                      setDraft((was) => ({ ...was, ...report }))
                      setShowStock(false)
                    }
                  }}
                >{t`填入任务`}</Button>
              </>
            )}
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
          <Textarea
            className="k-in"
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
              <span>{t`时区`}</span>
              <TextInput
                aria-label={t`时区`}
                autoComplete="off"
                value={draft.timezone}
                onChange={(event) => set('timezone', event.target.value)}
              />
            </label>
          </div>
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
        <fieldset className="kc-task-caps kc-task-push" {...input('push')}>
          <legend>{t`完成后推送`}</legend>
          <Segmented
            label={t`推送方式`}
            value={draft.pushMode}
            options={[
              ['off', t`关`],
              ['auto', t`自动推`],
            ]}
            onValue={(value) => set('pushMode', value as TaskDraft['pushMode'])}
          />
          {draft.pushMode === 'auto' && !pushAvailable && (
            <p className="kc-task-hint" role="status">
              {t`这个服务没有推送渠道，存了也不会推`}
            </p>
          )}
          {draft.pushMode === 'auto' && (
            <>
              <PushChannelPicker
                channels={channels}
                selected={draft.pushChannels}
                onChange={(next) => {
                  set('pushChannels', next)
                  setPreview(null)
                  setTested(null)
                }}
                label={t`推到哪些渠道`}
              />
              <p className="kc-task-hint">{t`报告先进收件箱再推；静默期里不推。`}</p>
              <span className="kc-task-row">
                <Button
                  size="sm"
                  disabled={!lastRun || draft.pushChannels.length === 0 || trying !== null}
                  onClick={() => void tryPush('preview')}
                >
                  {trying === 'preview' ? t`正在排版` : t`预览消息`}
                </Button>
                <Button
                  size="sm"
                  disabled={!lastRun || draft.pushChannels.length === 0 || trying !== null}
                  onClick={() => void tryPush('test')}
                >
                  {trying === 'test' ? t`正在发送` : t`用上一份报告测试发送`}
                </Button>
              </span>
              {!lastRun && (
                <p className="kc-task-hint" role="status">
                  {task
                    ? t`这个任务还没有写出过报告：跑完一次才能预览和测试发送`
                    : t`新任务还没有报告：存下来跑一次，再回来预览和测试发送`}
                </p>
              )}
              {tryFailed && (
                <p className="kc-task-error" role="alert">
                  {tryFailed}
                </p>
              )}
              {tested && <span className="kc-task-subhead">{t`测试发送结果`}</span>}
              {tested && (
                <ul className="kc-task-tested" aria-label={t`测试发送结果`}>
                  {tested.map((item) => (
                    <li key={item.destination} data-status={item.status}>
                      <strong>{item.name}</strong>
                      <span>{pushStatusName(item.status)}</span>
                      {item.reason && <span className="kc-task-channel-meta">{item.reason}</span>}
                    </li>
                  ))}
                </ul>
              )}
              {preview && <span className="kc-task-subhead">{t`消息预览（只排版，不发送）`}</span>}
              {preview && <PushPreviewList items={preview} />}
            </>
          )}
        </fieldset>
        {bad && (
          <p className="kc-task-error" role="alert">
            {bad === 'push' ? t`自动推至少勾一个渠道` : t`这一项还没填对`}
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
