// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertCondition, AlertDrawing, AlertRepeat, AlertScript } from '@katanaview/alerts'
import { ALERT_CONDITIONS, ALERT_INTERVALS, BAR_REPEATS, conditionKind } from '@katanaview/alerts'
import { useLingui } from '@lingui/react/macro'
import { createStore, useSelector } from '@tanstack/react-store'
import { useContext, useState } from 'react'
import { compileInWorker } from '../../analysis/script/client'
import { parseScript } from '../../analysis/script/definition'
import type { Destination } from '../../connections/monitor'
import { textOf } from '../../i18n/text'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { BAR_REPEAT_NAMES, CONDITIONS } from '../kit/alerts'
import { PanelHostContext, type HostWorkspaces, type PanelHost, type Prefs } from '../kit/host'
import {
  PLACEHOLDERS,
  alertDrawingOf,
  alertScriptOf,
  draftOf,
  emptyForm,
  emptyRule,
  type AlertForm,
  type RuleForm,
  type SeriesChoice,
  type TargetChoice,
} from './alert-draft'

// 建告警（照 TradingView 的建告警窗，#1991「告警对齐 TradingView」；TradingView 帮助中心 2026-11-15 抓取被拦，布局照主会话的实测与 docs/parity 第 8 节）：
// 从上到下：品种或自选 → 条件（左边序列 → 运算 → 值 / 另一条序列 / 画线，可加条件、选与或）→ 周期 → 触发 → 到期 → 告警名与消息（列占位符）→ 通知渠道勾选。
// 判定在本机服务（页面关了也触发）；指标在页面里编译好、把模块交给服务。列表与日志沿用 M1（AlertRouting.tsx）。

/** 没有宿主（单测里只渲染面板）：没有脚本、自选与画线。 */
const EMPTY = createStore<{ prefs: Pick<Prefs, 'scripts' | 'watchlists'>; workspace: HostWorkspaces }>({
  prefs: { scripts: [], watchlists: [] },
  workspace: { workspaces: [] },
})
const NO_HOST = EMPTY as unknown as PanelHost['store']

type DrawingOption = { id: string; label: string; drawing: AlertDrawing }

/** 工作区里各张图上能挂告警的画线（这个品种的）。 */
function useDrawings(symbol: string): DrawingOption[] {
  const { t } = useLingui()
  const names: Record<AlertDrawing['kind'], string> = {
    hline: t`水平线`,
    trend: t`趋势线`,
    channel: t`平行通道`,
    rect: t`矩形`,
  }
  const host = useContext(PanelHostContext)
  const workspaces = useSelector(host ? host.store : NO_HOST, (state) => state.workspace.workspaces)
  const out: DrawingOption[] = []
  const seen = new Set<string>()
  for (const workspace of workspaces)
    for (const pane of workspace.layout.panes)
      for (const widget of pane.widgets)
        for (const drawing of widget.drawings?.[symbol] ?? []) {
          const geometry = alertDrawingOf(drawing)
          const id = `${symbol}/${drawing.id}`
          if (!geometry || seen.has(id)) continue
          seen.add(id)
          out.push({ id, label: `${names[geometry.kind]} #${out.length + 1}`, drawing: geometry })
        }
  return out
}

export function CreateAlertDialog({
  open,
  onOpenChange,
  destinations,
  onCreate,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  destinations: readonly Destination[]
  /** 发给服务；回失败原因或 null。 */
  onCreate: (draft: Record<string, unknown>) => Promise<string | null>
}) {
  const { t } = useLingui()
  const host = useContext(PanelHostContext)
  const scripts = useSelector(host ? host.store : NO_HOST, (state) => state.prefs.scripts)
  const watchlists = useSelector(host ? host.store : NO_HOST, (state) => state.prefs.watchlists)
  const [form, setForm] = useState<AlertForm>(() => emptyForm())
  /** 编好的脚本：按脚本 id 记，连同编译时的源码（对话框开着时脚本被改了，交上去前要重编）。 */
  const [compiled, setCompiled] = useState<ReadonlyMap<string, { source: string; script: AlertScript }>>(new Map())
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const drawings = useDrawings(form.symbol.trim())

  /** 选了一个脚本：编译（Worker 里），记下模块。编不过写原因。 */
  const ensureScript = (id: string) => {
    const saved = scripts.find((item) => item.id === id)
    if (!saved || compiled.get(id)?.source === saved.script) return
    const check = parseScript(saved.script)
    if (!check.ok) {
      setProblem(check.problems[0] ?? t`脚本不合规`)
      return
    }
    void compileInWorker(check.definition.source).then((result) => {
      if (!result.ok) setProblem(t`脚本编译不过：${result.error}`)
      else
        setCompiled((map) =>
          new Map(map).set(id, {
            source: saved.script,
            script: alertScriptOf(saved.name, check.definition, result.wasm),
          }),
        )
    })
  }

  const outputsOf = (id: string): readonly string[] => {
    const saved = scripts.find((item) => item.id === id)
    const check = saved ? parseScript(saved.script) : null
    return check?.ok ? check.definition.outputs.map((output, slot) => output.title || `plot_${slot}`) : []
  }

  const seriesOptions = (): (readonly [string, string])[] => [
    ['price', t`价格`],
    ...scripts.flatMap((saved) =>
      outputsOf(saved.id).map((title, slot) => [`plot:${saved.id}:${slot}`, `${saved.name} · ${title}`] as const),
    ),
  ]
  const seriesValue = (choice: SeriesChoice) =>
    choice.kind === 'price' ? 'price' : `plot:${choice.script}:${choice.output}`
  const parseSeries = (value: string): SeriesChoice => {
    if (value === 'price') return { kind: 'price' }
    const [, script, output] = value.split(':')
    ensureScript(script!)
    return { kind: 'plot', script: script!, output: Number(output) }
  }

  const setRule = (index: number, patch: Partial<RuleForm>) =>
    setForm((current) => ({
      ...current,
      rules: current.rules.map((rule, k) => (k === index ? { ...rule, ...patch } : rule)),
    }))

  const submit = async () => {
    // 只用跟现在的源码一致的那份；改过的重编（这次先说明，编好再点建立）。
    const fresh = new Map<string, AlertScript>()
    for (const [id, item] of compiled) {
      if (scripts.find((saved) => saved.id === id)?.script === item.source) fresh.set(id, item.script)
      else ensureScript(id)
    }
    const resolved = {
      scripts: fresh,
      drawings: new Map(drawings.map((item) => [item.id, item.drawing])),
      watchlists,
    }
    const draft = draftOf(form, resolved, Date.now())
    if (typeof draft === 'string') {
      setProblem(draft)
      return
    }
    setBusy(true)
    const failed = await onCreate({ type: 'create', ...draft })
    setBusy(false)
    if (failed) setProblem(failed)
    else {
      setProblem(null)
      setForm(emptyForm())
      onOpenChange(false)
    }
  }

  const repeatNames = new Map(BAR_REPEAT_NAMES.map(([id, name]) => [id, textOf(name)]))
  const conditionNames = new Map(CONDITIONS.map(([id, name]) => [id, textOf(name)]))

  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t`建告警`}
      description={t`条件、周期、触发、到期、名字与消息、通知渠道；由本机服务判定，页面关了也触发`}
      width={620}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>{t`取消`}</Button>
          <Button variant="primary" disabled={busy} onClick={() => void submit()}>
            {t`建立`}
          </Button>
        </>
      }
    >
      <form
        className="kc-alert-form"
        aria-label={t`告警设置`}
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <fieldset>
          <legend>{t`品种`}</legend>
          <Select
            label={t`告警对象`}
            value={form.scope}
            options={[
              ['symbol', t`一个品种`],
              ['watchlist', t`整张自选`],
            ]}
            onValue={(scope) => setForm({ ...form, scope: scope as AlertForm['scope'] })}
          />
          {form.scope === 'symbol' ? (
            <TextInput
              aria-label={t`告警品种`}
              placeholder="BTCUSDT-PERP.OKX"
              value={form.symbol}
              onChange={(event) => setForm({ ...form, symbol: event.target.value })}
            />
          ) : (
            <Select
              label={t`自选列表`}
              value={form.watchlist || null}
              placeholder={t`选一张自选`}
              options={watchlists.map((list) => [list.id, list.name] as const)}
              onValue={(watchlist) => setForm({ ...form, watchlist })}
            />
          )}
        </fieldset>

        {form.rules.map((rule, index) => (
          <fieldset key={index} aria-label={index === 0 ? t`条件` : t`条件 ${index + 1}`}>
            <legend>{index === 0 ? t`条件` : t`条件 ${index + 1}`}</legend>
            <Select
              label={t`条件左边`}
              value={seriesValue(rule.subject)}
              options={seriesOptions()}
              onValue={(value) => setRule(index, { subject: parseSeries(value) })}
            />
            <Select
              label={t`运算`}
              value={rule.condition}
              options={ALERT_CONDITIONS.map((id) => [id, conditionNames.get(id) ?? id] as const)}
              onValue={(value) => setRule(index, { condition: value as AlertCondition })}
            />
            <Select
              label={t`比的对象`}
              value={rule.target.kind}
              options={[
                ['value', t`数值`],
                ...(conditionKind(rule.condition) === 'level' ? [['series', t`另一条序列`] as const] : []),
                ...(conditionKind(rule.condition) !== 'move' ? [['drawing', t`画线`] as const] : []),
              ]}
              onValue={(kind) =>
                setRule(index, {
                  target: (kind === 'value'
                    ? { kind, value: '', upper: '' }
                    : kind === 'series'
                      ? { kind, series: { kind: 'price' } }
                      : { kind: 'drawing', drawing: '' }) as TargetChoice,
                })
              }
            />
            {rule.target.kind === 'value' && (
              <>
                <TextInput
                  aria-label={
                    conditionKind(rule.condition) === 'channel'
                      ? t`下沿`
                      : conditionKind(rule.condition) === 'move'
                        ? t`幅度`
                        : t`值`
                  }
                  inputMode="decimal"
                  placeholder={conditionKind(rule.condition) === 'channel' ? t`下沿` : t`值`}
                  value={rule.target.value}
                  onChange={(event) =>
                    setRule(index, {
                      target: { ...(rule.target as TargetChoice & { kind: 'value' }), value: event.target.value },
                    })
                  }
                />
                {conditionKind(rule.condition) === 'channel' && (
                  <TextInput
                    aria-label={t`上沿`}
                    inputMode="decimal"
                    placeholder={t`上沿`}
                    value={rule.target.upper}
                    onChange={(event) =>
                      setRule(index, {
                        target: { ...(rule.target as TargetChoice & { kind: 'value' }), upper: event.target.value },
                      })
                    }
                  />
                )}
              </>
            )}
            {rule.target.kind === 'series' && (
              <Select
                label={t`另一条序列`}
                value={seriesValue(rule.target.series)}
                options={seriesOptions()}
                onValue={(value) => setRule(index, { target: { kind: 'series', series: parseSeries(value) } })}
              />
            )}
            {rule.target.kind === 'drawing' && (
              <Select
                label={t`画线`}
                value={rule.target.drawing || null}
                placeholder={drawings.length ? t`选一条画线` : t`这个品种的图上没有能挂告警的画线`}
                disabled={drawings.length === 0}
                options={drawings.map((item) => [item.id, item.label] as const)}
                onValue={(drawing) => setRule(index, { target: { kind: 'drawing', drawing } })}
              />
            )}
            {conditionKind(rule.condition) === 'move' && (
              <TextInput
                aria-label={t`在几根内`}
                inputMode="numeric"
                placeholder={t`根数`}
                value={rule.bars}
                onChange={(event) => setRule(index, { bars: event.target.value })}
              />
            )}
            {index > 0 && (
              <Button
                size="sm"
                onClick={() => setForm({ ...form, rules: form.rules.filter((_, k) => k !== index) })}
              >{t`去掉这个条件`}</Button>
            )}
          </fieldset>
        ))}
        <div className="kc-alert-row">
          <Button size="sm" onClick={() => setForm({ ...form, rules: [...form.rules, emptyRule()] })}>
            {t`加一个条件`}
          </Button>
          {form.rules.length > 1 && (
            <Select
              label={t`条件怎么合`}
              value={form.join}
              options={[
                ['and', t`全部满足`],
                ['or', t`任一满足`],
              ]}
              onValue={(join) => setForm({ ...form, join: join as AlertForm['join'] })}
            />
          )}
        </div>

        <fieldset>
          <legend>{t`周期与触发`}</legend>
          <Select
            label={t`告警周期`}
            value={form.interval}
            options={ALERT_INTERVALS.map((id) => [id, id] as const)}
            onValue={(interval) => setForm({ ...form, interval })}
          />
          <Select
            label={t`触发`}
            value={form.repeat}
            options={BAR_REPEATS.map((id) => [id, repeatNames.get(id) ?? id] as const)}
            onValue={(repeat) => setForm({ ...form, repeat: repeat as AlertRepeat })}
          />
          <Select
            label={t`到期`}
            value={form.expiry}
            options={[
              ['never', t`不过期`],
              ['at', t`到指定时刻`],
            ]}
            onValue={(expiry) => setForm({ ...form, expiry: expiry as AlertForm['expiry'] })}
          />
          {form.expiry === 'at' && (
            <TextInput
              aria-label={t`到期时刻`}
              type="datetime-local"
              value={form.expiresAt}
              onChange={(event) => setForm({ ...form, expiresAt: event.target.value })}
            />
          )}
        </fieldset>

        <fieldset>
          <legend>{t`名字与消息`}</legend>
          <TextInput
            aria-label={t`告警名`}
            placeholder={t`不写就用条件当名字`}
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
          />
          <textarea
            className="k-in kc-alert-message"
            aria-label={t`消息`}
            placeholder={t`推送的正文，可用占位符`}
            rows={3}
            value={form.message}
            onChange={(event) => setForm({ ...form, message: event.target.value })}
          />
          <p className="kc-alert-hint">
            {t`占位符：`}
            {PLACEHOLDERS.join(' ')} {`{{plot("${t`输出名`}")}}`}
          </p>
        </fieldset>

        <fieldset aria-label={t`通知渠道`}>
          <legend>{t`通知渠道`}</legend>
          {destinations.length === 0 ? (
            <p className="kc-alert-hint">{t`还没有渠道：触发只进通知中心`}</p>
          ) : (
            destinations.map((destination) => (
              <Checkbox
                key={destination.id}
                checked={form.to.includes(destination.id)}
                onChange={(checked) =>
                  setForm({
                    ...form,
                    to: checked ? [...form.to, destination.id] : form.to.filter((id) => id !== destination.id),
                  })
                }
              >
                {destination.name}
              </Checkbox>
            ))
          )}
          <p className="kc-alert-hint">{t`一个都不勾就推给全部开着的渠道`}</p>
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
