// SPDX-License-Identifier: AGPL-3.0-only
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import {
  CN_COOLDOWNS,
  CN_RULE_DEFAULTS,
  CN_SECTOR_WINDOWS,
  CN_STOCK_EVENTS,
  CN_WATCH_LIMITS,
  CN_WATCH_TIERS,
  draftOf,
  targetKey,
  type CnRuleKind,
  type CnRuleProblem,
  type CnScope,
  type CnSealMetric,
  type CnSectorTarget,
  type CnStockEvent,
  type CnWatchRuleDraft,
  type CnWatchTier,
} from '@katanaview/market/cn-watch-rules'
import { ChevronLeft } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { PushChannel } from '../../connections/sources/tasks'
import { ChannelChecks } from './ChannelChecks'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { MultiSelect } from '../../ui/MultiSelect'
import { NumberInput } from '../../ui/NumberInput'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { Toggle } from '../../ui/Toggle'
import {
  checkDraft,
  cooldownName,
  EVENT_NAMES,
  KIND_NAMES,
  parseSymbols,
  problemField,
  refreshWatchlistScope,
  SCOPE_NAMES,
  SEAL_UNITS,
  TIER_NAMES,
  watchlistSymbols,
} from './cn-watch-model'
import type { BoardOptions } from './use-board-options'

// A 股异动规则的编辑器（#3038）：面板里的一块表单（不放进对话框：对话框里的下拉点不中，见 CnWatchRulesBody 的说明），
// 分四组，每组一个标题：「规则」名字、种类、启用；「条件」随种类变；「范围」（个股与封单有）；「通知」层级、渠道、冷却。
// 字段与交互照 TSP 的规则编辑器（frontend/src/components/monitor/RuleEditor.tsx，e86be45：监控类型、作用范围、监控对象、触发方式、统计窗口、
// 方向、阈值、冷却、严重级别、外部推送），样子用我们的设置页：左边名字、右边控件，阈值是右对齐的数字框带单位。
// 校验跟服务同一份（parseRuleDraft）：保存前先在页面里校验，错的那一格标红、写一句原因；服务回的错也照字段标。

export type WatchlistOption = { id: string; name: string; items: readonly { type: string; ref?: string }[] }

export function CnWatchRuleEditor({
  initial,
  builtin,
  isNew,
  channels,
  boards,
  watchlists,
  onSave,
  onCancel,
  onDelete,
}: {
  initial: CnWatchRuleDraft
  /** 内置的规则：种类不能换，不能删。 */
  builtin: boolean
  isNew: boolean
  /** 可选的通知渠道；null 是这里没有通知渠道（测试车道、没连服务）。 */
  channels: readonly PushChannel[] | null
  boards: BoardOptions
  watchlists: readonly WatchlistOption[]
  onSave: (draft: CnWatchRuleDraft) => Promise<CnRuleProblem | string | null>
  onCancel: () => void
  /** 删掉这条；没删成回一句原因（编辑器就地写出来）。 */
  onDelete?: () => Promise<string | null>
}) {
  const { t, i18n } = useLingui()
  const [draft, setDraft] = useState<CnWatchRuleDraft>(initial)
  const [problem, setProblem] = useState<{ field: string; text: string } | null>(null)
  const [saving, setSaving] = useState(false)
  // 指定标的那一格的原文：打字时不即时整理（不然逗号打不出来），保存时才认。
  const [symbolText, setSymbolText] = useState(() =>
    'scope' in initial && initial.scope.type === 'symbols' ? initial.scope.symbols.join(', ') : '',
  )
  const patch = (next: Partial<CnWatchRuleDraft>) => {
    setDraft((current) => ({ ...current, ...next }) as CnWatchRuleDraft)
    setProblem(null)
  }

  const reasonText = (found: CnRuleProblem): string => {
    const field = problemField(found)
    if (found.reason === 'too_many')
      return field === 'targets' || field === 'scope'
        ? t`最多 ${CN_WATCH_LIMITS.targets} 个板块`
        : t`规则已满 ${CN_WATCH_LIMITS.rules} 条，先停用或删掉几条`
    if (found.reason === 'required')
      return field === 'targets' || field === 'scope' ? t`至少选一个` : field === 'events' ? t`至少选一类异动` : t`要填`
    if (field === 'cooldownMinutes') return t`封单预警要设冷却，否则每 30 秒报一次`
    if (found.reason === 'range') return t`超出能填的范围`
    return t`填得不对`
  }

  const save = async () => {
    let next = draft
    // 自选范围按分组 id 重读一次当前成员：编辑器开着时自选改了也存现在的；分组删了就提示换一个，不存旧成员。
    if ('scope' in next) {
      const scope = refreshWatchlistScope(next.scope, watchlists)
      if (scope === 'gone') return setProblem({ field: 'scope', text: t`这个自选分组已经删了，换一个` })
      next = { ...next, scope } as CnWatchRuleDraft
    }
    if ('scope' in next && next.scope.type === 'symbols') {
      const parsed = parseSymbols(symbolText)
      if (parsed.unknown.length > 0)
        return setProblem({ field: 'scope', text: t`认不出：${parsed.unknown.slice(0, 3).join('、')}` })
      next = { ...next, scope: { type: 'symbols', symbols: parsed.symbols } } as CnWatchRuleDraft
    }
    const checked = checkDraft(next)
    if (!checked.ok) return setProblem({ field: problemField(checked.problem), text: reasonText(checked.problem) })
    setSaving(true)
    const failed = await onSave(checked.draft)
    setSaving(false)
    if (failed === null) return
    if (typeof failed === 'string') setProblem({ field: 'form', text: failed })
    else setProblem({ field: problemField(failed), text: reasonText(failed) })
  }

  const invalid = (field: string) => problem?.field === field
  const error = (field: string) => (invalid(field) ? <FieldError>{problem!.text}</FieldError> : null)

  const kind = draft.kind
  const switchKind = (next: CnRuleKind) => {
    if (next === kind) return
    setDraft({ ...draftOf(next), name: draft.name, enabled: draft.enabled })
    setProblem(null)
  }

  return (
    <form
      className="kc-cnw-editor"
      aria-label={isNew ? t`新建 A 股异动规则` : t`编辑 A 股异动规则`}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <header className="kc-cnw-editor-head">
        <Button size="sm" variant="ghost" onClick={onCancel} aria-label={t`回到规则列表`}>
          <ChevronLeft size={14} aria-hidden="true" />
          {t`规则`}
        </Button>
        <h4 className="kc-cnw-editor-title">{isNew ? t`新建${i18n._(KIND_NAMES[kind])}规则` : initial.name}</h4>
      </header>
      <FieldSet className="kc-cnw-group">
        <FieldLegend className="kc-cnw-legend">{t`规则`}</FieldLegend>
        <div className="kc-cnw-card">
          <Row label={t({ message: '名称', context: '规则名' })} invalid={invalid('name')} error={error('name')}>
            <TextInput
              size="sm"
              aria-label={t({ message: '名称', context: '规则名' })}
              placeholder={t`不填就用规则的概括`}
              maxLength={CN_WATCH_LIMITS.nameMax}
              value={draft.name}
              onChange={(event) => patch({ name: event.target.value })}
            />
          </Row>
          <Row label={t`种类`} hint={builtin ? t`内置的规则不能换种类` : undefined}>
            <Segmented
              label={t`规则种类`}
              value={kind}
              options={(['stock', 'sector', 'seal'] as const).map((id) => [id, i18n._(KIND_NAMES[id])])}
              disabled={
                builtin || !isNew
                  ? Object.fromEntries(
                      (['stock', 'sector', 'seal'] as const)
                        .filter((id) => id !== kind)
                        .map((id) => [id, t`改种类请新建一条`]),
                    )
                  : undefined
              }
              onValue={(next) => switchKind(next as CnRuleKind)}
            />
          </Row>
          <Row label={t`启用`}>
            <Toggle label={t`启用这条规则`} checked={draft.enabled} onChange={(enabled) => patch({ enabled })} />
          </Row>
        </div>
      </FieldSet>

      <FieldSet className="kc-cnw-group">
        <FieldLegend className="kc-cnw-legend">{t({ message: '条件', context: '规则的触发条件' })}</FieldLegend>
        <div className="kc-cnw-card">
          {draft.kind === 'stock' && (
            <>
              <Row label={t`异动`} invalid={invalid('events')} error={error('events')}>
                <div className="kc-cnw-checks" role="group" aria-label={t`异动类型`}>
                  {CN_STOCK_EVENTS.map((event) => (
                    <Checkbox
                      key={event}
                      checked={draft.events.includes(event)}
                      onChange={(checked) =>
                        patch({
                          events: checked
                            ? CN_STOCK_EVENTS.filter((item) => item === event || draft.events.includes(item))
                            : draft.events.filter((item: CnStockEvent) => item !== event),
                        })
                      }
                    >
                      {i18n._(EVENT_NAMES[event])}
                    </Checkbox>
                  ))}
                </div>
              </Row>
              {draft.events.includes('rocket') && (
                <Row
                  label={t`快速拉升`}
                  hint={t`上游「火箭发射」，且当日涨幅不低于`}
                  invalid={invalid('rocketPercent')}
                  error={error('rocketPercent')}
                >
                  <NumberInput
                    size="sm"
                    width={112}
                    label={t`快速拉升的当日涨幅下限`}
                    value={draft.rocketPercent}
                    min={0.1}
                    max={CN_WATCH_LIMITS.movePercentMax}
                    step={0.5}
                    unit="%"
                    invalid={invalid('rocketPercent')}
                    onValue={(rocketPercent) => patch({ rocketPercent })}
                  />
                </Row>
              )}
              {draft.events.includes('dive') && (
                <Row
                  label={t`快速下跌`}
                  hint={t`上游「高台跳水」「加速下跌」，且当日跌幅不低于`}
                  invalid={invalid('divePercent')}
                  error={error('divePercent')}
                >
                  <NumberInput
                    size="sm"
                    width={112}
                    label={t`快速下跌的当日跌幅下限`}
                    value={draft.divePercent}
                    min={0.1}
                    max={CN_WATCH_LIMITS.movePercentMax}
                    step={0.5}
                    unit="%"
                    invalid={invalid('divePercent')}
                    onValue={(divePercent) => patch({ divePercent })}
                  />
                </Row>
              )}
            </>
          )}
          {draft.kind === 'sector' && (
            <SectorFields draft={draft} boards={boards} patch={patch} invalid={invalid} error={error} />
          )}
          {draft.kind === 'seal' && (
            <>
              <Row label={t`预警`}>
                <Segmented
                  label={t`预警方向`}
                  value={draft.side}
                  options={[
                    ['up', t`涨停炸板`],
                    ['down', t`跌停翘板`],
                  ]}
                  onValue={(side) => patch({ side: side as 'up' | 'down' })}
                />
              </Row>
              <Row label={t`看`}>
                <Segmented
                  label={t`封单口径`}
                  value={draft.metric}
                  options={[
                    ['amount', t`封单额`],
                    ['qty', t`封单量`],
                    ['ratio', t`相对首封`],
                  ]}
                  onValue={(next) => {
                    const metric = next as CnSealMetric
                    patch({ metric, threshold: CN_RULE_DEFAULTS.sealThreshold[metric] })
                  }}
                />
              </Row>
              <Row
                label={t`不高于`}
                hint={
                  draft.metric === 'ratio'
                    ? t`现在的封单额是首封时的百分之几（「封得牢吗」跟当天最高封单额比，两处数不一样）`
                    : t`封单降到这条线以下就提醒`
                }
                invalid={invalid('threshold')}
                error={error('threshold')}
              >
                <NumberInput
                  size="sm"
                  width={136}
                  label={t`封单阈值`}
                  value={draft.threshold}
                  min={draft.metric === 'ratio' ? 1 : 1}
                  max={
                    draft.metric === 'ratio'
                      ? 100
                      : draft.metric === 'qty'
                        ? CN_WATCH_LIMITS.sealQtyMax
                        : CN_WATCH_LIMITS.sealAmountMax
                  }
                  step={draft.metric === 'ratio' ? 5 : draft.metric === 'qty' ? 1000 : 100}
                  unit={i18n._(SEAL_UNITS[draft.metric])}
                  invalid={invalid('threshold')}
                  onValue={(threshold) => patch({ threshold })}
                />
              </Row>
            </>
          )}
        </div>
      </FieldSet>

      {(draft.kind === 'stock' || draft.kind === 'seal') && (
        <FieldSet className="kc-cnw-group">
          <FieldLegend className="kc-cnw-legend">{t`范围`}</FieldLegend>
          <div className="kc-cnw-card">
            <ScopeFields
              scope={draft.scope}
              boards={boards}
              watchlists={watchlists}
              symbolText={symbolText}
              onSymbolText={(text) => {
                setSymbolText(text)
                setProblem(null)
              }}
              onScope={(scope) => patch({ scope })}
              invalid={invalid('scope')}
              error={error('scope')}
            />
            <Row label={t`剔除`}>
              <div className="kc-cnw-checks" role="group" aria-label={t`剔除`}>
                <Checkbox checked={draft.excludeSt} onChange={(excludeSt) => patch({ excludeSt })}>
                  {t`ST`}
                </Checkbox>
                <Checkbox checked={draft.excludeBj} onChange={(excludeBj) => patch({ excludeBj })}>
                  {t`北交所`}
                </Checkbox>
              </div>
            </Row>
          </div>
        </FieldSet>
      )}

      <FieldSet className="kc-cnw-group">
        <FieldLegend className="kc-cnw-legend">{t`通知`}</FieldLegend>
        <div className="kc-cnw-card">
          <Row
            label={t`层级`}
            hint={draft.tier === 'action' ? t`推到下面选的渠道，也进收件箱` : t`只进收件箱与看板的「监控通知」，不推送`}
          >
            <Segmented
              label={t`层级`}
              value={draft.tier}
              options={CN_WATCH_TIERS.map((tier) => [tier, i18n._(TIER_NAMES[tier])])}
              onValue={(tier) => patch({ tier: tier as CnWatchTier })}
            />
          </Row>
          {draft.tier === 'action' && (
            <Row
              label={t`推到`}
              hint={channels && draft.channels.length === 0 ? t`一个都不勾就推到所有开着的渠道` : undefined}
            >
              {channels === null ? (
                <p className="kc-cnw-note" role="status">
                  {t`这里没有通知渠道：只进收件箱`}
                </p>
              ) : (
                <ChannelChecks
                  label={t`推到哪些渠道`}
                  channels={channels}
                  selected={draft.channels}
                  onChange={(next) => patch({ channels: next })}
                />
              )}
            </Row>
          )}
          <Row
            label={t`冷却`}
            hint={t`同一规则、同一对象、同一类异动在冷却里不再提醒；换交易日清零`}
            invalid={invalid('cooldownMinutes')}
            error={error('cooldownMinutes')}
          >
            <Select
              label={t`冷却`}
              width={136}
              value={String(draft.cooldownMinutes)}
              options={CN_COOLDOWNS.map((minutes) => [String(minutes), cooldownName(minutes, (d) => i18n._(d))])}
              disabledOptions={draft.kind === 'seal' ? new Set(['0']) : undefined}
              onValue={(value) => patch({ cooldownMinutes: Number(value) })}
            />
          </Row>
        </div>
      </FieldSet>

      {problem?.field === 'form' && (
        <p className="kc-cnw-form-error" role="alert">
          {problem.text}
        </p>
      )}
      <footer className="kc-cnw-editor-foot">
        {onDelete && !builtin && (
          <Button
            size="sm"
            variant="danger"
            onClick={() =>
              void onDelete().then((failed) => {
                if (failed) setProblem({ field: 'form', text: failed })
              })
            }
          >
            {t`删除规则`}
          </Button>
        )}
        <span className="kc-cnw-spacer" />
        <Button size="sm" onClick={onCancel}>
          {t`取消`}
        </Button>
        <Button size="sm" variant="primary" type="submit" disabled={saving}>
          {saving ? t`正在保存…` : t`保存`}
        </Button>
      </footer>
    </form>
  )
}

/** 一行：左边名字，右边控件，控件下面一句说明；错了名字标红、说明换成原因。 */
function Row({
  label,
  hint,
  invalid = false,
  error,
  children,
}: {
  label: string
  hint?: string
  invalid?: boolean
  error?: ReactNode
  children: ReactNode
}) {
  return (
    <Field orientation="horizontal" invalid={invalid} className="kc-cnw-row">
      <FieldLabel className="kc-cnw-label">{label}</FieldLabel>
      <div className="kc-cnw-control">
        {children}
        {error ?? (hint && <FieldDescription className="kc-cnw-hint">{hint}</FieldDescription>)}
      </div>
    </Field>
  )
}

type SectorDraft = Extract<CnWatchRuleDraft, { kind: 'sector' }>
type TargetKind = 'all' | 'concept' | 'industry' | 'index'

function SectorFields({
  draft,
  boards,
  patch,
  invalid,
  error,
}: {
  draft: SectorDraft
  boards: BoardOptions
  patch: (next: Partial<CnWatchRuleDraft>) => void
  invalid: (field: string) => boolean
  error: (field: string) => ReactNode
}) {
  const { t } = useLingui()
  const pickedKind: TargetKind = draft.targets === 'all' ? 'all' : (draft.targets[0]?.kind ?? 'industry')
  const [targetKind, setTargetKind] = useState<TargetKind>(pickedKind)
  const options = boards.targets.filter((target) => target.kind === targetKind)
  const picked = draft.targets === 'all' ? [] : draft.targets
  const kindNames: Record<TargetKind, string> = {
    all: t`全部概念与行业`,
    concept: t`概念`,
    industry: t`行业`,
    index: t`指数`,
  }
  return (
    <>
      <Row
        label={t`对象`}
        hint={
          targetKind === 'all'
            ? t`按上游的板块指数涨跌幅；涨跌家数不到 5 只的不判`
            : targetKind === 'index'
              ? t`按指数的涨跌幅`
              : t`按成分等权平均；有效成分不到 5 只或行情覆盖不到 80% 不判`
        }
        invalid={invalid('targets')}
        error={error('targets')}
      >
        <div className="kc-cnw-inline">
          <Select
            label={t`板块类别`}
            width={148}
            value={targetKind}
            options={(['all', 'concept', 'industry', 'index'] as const).map((id) => [id, kindNames[id]])}
            onValue={(next) => {
              const value = next as TargetKind
              setTargetKind(value)
              patch({ targets: value === 'all' ? 'all' : picked.filter((target) => target.kind === value) })
            }}
          />
          {targetKind !== 'all' && (
            <MultiSelect
              label={t`选板块`}
              width={240}
              empty={
                boards.status === 'missing' ? t`取不到板块列表` : boards.status === 'loading' ? t`正在读…` : t`选板块`
              }
              values={picked.map(targetKey)}
              options={options.map((target) => [targetKey(target), target.name])}
              onValues={(keys) =>
                patch({
                  targets: keys.flatMap((key) => {
                    const found: CnSectorTarget | undefined = options.find((target) => targetKey(target) === key)
                    return found ? [found] : []
                  }),
                })
              }
            />
          )}
        </div>
      </Row>
      <Row label={t`触发`}>
        <div className="kc-cnw-inline">
          <Segmented
            label={t`触发方式`}
            value={draft.trigger}
            options={[
              ['change', t`当日涨跌幅`],
              ['momentum', t`分钟动量`],
            ]}
            onValue={(trigger) => patch({ trigger: trigger as 'change' | 'momentum' })}
          />
          {draft.trigger === 'momentum' && (
            <Select
              label={t`动量窗口`}
              width={104}
              value={String(draft.window)}
              options={CN_SECTOR_WINDOWS.map((minutes) => [String(minutes), t`${minutes} 分钟`])}
              onValue={(value) => patch({ window: Number(value) as SectorDraft['window'] })}
            />
          )}
        </div>
      </Row>
      <Row
        label={t`方向`}
        hint={
          draft.direction === 'up' ? t`涨到线以上那一刻提醒（从线下穿上来）` : t`跌到线以下那一刻提醒（从线上穿下来）`
        }
      >
        <Segmented
          label={t`方向`}
          value={draft.direction}
          options={[
            ['up', t`上涨`],
            ['down', t`下跌`],
          ]}
          onValue={(direction) => patch({ direction: direction as 'up' | 'down' })}
        />
      </Row>
      <Row
        label={draft.direction === 'up' ? t`涨幅达到` : t`跌幅达到`}
        invalid={invalid('percent')}
        error={error('percent')}
      >
        <NumberInput
          size="sm"
          width={112}
          label={t`板块阈值`}
          value={draft.percent}
          min={0.1}
          max={CN_WATCH_LIMITS.sectorPercentMax}
          step={0.5}
          unit="%"
          invalid={invalid('percent')}
          onValue={(percent) => patch({ percent })}
        />
      </Row>
    </>
  )
}

function ScopeFields({
  scope,
  boards,
  watchlists,
  symbolText,
  onSymbolText,
  onScope,
  invalid,
  error,
}: {
  scope: CnScope
  boards: BoardOptions
  watchlists: readonly WatchlistOption[]
  symbolText: string
  onSymbolText: (text: string) => void
  onScope: (scope: CnScope) => void
  invalid: boolean
  error: ReactNode
}) {
  const { t, i18n } = useLingui()
  const boardOptions = boards.targets.filter((target) => target.kind !== 'index')
  const pickList = (id: string) => {
    const list = watchlists.find((item) => item.id === id)
    if (list) onScope({ type: 'watchlist', id: list.id, name: list.name, symbols: watchlistSymbols(list.items) })
  }
  return (
    <Row
      label={t`盯谁`}
      hint={
        scope.type === 'watchlist'
          ? t`存一份分组里的 A 股（${scope.symbols.length} 只）；分组改了回这里再存一次`
          : scope.type === 'sector'
            ? t`板块成分取不到时不判，不会放宽成全市场`
            : undefined
      }
      invalid={invalid}
      error={error}
    >
      <div className="kc-cnw-inline">
        <Select
          label={t`范围`}
          width={120}
          value={scope.type}
          options={(['all', 'watchlist', 'sector', 'symbols'] as const).map((id) => [id, i18n._(SCOPE_NAMES[id])])}
          onValue={(next) => {
            if (next === 'all') onScope({ type: 'all' })
            else if (next === 'watchlist') {
              const first = watchlists[0]
              if (first) pickList(first.id)
              else onScope({ type: 'watchlist', id: '', name: '', symbols: [] })
            } else if (next === 'sector') onScope({ type: 'sector', boards: [] })
            else onScope({ type: 'symbols', symbols: [] })
          }}
        />
        {scope.type === 'watchlist' && (
          <Select
            label={t`自选分组`}
            width={200}
            placeholder={watchlists.length === 0 ? t`还没有自选分组` : t`选一个分组`}
            value={scope.id || null}
            options={watchlists.map((list) => [list.id, list.name])}
            onValue={pickList}
          />
        )}
        {scope.type === 'sector' && (
          <MultiSelect
            label={t`范围里的板块`}
            width={240}
            empty={boards.status === 'missing' ? t`取不到板块列表` : t`选板块`}
            values={scope.boards.map(targetKey)}
            options={boardOptions.map((target) => [targetKey(target), target.name])}
            onValues={(keys) =>
              onScope({
                type: 'sector',
                boards: keys.flatMap((key) => {
                  const found = boardOptions.find((target) => targetKey(target) === key)
                  return found && found.kind !== 'index'
                    ? [{ kind: found.kind, code: found.code, name: found.name }]
                    : []
                }),
              })
            }
          />
        )}
        {scope.type === 'symbols' && (
          <TextInput
            size="sm"
            className="kc-cnw-symbols"
            aria-label={t`指定标的`}
            placeholder={t`600519, 300750 …`}
            value={symbolText}
            onChange={(event) => onSymbolText(event.target.value)}
          />
        )}
      </div>
    </Row>
  )
}
