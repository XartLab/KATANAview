// SPDX-License-Identifier: AGPL-3.0-only
import { ASHARE_SECTOR_WINDOWS, ASHARE_ABNORMAL_EVENTS, type AshareRule, type AshareRuleType } from '@katanaview/alerts'
import { useLingui } from '@lingui/react/macro'
import { useContext, useState } from 'react'
import { createStore, useSelector } from '@tanstack/react-store'
import type { Destination } from '../../connections/monitor'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { PanelHostContext, type PanelHost, type Prefs } from '../kit/host'
import {
  abnormalNames,
  emptyAshareForm,
  flagFieldNames,
  formOf,
  numberFieldNames,
  requestOf,
  typeNames,
  type AshareForm,
  type ConditionForm,
} from './ashare-draft'

// 建、改 A 股监控规则（#2169）：从上到下是名字与类型 → 盯什么（范围）→ 类型自己的条件 → 冷却、级别、消息 → 通知渠道。
// 结构照 TSP 的规则编辑器（RuleEditor.tsx：类型、范围、条件列表与「且」「或」、冷却、级别、消息、渠道勾选）；判定由本机服务做，页面关了也触发。

/** 没有宿主（单测里只渲染面板）：没有自选列表。 */
const EMPTY = createStore<{ prefs: Pick<Prefs, 'watchlists'> }>({ prefs: { watchlists: [] } })
const NO_HOST = EMPTY as unknown as PanelHost['store']

const OPS = ['>', '>=', '<', '<=', '==', '!='] as const

export function AshareRuleDialog({
  open,
  onOpenChange,
  rule,
  destinations,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 改一条已有的；不给是新建。 */
  rule?: AshareRule
  destinations: readonly Destination[]
  /** 交给服务；回失败原因（中文）或 null。 */
  onSubmit: (body: Record<string, unknown>) => Promise<string | null>
}) {
  const { t } = useLingui()
  const host = useContext(PanelHostContext)
  const watchlists = useSelector(host ? host.store : NO_HOST, (state) => state.prefs.watchlists)
  const [form, setForm] = useState<AshareForm>(() => (rule ? formOf(rule) : emptyAshareForm()))
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const types = typeNames()
  const set = (patch: Partial<AshareForm>) => setForm((current) => ({ ...current, ...patch }))
  const setCondition = (index: number, patch: Partial<ConditionForm>) =>
    set({ conditions: form.conditions.map((condition, k) => (k === index ? { ...condition, ...patch } : condition)) })
  const fieldOptions: (readonly [string, string])[] = [
    ...Object.entries(flagFieldNames()),
    ...Object.entries(numberFieldNames()),
  ]
  const isFlag = (field: string) => field in flagFieldNames()

  const submit = async () => {
    const request = requestOf(form, watchlists)
    if (!request.ok) return setProblem(request.problem)
    setBusy(true)
    const failed = await onSubmit(request.body)
    setBusy(false)
    if (failed) setProblem(failed)
    else onOpenChange(false)
  }

  const conditionsBlock = (
    <fieldset aria-label={t`条件`}>
      <legend>{t`条件`}</legend>
      {form.conditions.map((condition, index) => (
        <div key={index} className="kc-ashare-condition">
          <Select
            label={t`条件 ${index + 1} 的列`}
            value={condition.field}
            options={fieldOptions}
            onValue={(field) =>
              setCondition(
                index,
                isFlag(field)
                  ? { field, op: 'truth', value: '' }
                  : { field, op: condition.op === 'truth' ? '>=' : condition.op },
              )
            }
          />
          {!isFlag(condition.field) && (
            <>
              <Select
                label={t`条件 ${index + 1} 的比较`}
                value={condition.op}
                options={OPS.map((op) => [op, op] as const)}
                onValue={(op) => setCondition(index, { op })}
              />
              <TextInput
                aria-label={t`条件 ${index + 1} 的数`}
                inputMode="decimal"
                value={condition.value}
                onChange={(event) => setCondition(index, { value: event.target.value })}
              />
            </>
          )}
          {form.conditions.length > 1 && (
            <Button size="sm" onClick={() => set({ conditions: form.conditions.filter((_, k) => k !== index) })}>
              {t`去掉`}
            </Button>
          )}
        </div>
      ))}
      <div className="kc-ashare-condition">
        {form.conditions.length < 8 && (
          <Button
            size="sm"
            onClick={() => set({ conditions: [...form.conditions, { field: 'changePercent', op: '>=', value: '' }] })}
          >
            {t`加一条条件`}
          </Button>
        )}
        {form.conditions.length > 1 && (
          <Select
            label={t`条件的组合`}
            value={form.logic}
            options={[
              ['and', t`全部满足`],
              ['or', t`任一满足`],
            ]}
            onValue={(logic) => set({ logic: logic as AshareForm['logic'] })}
          />
        )}
      </div>
    </fieldset>
  )

  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title={rule ? t`改监控规则` : t`建监控规则`}
      description={t`盯全市场、自选列表、板块或指定的票；由本机服务判定，页面关了也触发`}
      width={640}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>{t`取消`}</Button>
          <Button variant="primary" disabled={busy} onClick={() => void submit()}>
            {rule ? t`保存` : t`建立`}
          </Button>
        </>
      }
    >
      <form
        className="kc-alert-form"
        aria-label={t`监控规则设置`}
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <fieldset>
          <legend>{t`规则`}</legend>
          <TextInput
            aria-label={t`规则名`}
            placeholder={t`例：板块内任一只涨停`}
            value={form.name}
            onChange={(event) => set({ name: event.target.value })}
          />
          <Select
            label={t`规则类型`}
            value={form.type}
            options={Object.entries(types)}
            onValue={(type) => {
              const next = emptyAshareForm(type as AshareRuleType)
              set({ type: next.type, scope: next.scope, cooldownMinutes: next.cooldownMinutes })
            }}
          />
        </fieldset>

        {form.type !== 'sector' && (
          <fieldset aria-label={t`范围`}>
            <legend>{t`盯什么`}</legend>
            <Select
              label={t`范围`}
              value={form.scope}
              options={[
                ['symbols', t`指定的票`],
                ['watchlist_group', t`自选列表`],
                ['sector', t`板块`],
                ['all', t`全市场`],
              ]}
              onValue={(scope) => set({ scope: scope as AshareForm['scope'] })}
            />
            {form.scope === 'symbols' && (
              <TextInput
                aria-label={t`指定的票`}
                placeholder={t`代码，逗号隔开，例：600519, 000001.XSHE`}
                value={form.symbols}
                onChange={(event) => set({ symbols: event.target.value })}
              />
            )}
            {form.scope === 'watchlist_group' && (
              <Select
                label={t`自选列表`}
                value={form.list || null}
                placeholder={t`选一张自选`}
                options={watchlists.map((list) => [list.id, list.name] as const)}
                onValue={(list) => set({ list })}
              />
            )}
            {form.scope === 'sector' && (
              <TextInput
                aria-label={t`板块`}
                placeholder={t`新浪的板块名，例：半导体`}
                value={form.board}
                onChange={(event) => set({ board: event.target.value })}
              />
            )}
          </fieldset>
        )}

        {(form.type === 'price' || form.type === 'market') && conditionsBlock}

        {form.type === 'abnormal' && (
          <fieldset aria-label={t`异动类型`}>
            <legend>{t`异动类型`}</legend>
            {ASHARE_ABNORMAL_EVENTS.map((event) => (
              <Checkbox
                key={event}
                checked={form.events.includes(event)}
                onChange={(checked) =>
                  set({ events: checked ? [...form.events, event] : form.events.filter((item) => item !== event) })
                }
              >
                {abnormalNames()[event]}
              </Checkbox>
            ))}
            <p className="kc-alert-hint">{t`只认规则建好之后新出现的异动，已有的不补报；回封是先打开涨停又封回去`}</p>
          </fieldset>
        )}

        {form.type === 'sector' && (
          <fieldset aria-label={t`板块异动`}>
            <legend>{t`板块异动`}</legend>
            <TextInput
              aria-label={t`盯的板块`}
              placeholder={t`新浪的板块名，逗号隔开，例：半导体, 机器人`}
              value={form.targets}
              onChange={(event) => set({ targets: event.target.value })}
            />
            <Select
              label={t`触发方式`}
              value={form.sectorTrigger}
              options={[
                ['changePct', t`涨跌幅到线`],
                ['momentum', t`窗口内快速涨跌`],
              ]}
              onValue={(sectorTrigger) => set({ sectorTrigger: sectorTrigger as AshareForm['sectorTrigger'] })}
            />
            <Select
              label={t`方向`}
              value={form.direction === 'down' ? 'down' : 'up'}
              options={[
                ['up', t`涨`],
                ['down', t`跌`],
              ]}
              onValue={(direction) => set({ direction: direction as AshareForm['direction'] })}
            />
            <TextInput
              aria-label={t`线（%）`}
              inputMode="decimal"
              value={form.thresholdPct}
              onChange={(event) => set({ thresholdPct: event.target.value })}
            />
            {form.sectorTrigger === 'momentum' && (
              <Select
                label={t`窗口（分钟）`}
                value={form.windowMinutes}
                options={ASHARE_SECTOR_WINDOWS.map((minutes) => [String(minutes), String(minutes)] as const)}
                onValue={(windowMinutes) => set({ windowMinutes })}
              />
            )}
          </fieldset>
        )}

        {form.type === 'ladder' && (
          <fieldset aria-label={t`封单预警`}>
            <legend>{t`封单预警`}</legend>
            <Select
              label={t`看哪个池`}
              value={form.direction === 'down' ? 'down' : 'up'}
              options={[
                ['up', t`涨停（炸板预警）`],
                ['down', t`跌停（翘板预警）`],
              ]}
              onValue={(direction) => set({ direction: direction as AshareForm['direction'] })}
            />
            <TextInput
              aria-label={t`封单额不高于（万元）`}
              inputMode="decimal"
              value={form.sealWan}
              onChange={(event) => set({ sealWan: event.target.value })}
            />
          </fieldset>
        )}

        {form.type === 'volume_delta' && (
          <fieldset aria-label={t`轮询放量`}>
            <legend>{t`轮询放量`}</legend>
            <Select
              label={t`口径`}
              value={form.metric}
              options={[
                ['volume', t`手数`],
                ['amount', t`金额`],
              ]}
              onValue={(metric) => set({ metric: metric as AshareForm['metric'] })}
            />
            {form.metric === 'volume' ? (
              <TextInput
                aria-label={t`单轮增量不低于（手）`}
                inputMode="decimal"
                value={form.thresholdVolume}
                onChange={(event) => set({ thresholdVolume: event.target.value })}
              />
            ) : (
              <TextInput
                aria-label={t`单轮增量不低于（万元）`}
                inputMode="decimal"
                value={form.amountWan}
                onChange={(event) => set({ amountWan: event.target.value })}
              />
            )}
            <p className="kc-alert-hint">{t`价格 3 到 300 元、总市值 10 亿以上、当日成交额 2000 万以上、剔除 ST 的才算（TSP 的默认过滤）`}</p>
          </fieldset>
        )}

        {form.type === 'date' && (
          <fieldset aria-label={t`日期提醒`}>
            <legend>{t`日期提醒`}</legend>
            <TextInput
              aria-label={t`提醒日期`}
              placeholder="YYYY-MM-DD"
              value={form.remindDate}
              onChange={(event) => set({ remindDate: event.target.value })}
            />
            <TextInput
              aria-label={t`提前几天`}
              inputMode="numeric"
              value={form.leadDays}
              onChange={(event) => set({ leadDays: event.target.value })}
            />
          </fieldset>
        )}

        <fieldset aria-label={t`冷却与级别`}>
          <legend>{t`冷却、级别与消息`}</legend>
          <TextInput
            aria-label={t`冷却期（分钟）`}
            inputMode="decimal"
            value={form.cooldownMinutes}
            disabled={form.type === 'date'}
            onChange={(event) => set({ cooldownMinutes: event.target.value })}
          />
          <Select
            label={t`级别`}
            value={form.severity}
            options={[
              ['info', t`普通`],
              ['warn', t`警告`],
              ['critical', t`重要`],
            ]}
            onValue={(severity) => set({ severity: severity as AshareForm['severity'] })}
          />
          <TextInput
            aria-label={t`消息`}
            placeholder={t`不写就用默认的一句话`}
            value={form.message}
            onChange={(event) => set({ message: event.target.value })}
          />
        </fieldset>

        <fieldset aria-label={t`通知渠道`}>
          <legend>{t`通知渠道`}</legend>
          {destinations.length === 0 ? (
            <p className="kc-alert-hint">{t`还没有渠道：命中只进通知中心`}</p>
          ) : (
            destinations.map((destination) => (
              <Checkbox
                key={destination.id}
                checked={form.to.includes(destination.id)}
                onChange={(checked) =>
                  set({ to: checked ? [...form.to, destination.id] : form.to.filter((id) => id !== destination.id) })
                }
              >
                {destination.name}
              </Checkbox>
            ))
          )}
          <p className="kc-alert-hint">
            {t`勾了就推到勾的渠道；一个都不勾：重要级别推到全部开着的渠道，普通与警告只进通知中心`}
          </p>
        </fieldset>
        {problem && (
          <p className="kc-alert-problem" role="alert">
            {problem}
          </p>
        )}
      </form>
    </ConsoleDialog>
  )
}
