// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  MenuItemLabel,
  Tag,
} from '@katana-ui/react'
import { ChevronDown } from 'lucide-react'
import type { MessageDescriptor } from '@lingui/core'
import { useLingui } from '@lingui/react/macro'
import {
  draftOf,
  type CnRuleCheck,
  type CnRuleKind,
  type CnWatchRule,
  type CnWatchRuleDraft,
} from '@katanaview/market/cn-watch-rules'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useLayoutEffect, useState } from 'react'
import { cnWatchClient, type CnRuleStatus, type CnWatchView } from '../../connections/service/cn-watch-rules'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Toggle } from '../../ui/Toggle'
import {
  BOARD_RULE_NAME,
  cooldownName,
  draftFromRule,
  EVENT_NAMES,
  goneWatchlist,
  grouped,
  hitChartTarget,
  KIND_NAMES,
  rememberCreatedRule,
  SCOPE_NAMES,
  SEAL_UNITS,
  signedPercent,
  STATE_NAMES,
  STATE_TONE,
  TIER_NAMES,
  TIER_TONE,
} from './cn-watch-model'
import { CnWatchRuleEditor } from './CnWatchRuleEditor'
import { useBoardOptions } from './use-board-options'
import './cn-watch.css'

// 「A 股异动规则」面板（#3038，目录「量化」组，运行中心的「告警规则」里也有入口）：用户建的 A 股异动规则（个股异动、板块异动、封单预警）。
// 规则存在本机服务里、判定也在那里，页面关着照判；面板只列规则、改规则，并把每条规则最近一次判定的结论写在那一行
// （「为什么没触发」：覆盖不足、冷却中、不在盘中、取不到数据……）。
// 列表是只读表（ListTable），每行：开关、规则（名字加一句概括）、层级与冷却、最近判定（结论加一句原因）、今日触发次数、编辑。
// 编辑器在面板里换上来，不放进对话框：设置窗是对话框，里面的下拉选了一项整个设置窗就关了（2026-12-24 实测「声音」页同样，同 KatanaUI #542 一类），
// 规则编辑器的下拉多，放在面板里。内置的五条（原来写死的）只能停、改，不能删。

/** 页开着时多久重读一次结论：服务 30 秒判一轮，5 秒够跟上；起步值。 */
const POLL_MS = 5_000
/** 列表一行能放下五列的最窄宽度（像素）：五列的最小宽加起来约 700。 */
const WIDE_MIN = 720

type Editing = { rule: CnWatchRule | null; draft: CnWatchRuleDraft } | null

export function CnWatchRulesBody({ ctx: _ctx }: { ctx: PanelContext }) {
  const zone = useDisplayZone()
  const { t, i18n: lingui } = useLingui()
  const i18n = (descriptor: MessageDescriptor) => lingui._(descriptor)
  const [view, setView] = useState<CnWatchView | null>(null)
  const [failed, setFailed] = useState(false)
  const [editing, setEditing] = useState<Editing>(null)
  const [note, setNote] = useState<string | null>(null)
  // 面板宽不宽（列表换两种排法）：量列表那一块的宽度，变了才重排。
  const [listBox, setListBox] = useState<HTMLElement | null>(null)
  const [wide, setWide] = useState(true)
  useLayoutEffect(() => {
    if (!listBox || typeof ResizeObserver === 'undefined') return
    const read = () => setWide(listBox.clientWidth >= WIDE_MIN)
    read()
    const observer = new ResizeObserver(read)
    observer.observe(listBox)
    return () => observer.disconnect()
  }, [listBox])
  const host = usePanelHost()
  const boards = useBoardOptions(host.store)
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const watchlists = lists.map((list) => ({ id: list.id, name: list.name, items: list.items }))

  // 重读：nonce 变一次就马上读一轮（保存、启停之后），之后照 POLL_MS 轮询。
  const [nonce, setNonce] = useState(0)
  const load = () => setNonce((value) => value + 1)
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      const next = await cnWatchClient.view()
      if (stopped) return
      setFailed(next === null)
      if (next) setView(next)
      timer = setTimeout(() => void poll(), POLL_MS)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [nonce])

  if (view === null)
    return (
      <PanelState tag={failed ? t`OFFLINE` : t`LOADING`} title={failed ? t`没有连上本机服务` : t`正在读规则`}>
        {failed ? t`A 股异动规则存在本机服务里，页面关了也照判；连上本机服务后在这里建或改` : null}
      </PanelState>
    )

  const kindDraft = (kind: CnRuleKind) => setEditing({ rule: null, draft: draftOf(kind) })

  if (editing)
    return (
      <CnWatchRuleEditor
        key={editing.rule?.id ?? 'new'}
        initial={editing.draft}
        builtin={editing.rule?.builtin != null}
        isNew={editing.rule === null}
        channels={view.channels}
        boards={boards}
        watchlists={watchlists}
        onCancel={() => setEditing(null)}
        onSave={async (draft) => {
          const named = draft.name.trim() === '' ? { ...draft, name: summaryText(draft).slice(0, 40) } : draft
          const result = editing.rule
            ? await cnWatchClient.update(editing.rule.id, named)
            : await cnWatchClient.add(named)
          if (!result.ok) {
            if ('field' in result.problem) return result.problem
            return result.problem.reason === 'offline' ? t`没有连上本机服务，没存上` : t`没存上，再试一次`
          }
          // 在这里建的、或在这里换上自选分组的规则，成员跟本浏览器的自选走。
          const picked = result.rule.kind !== 'sector' && result.rule.scope.type === 'watchlist'
          const before = editing.rule && editing.rule.kind !== 'sector' ? editing.rule.scope : null
          if (
            !editing.rule ||
            (picked &&
              !(
                before?.type === 'watchlist' &&
                before.id ===
                  (result.rule.kind !== 'sector' && result.rule.scope.type === 'watchlist'
                    ? result.rule.scope.id
                    : null)
              ))
          )
            rememberCreatedRule(result.rule.id)
          setEditing(null)
          setNote(editing.rule ? t`已保存「${result.rule.name}」` : t`已新建「${result.rule.name}」`)
          load()
          return null
        }}
        {...(editing.rule && !editing.rule.builtin
          ? {
              onDelete: async () => {
                const id = editing.rule!.id
                const done = await cnWatchClient.remove(id)
                if (done.ok) {
                  setEditing(null)
                  setNote(t`已删除「${editing.rule!.name}」`)
                  load()
                  return null
                }
                // 没删成（写盘失败、没连上）：编辑器里就地写原因，规则还在判。
                return 'reason' in done.problem && done.problem.reason === 'offline'
                  ? t`没有连上本机服务，没删掉`
                  : t`没删掉，规则还在判；再试一次`
              },
            }
          : {})}
      />
    )

  function summaryText(rule: CnWatchRuleDraft): string {
    if (rule.kind === 'stock') {
      const events = rule.events
        .map((event) =>
          event === 'rocket'
            ? t`${i18n(EVENT_NAMES.rocket)} ≥ ${rule.rocketPercent}%`
            : event === 'dive'
              ? t`${i18n(EVENT_NAMES.dive)} ≥ ${rule.divePercent}%`
              : i18n(EVENT_NAMES[event]),
        )
        .join(t`、`)
      return `${scopeText(rule.scope)} · ${events}`
    }
    if (rule.kind === 'sector') {
      const targets =
        rule.targets === 'all'
          ? t`全部概念与行业`
          : rule.targets.length > 2
            ? t`${rule.targets
                .slice(0, 2)
                .map((target) => target.name)
                .join('、')} 等 ${rule.targets.length} 个`
            : rule.targets.map((target) => target.name).join(t`、`)
      const line = rule.direction === 'up' ? `≥ ${signedPercent(rule.percent)}` : `≤ ${signedPercent(-rule.percent)}`
      const how = rule.trigger === 'change' ? t`当日涨跌幅 ${line}` : t`${rule.window} 分钟内 ${line}`
      return `${targets} · ${how}`
    }
    const side = rule.side === 'up' ? t`涨停炸板预警` : t`跌停翘板预警`
    const unit = i18n(SEAL_UNITS[rule.metric])
    const metric =
      rule.metric === 'amount'
        ? t`封单额 ≤ ${grouped(rule.threshold)} ${unit}`
        : rule.metric === 'qty'
          ? t`封单量 ≤ ${grouped(rule.threshold)} ${unit}`
          : t`封单 ≤ 首封的 ${rule.threshold}%`
    return `${scopeText(rule.scope)} · ${side} · ${metric}`
  }

  function scopeText(scope: Extract<CnWatchRuleDraft, { kind: 'stock' }>['scope']): string {
    if (scope.type === 'watchlist') return t`自选「${scope.name}」在盯 ${scope.symbols.length} 只`
    if (scope.type === 'sector') return scope.boards.map((board) => board.name).join(t`、`) || i18n(SCOPE_NAMES.sector)
    if (scope.type === 'symbols') return t`指定 ${scope.symbols.length} 只`
    return i18n(SCOPE_NAMES.all)
  }

  const statusOf = (rule: CnWatchRule): CnRuleStatus => view.status[rule.id] ?? { check: null, last: null, today: 0 }

  /** 分组删了的规则照存下的成员判，行上写明。 */
  const goneText = (rule: CnWatchRule): string | null => {
    const count = rule.kind === 'sector' ? null : goneWatchlist(rule.scope, lists)
    return count === null ? null : t`分组已删，仍按原来的 ${count} 只在盯`
  }

  /** 结论后面那一句：为什么（没）触发，带上对象、数和时刻。 */
  const reasonOf = (rule: CnWatchRule): string => {
    const gone = goneText(rule)
    const reason = checkReason(rule)
    return gone ? t`${gone}；${reason}` : reason
  }

  const checkReason = (rule: CnWatchRule): string => {
    const { check } = statusOf(rule)
    if (!check) return t`还没判过`
    const why = stateReason(rule, check)
    // 结论是别的（触发、冷却……）时，判断不了的那几只也写出来。
    return check.blind && check.state !== 'blind' ? t`${why}；${blindText(check.blind)}` : why
  }

  const blindText = (blind: NonNullable<CnRuleCheck['blind']>): string => {
    const at = blind.since === null ? null : formatTime(blind.since)
    const who = blind.count > 1 ? t`${blind.name} 等 ${blind.count} 只` : blind.name
    const why = {
      no_depth: t`没有盘口，现在判断不了`,
      suspended: t`停牌，没有盘口，现在判断不了`,
      not_fetched: t`没有盘口（还没取到），现在判断不了`,
      stale: at === null ? t`数据停住了，现在判断不了` : t`数据停在 ${at}，现在判断不了`,
      auction:
        at === null
          ? t`14:57 起收盘集合竞价，盘口不更新，现在判断不了`
          : t`14:57 起收盘集合竞价，盘口不更新，数据停在 ${at}，现在判断不了`,
      no_first: t`没看到首封，算不出首封比例，现在判断不了`,
    }[blind.reason]
    const rest = blind.judged > 0 ? t`（另 ${blind.judged} 只判过）` : ''
    return t`${who}：${why}${rest}`
  }

  const stateReason = (rule: CnWatchRule, check: CnRuleCheck): string => {
    const { last } = statusOf(rule)
    switch (check.state) {
      case 'fired':
        return last ? t`${formatTime(last.at)} ${last.name}` : t`${formatTime(check.at)} 触发`
      case 'cooldown':
        return check.until === undefined ? t`冷却里压下 ${check.suppressed} 次` : t`冷却到 ${formatTime(check.until)}`
      case 'coverage': {
        const thin = check.thin
        if (!thin) return t`板块成分不够，不判`
        const share = thin.coverage === null ? '' : t`，覆盖 ${Math.round(thin.coverage * 100)}%`
        const count = thin.total === null ? `${thin.validCount}` : `${thin.validCount}/${thin.total}`
        const more = thin.count > 1 ? t`（另 ${thin.count - 1} 个也不足）` : ''
        return t`${thin.name} 有效 ${count} 只${share}，要 ≥ 5 只、≥ 80%${more}`
      }
      case 'waiting':
        return check.window === undefined
          ? t`刚开始判，先记一轮基线`
          : t`还没攒够 ${check.window} 分钟的数据，现在判断不了`
      case 'blind':
        return check.blind ? blindText(check.blind) : t`现在判断不了`
      case 'holding': {
        const name = check.nearest?.name ?? ''
        return rule.kind === 'sector' && rule.direction === 'down'
          ? t`${name} 已在线下，回到线上再跌破才报`
          : t`${name} 已在线上，回到线下再穿上来才报`
      }
      case 'quiet':
        if (check.nearest) {
          const { name, value, threshold } = check.nearest
          const fmt = (number: number) =>
            rule.kind === 'seal'
              ? `${rule.metric === 'ratio' ? number.toFixed(0) : grouped(number)}${i18n(SEAL_UNITS[rule.metric])}`
              : signedPercent(number)
          const from = check.nearest.since === undefined ? null : formatTime(check.nearest.since)
          const unseen = from === null ? '' : t`（没看到首封，按 ${from} 起算）`
          return t`最接近：${name} ${fmt(value)}，线 ${fmt(threshold)}${unseen}`
        }
        return rule.kind === 'stock' ? t`这一轮没有符合的异动` : t`这一轮没有符合的对象`
      case 'closed':
        return t`连续竞价才判（09:30–11:30、13:00–15:00）`
      case 'nodata': {
        if (check.missing === 'watchlist') return t`自选分组是空的，现在判断不了`
        if (check.since !== undefined) return t`取不到封板盘口，数据停在 ${formatTime(check.since)}，现在判断不了`
        const what: Record<Exclude<NonNullable<typeof check.missing>, 'watchlist'>, string> = {
          changes: t`盘口异动`,
          boards: t`板块行情`,
          members: t`板块成分`,
          indices: t`指数行情`,
          seals: t`封板盘口`,
        }
        return check.missing ? t`取不到${what[check.missing]}，这一轮不判` : t`取不到数据，这一轮不判`
      }
      case 'nosource':
        return t`连上 A 股数据源后才判`
      case 'disabled':
        return t`已停用`
    }
  }

  const toggle = async (rule: CnWatchRule, enabled: boolean) => {
    const result = await cnWatchClient.update(rule.id, { ...draftFromRule(rule), enabled })
    setNote(result.ok ? (enabled ? t`已启用「${rule.name}」` : t`已停用「${rule.name}」`) : t`没改成，再试一次`)
    load()
  }

  const ruleName = (rule: CnWatchRule) =>
    rule.builtin ? (rule.builtin === 'board' ? i18n(BOARD_RULE_NAME) : i18n(EVENT_NAMES[rule.builtin])) : rule.name

  /** 最近判定那一格：结论的小标签（与判的时刻），下面一句原因；命中了具体股票时点一下直接看图。窄面板里它是规则那一格的第三行。 */
  const checkCell = (rule: CnWatchRule) => {
    const { check, last } = statusOf(rule)
    const state = check?.state ?? 'waiting'
    const hit = hitChartTarget(rule, last)
    const reason = reasonOf(rule)
    return (
      <span className="kc-cnw-check" data-state={state}>
        <span className="kc-cnw-check-head">
          <Tag tone={STATE_TONE[state]} size="sm">
            {check ? i18n(STATE_NAMES[state]) : t`未判`}
          </Tag>
          {check && state !== 'fired' && <span className="kc-cnw-time">{formatTime(check.at)}</span>}
          {hit && state !== 'fired' && (
            <Button
              variant="link"
              size="sm"
              className="kc-cnw-hit"
              title={`${formatTime(hit.at)} ${hit.name} (${hit.symbol})`}
              onClick={() => host.showAlertOnChart(hit.symbol, hit.at)}
            >
              {hit.name}
            </Button>
          )}
        </span>
        {hit && state === 'fired' ? (
          <Button
            variant="link"
            size="sm"
            className="kc-cnw-sub kc-cnw-hit"
            title={reason}
            onClick={() => host.showAlertOnChart(hit.symbol, hit.at)}
          >
            {reason}
          </Button>
        ) : (
          <span className="kc-cnw-sub" title={reason}>
            {reason}
          </span>
        )}
      </span>
    )
  }

  /** 层级那一格（宽面板单独一列，窄面板挪到名字后面）。 */
  const tierTag = (rule: CnWatchRule, size: 'sm' | 'md' = 'md') => (
    <Tag tone={TIER_TONE[rule.tier].tone} outlined={TIER_TONE[rule.tier].outlined} size={size}>
      {i18n(TIER_NAMES[rule.tier])}
    </Tag>
  )

  type Column = GridColumn<CnWatchRule> & { label: string; width: number; align?: 'start' | 'end' }
  const columns: Column[] = [
    {
      id: 'enabled',
      label: t`启用`,
      width: 56,
      type: 'custom',
      text: (rule) => (rule.enabled ? t`开` : t`关`),
      cell: (rule) => (
        <Toggle label={t`启用「${ruleName(rule)}」`} checked={rule.enabled} onChange={(on) => void toggle(rule, on)} />
      ),
    },
    {
      id: 'rule',
      label: t`规则`,
      width: 300,
      type: 'custom',
      text: (rule) => ruleName(rule),
      cell: (rule) => (
        <span className="kc-cnw-rule" data-enabled={rule.enabled}>
          <span className="kc-cnw-rule-name">
            <strong>{ruleName(rule)}</strong>
            {rule.builtin && <span className="kc-cnw-builtin">{t`内置`}</span>}
          </span>
          <span className="kc-cnw-sub" title={summaryText(rule)}>
            {summaryText(rule)}
          </span>
        </span>
      ),
    },
    {
      id: 'tier',
      label: t`层级 · 冷却`,
      width: 112,
      type: 'custom',
      text: (rule) => i18n(TIER_NAMES[rule.tier]),
      cell: (rule) => (
        <span className="kc-cnw-tier">
          {tierTag(rule)}
          <span className="kc-cnw-sub">{cooldownName(rule.cooldownMinutes, i18n)}</span>
        </span>
      ),
    },
    {
      id: 'check',
      label: t`最近判定`,
      width: 280,
      type: 'custom',
      text: (rule) => reasonOf(rule),
      cell: (rule) => checkCell(rule),
    },
    {
      id: 'today',
      label: t`今日`,
      width: 56,
      align: 'end',
      type: 'number',
      value: (rule) => statusOf(rule).today,
    },
    {
      id: 'edit',
      label: '',
      width: 64,
      align: 'end',
      type: 'custom',
      text: () => t`编辑`,
      cell: (rule) => (
        <Button
          size="sm"
          variant="ghost"
          aria-label={t`编辑「${ruleName(rule)}」`}
          onClick={() => setEditing({ rule, draft: draftFromRule(rule) })}
        >
          {t`编辑`}
        </Button>
      ),
    },
  ]

  // 窄面板（不到 720 像素）：只留开关、规则、编辑三列；层级挪到名字后面，最近判定成了规则那一格的第三行，「为什么没触发」不被挤掉。
  const compact: Column[] = [
    columns[0]!,
    {
      id: 'rule',
      label: t`规则 · 最近判定`,
      width: 320,
      type: 'custom',
      text: (rule) => `${ruleName(rule)} ${reasonOf(rule)}`,
      cell: (rule) => (
        <span className="kc-cnw-rule is-compact" data-enabled={rule.enabled}>
          <span className="kc-cnw-rule-name">
            <strong>{ruleName(rule)}</strong>
            {tierTag(rule, 'sm')}
            {rule.builtin && <span className="kc-cnw-builtin">{t`内置`}</span>}
            <span className="kc-cnw-today">{t`今日 ${statusOf(rule).today}`}</span>
          </span>
          <span className="kc-cnw-sub" title={summaryText(rule)}>
            {summaryText(rule)} · {cooldownName(rule.cooldownMinutes, i18n)}
          </span>
          {checkCell(rule)}
        </span>
      ),
    },
    columns.at(-1)!,
  ]
  const enabled = view.rules.filter((rule) => rule.enabled).length
  return (
    <section className="kc-cnw" aria-label={t`A 股异动规则`} ref={setListBox}>
      <header className="kc-cnw-head">
        <p className="kc-cnw-lead">{t`本机服务每 30 秒判一轮，页面关了也照判；开着 ${enabled} 条，共 ${view.rules.length} 条`}</p>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="primary">
              {t`新建规则`}
              <ChevronDown size={14} aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {(['stock', 'sector', 'seal'] as const).map((kind) => (
              <DropdownMenuItem key={kind} onSelect={() => kindDraft(kind)}>
                <MenuItemLabel>{i18n(KIND_NAMES[kind])}</MenuItemLabel>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {note && (
        <p className="kc-cnw-note" role="status">
          {note}
        </p>
      )}
      {failed && (
        <p className="kc-cnw-note is-warn" role="status">
          {t`本机服务暂时连不上，下面是上次读到的`}
        </p>
      )}
      {view.problem?.kind === 'unreadable' && (
        <p className="kc-cnw-note is-warn" role="alert">
          {t`cn-watch-rules.json 读不出来，一条规则都不判，修好或挪走后自动恢复`}
        </p>
      )}
      {view.problem?.kind === 'bad_rules' && (
        <p className="kc-cnw-note is-warn" role="alert">
          {t`有 ${view.problem.names.length} 条读不懂，没有在判：${view.problem.names.join('、')}；它们原样留在文件里，改好后重启本机服务`}
        </p>
      )}
      {view.gap && (
        <p className="kc-cnw-note is-warn" role="status">
          {view.gap.from === null
            ? t`本机服务 ${formatTime(view.gap.to)} 才开始判，今天在这之前的异动没有补报。`
            : t`本机服务 ${formatTime(view.gap.from)} 到 ${formatTime(view.gap.to)} 停着，这段时间的异动没有补报。`}
        </p>
      )}
      {view.problem?.kind === 'unreadable' ? null : view.rules.length === 0 ? (
        <PanelState tag={t`NO RULES`} title={t`还没有规则`}>
          {t`建一条：盯全市场或某个板块的涨停、炸板，或者板块的涨跌、涨停股的封单`}
        </PanelState>
      ) : (
        // 只读表（同 panels/kit/table/ListTable 的用法），另开 autoRowHeight：每格两行字（名字与概括、结论与原因），行高跟着内容走。
        <DataGrid
          key={wide ? 'wide' : 'compact'}
          columns={(wide ? columns : compact).map(
            ({ label: _label, width: _width, align: _align, ...column }) => column,
          )}
          layout={(wide ? columns : compact).map((column): GridColumnLayout => ({
            id: column.id,
            label: column.label,
            width: column.width,
            visible: true,
            ...(column.align ? { align: column.align } : {}),
          }))}
          rows={view.rules}
          rowId={(rule) => rule.id}
          label={t`A 股异动规则`}
          sort={null}
          onSortChange={() => {}}
          interactive={false}
          fit
          stretch
          density="relaxed"
          autoRowHeight
          ruled
          rowClass={(rule) => (rule.enabled ? undefined : 'is-off')}
          timeZone={zone}
          collapseColumns={false}
        />
      )}
    </section>
  )
}
