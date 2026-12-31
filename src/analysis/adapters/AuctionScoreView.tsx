// SPDX-License-Identifier: AGPL-3.0-only
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tag,
} from '@katana-ui/react'
import { EstimateBadge } from '@katana-ui/react/blocks'
import { BoardMark, LimitStatus, StreakBadge, type BoardKind } from '@katana-ui/react/cn'
import {
  AUCTION_TIERS,
  DEFAULT_AUCTION_RULES,
  ruleExpression,
  sameAuctionRules,
  type AuctionFlag,
  type AuctionRules,
  type AuctionScored,
  type AuctionTier,
} from '@katanaview/market/cn-auction-score'
import { auctionSnapshotState } from '@katanaview/market/cn-auction'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { useLingui } from '@lingui/react/macro'
import { renderProblem, type Problem } from '../../i18n/problem'
import { ChevronRight, Ellipsis } from 'lucide-react'
import { Fragment, useEffect, useMemo, useState, type KeyboardEvent, type ReactElement } from 'react'
import { Button, buttonClass } from '../../ui/Button'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import { Slider } from '../../ui/Slider'
import { Tooltip } from '../../ui/Tooltip'
import { AuctionRuleTip } from './AuctionRuleTip'
import { AuctionTierMark } from './AuctionTierMark'
import {
  beijingDay,
  filterScored,
  groupScored,
  type AuctionModel,
  type AuctionSavedRule,
  type AuctionView,
  withSaved,
} from '../auction-score-model'
import { cnAmountText, formatValue } from '../format'
import { rpsSheet, sheetCsv, sheetTsv, type RpsSheetColumn } from '../rps-model'
import { AuctionBreakdown } from './AuctionBreakdown'
import { AuctionRulesDialog } from './AuctionRulesDialog'
import { cnLabelsFor } from './cn-labels'
import '../../styles/auction-score.css'

// 「竞价评分」一格（#2762，TSP A02「追高风险标记」、复盘吧 Z92「竞价牛」）：上面四档家数（点一档只看那一档）、最低分滑块、分组 / 按分、两条规则徽记的开关与规则编辑；
// 中间一行一只，名称带板块标，分数配一条档位色的短条，竞价涨幅按涨跌上色（红涨绿跌跟设置走），点一行联动品种并在下面展开分项构成；
// 页脚写「规则评分 · 未历史校准」、竞价与基准的数据时刻、一行风险提示。档位用一套单色相的明度（蓝），不跟涨跌的红绿混；高开波动用警示色（琥珀；A 股红是涨，不拿红当警告）。
// 高频刷新的面不加装饰动效：行不做入场动画，只有展开的分项有一次淡入（展开是用户点出来的，见 auction-score.css）。
// 复制、导出拿当前筛选下的全部行（不受显示行数影响，不变量：显示方式只管怎么画）。

/**
 * 一次显示几行，多的点「再显示」：一万行全画会卡（break-ui 的「一万行」）。按分排时一次 200：一格最高约 1200px、一行 28px，两屏多一点（推导）；
 * 分组时每组先 50：四档各露一截，不让一档的几千行把后面几档挤出视野（推导：四组 × 50 ≈ 按分排的 200）。
 */
const PAGE = 200
const GROUP_PAGE = 50
/** 格子比这窄（像素）时收掉额比、抢筹、连板三列（展开里仍有）：名称 150 + 分 90 + 涨幅 64 + 金额 70 + 徽记 90 + 内距 ≈ 480（推导，三列各约 56）。 */
const NARROW_PX = 560

/** 写剪贴板；不在安全上下文里或被拒时回 false，如实说没复制上。 */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

const BOARD_KIND: Record<string, BoardKind> = { main: 'main', chinext: 'gem', star: 'star', bse: 'bj' }

export function AuctionScoreView({
  model,
  rules,
  saved,
  view,
  tier,
  minScore,
  tradeDate,
  onRules,
  onSaved,
  onView,
  onTier,
  onMinScore,
  onLink,
}: {
  model: AuctionModel
  rules: AuctionRules
  saved: readonly AuctionSavedRule[]
  view: AuctionView
  tier: AuctionTier | null
  minScore: number
  /** 联动组的交易日（空串是没选，看最近一个）。 */
  tradeDate: string
  onRules?: (rules: AuctionRules | null) => void
  onSaved?: (saved: AuctionSavedRule[]) => void
  onView?: (view: string) => void
  onTier?: (tier: string) => void
  onMinScore?: (value: string) => void
  onLink: (symbol: string) => void
}) {
  const { t, i18n } = useLingui()
  const problemText = (reason: string | Problem) => (typeof reason === 'string' ? reason : renderProblem(reason, i18n))
  const labels = cnLabelsFor(i18n.locale)
  const [open, setOpen] = useState<string | null>(null)
  // 每组显示到第几行（组的键是档位，按分排时是 all）；没记的用默认的一页。
  const [shown, setShown] = useState<Record<string, number>>({})
  const [editing, setEditing] = useState(false)
  const [notice, setNotice] = useState('')
  // 滑块拖动时先在本地动（每一步都重筛），松手才写回参数（存东西放在 onCommit，Slider 的约定）。
  const [dragging, setDragging] = useState<number | null>(null)
  const min = dragging ?? minScore
  // 「现在」：挂上时取一次、之后每分钟换一次（渲染里不取时间）；只用来判断 09:25 之前看的是不是上一个交易日的竞价。
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  const [width, setWidth] = useState<number | null>(null)
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!root || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry?.contentRect.width ?? 0)))
    observer.observe(root)
    return () => observer.disconnect()
  }, [root])
  const narrow = width !== null && width < NARROW_PX

  const tierName: Record<AuctionTier, string> = {
    strong: t`强信号`,
    firm: t`较强信号`,
    watch: t`一般关注`,
    weak: t`偏弱`,
    thin: t`数据不足`,
  }
  const flagName: Record<AuctionFlag, string> = { highOpen: t`高开波动`, surge: t`放量高开` }
  const flagShort: Record<AuctionFlag, string> = { highOpen: t`高开`, surge: t`放量` }
  const basis = t`规则评分 · 未历史校准`
  // 窄格里「竞价涨停」写短字「涨停」（同一个件，只换文案），名称才不被挤掉。
  const limitLabels = narrow
    ? { ...labels.limitStatus, status: { ...labels.limitStatus.status, auctionLimit: t`涨停` } }
    : labels.limitStatus
  const flagNote: Record<AuctionFlag, string> = {
    highOpen: t`默认阈值：高开标记 5%，是按历史样本统计定的；它的统计结论没有内置`,
    surge: t`默认阈值：高开 5% 且量比 10，我们用成交额代替成交量`,
  }
  const ruleTip = (flag: AuctionFlag, child: ReactElement) => (
    <AuctionRuleTip
      key={flag}
      name={flagName[flag]}
      expression={ruleExpression(rules.flags[flag])}
      note={flagNote[flag]}
      basis={basis}
    >
      {child}
    </AuctionRuleTip>
  )

  const filtered = useMemo(() => filterScored(model.scored, { minScore: min, tier }), [model.scored, min, tier])
  const groups: { tier: AuctionTier | null; rows: AuctionScored[] }[] =
    view === 'tiers' ? groupScored(filtered) : [{ tier: null, rows: filtered }]
  const limitOf = (key: string) => shown[key] ?? (view === 'tiers' ? GROUP_PAGE : PAGE)
  const top = model.scored.find((row) => row.score !== null)?.score ?? null
  const edited = !sameAuctionRules(rules, DEFAULT_AUCTION_RULES)
  const enabledFlags = (['highOpen', 'surge'] as const).filter((flag) => rules.flags[flag].enabled)

  const pct = (value: number | null, digits = 2) =>
    value === null ? { text: '—' } : formatValue(value, 'percent', { digits, signed: true })
  const amount = (value: number | null) => (value === null ? '—' : cnAmountText(value))
  const ratio = (value: number | null) => (value === null ? '—' : value >= 100 ? value.toFixed(0) : value.toFixed(1))
  const late = (value: number | null) =>
    value === null ? '—' : formatValue(value, 'percent', { digits: 0, signed: false }).text
  const streak = (value: number | null) =>
    value === null ? '—' : value === 0 ? '' : <StreakBadge streak={value} labels={labels.streak} />

  // 09:25 之前打开、没选交易日：数据集给的是上一个交易日的竞价，写清楚，不让人当成今天的。
  const today = beijingDay(now)
  const local = new Date(now + 8 * 3_600_000)
  const beforeAuction =
    tradeDate === '' &&
    isTradingDay(today, 'cn') &&
    local.getUTCHours() * 60 + local.getUTCMinutes() < 9 * 60 + 25 &&
    model.date !== null &&
    model.date < today

  const columns: RpsSheetColumn<AuctionScored>[] = [
    { label: t`代码`, value: (row) => row.symbol },
    { label: t`名称`, value: (row) => row.name },
    { label: t`板块`, value: (row) => (row.board ? labels.board.kind[BOARD_KIND[row.board] ?? 'main'] : '') },
    { label: t`分数`, value: (row) => row.score },
    { label: t`档位`, value: (row) => tierName[row.tier] },
    { label: t`覆盖`, value: (row) => Math.round(row.coverage * 100) / 100 },
    { label: t`竞价价`, value: (row) => row.price },
    { label: t`竞价涨幅`, value: (row) => row.changePercent },
    { label: t`涨跌幅档位`, value: (row) => row.limitPercent },
    { label: t`高开占涨跌幅`, value: (row) => row.gapRel },
    { label: t`竞价金额`, value: (row) => row.amount },
    { label: t`09:20 后新增`, value: (row) => row.lateAmount },
    { label: t`额比`, value: (row) => row.amountRatio },
    { label: t`抢筹占比`, value: (row) => row.lateShare },
    { label: t`昨日连板`, value: (row) => row.prevStreak },
    { label: t`竞价涨停`, value: (row) => row.limitUp },
    { label: flagName.highOpen, value: (row) => row.flags.highOpen },
    { label: flagName.surge, value: (row) => row.flags.surge },
    { label: t`高开贡献`, value: (row) => row.parts[0]?.points ?? null },
    { label: t`额比贡献`, value: (row) => row.parts[1]?.points ?? null },
    { label: t`抢筹贡献`, value: (row) => row.parts[2]?.points ?? null },
    { label: t`接力贡献`, value: (row) => row.parts[3]?.points ?? null },
  ]
  const sheet = () => rpsSheet(columns, filtered)
  const copy = async () =>
    setNotice(
      (await writeClipboard(sheetTsv(sheet()))) ? t`已复制 ${filtered.length} 行` : t`没复制上：浏览器不让写剪贴板`,
    )
  const save = () => {
    download(sheetCsv(sheet()), `auction-score-${model.date ?? 'latest'}.csv`)
    setNotice(t`已导出 ${filtered.length} 行`)
  }

  const toggle = (symbol: string) => {
    onLink(symbol)
    setOpen((current) => (current === symbol ? null : symbol))
  }
  const onRowKey = (event: KeyboardEvent<HTMLDivElement>, symbol: string) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      toggle(symbol)
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      if ((event.key === 'ArrowRight') !== (open === symbol)) toggle(symbol)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const rows = [...(event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[tabindex][role=row]') ?? [])]
      const next = rows[rows.indexOf(event.currentTarget) + (event.key === 'ArrowDown' ? 1 : -1)]
      if (next) {
        event.preventDefault()
        next.focus()
      }
    }
  }

  const prev = model.date ? previousTradingDay(model.date, 'cn') : null
  const snapshot = model.auctionAsOf === null ? null : auctionSnapshotState(model.auctionAsOf, now, model.matched)
  const relayScored = model.scored.some((row) => row.prevStreak !== null)
  const risk = t`风险提示：分数按可改规则加权，未用历史收益校准，不预示当日或次日涨跌，也不构成投资建议`
  // 窄格里整句放不下：写短句（不裁字），全文在悬停里。
  const riskShort = t`风险提示：不预示涨跌，不构成投资建议。`
  const toggleFlag = (flag: AuctionFlag) =>
    onRules?.({
      ...rules,
      flags: { ...rules.flags, [flag]: { ...rules.flags[flag], enabled: !rules.flags[flag].enabled } },
    })
  const footer = (
    <footer className="kc-as-foot">
      <p className="kc-as-meta">
        <EstimateBadge label={basis} title={risk} className="kc-as-basis" />
        {model.date && snapshot && (
          <span className={snapshot.state === 'final' ? undefined : 'kc-as-warn'}>
            {t`竞价 ${model.date} ${snapshot.clock}`}
            {snapshot.state === 'cancellable' && <> · {t`还没结束，委托可撤`}</>}
            {snapshot.state === 'matching' && <> · {t`还没结束`}</>}
            {snapshot.state === 'pending' && <> · {t`09:25 的结果还没到`}</>}
            {snapshot.state === 'missed' && <> · {t`没存到 09:25 的结果`}</>}
          </span>
        )}
        {model.baseReason === null && !model.baseMismatch ? (
          prev && <span>{t`基准 ${prev} 收盘`}</span>
        ) : (
          <span className="kc-as-warn">
            {/* 昨日连板在竞价榜上就有时，基准缺也照算接力：只说没算的那几项。 */}
            {relayScored
              ? model.baseReason === null
                ? t`基准的日子对不上，额比没算`
                : t`基准缺，额比没算：${problemText(model.baseReason)}`
              : model.baseReason === null
                ? t`基准的日子对不上，额比与接力两项没算`
                : t`基准缺，额比与接力两项没算：${problemText(model.baseReason)}`}
          </span>
        )}
        <span className="kc-as-recipe">{t`口径：高开涨跌幅、额比、09:20 后抢筹、昨日连板四项加权`}</span>
      </p>
      <p className="kc-as-risk" title={risk}>
        {narrow ? riskShort : risk}
      </p>
    </footer>
  )

  // 空的竞价榜（没有一行）不算没撮合，落到下面的「竞价榜是空的」。
  if (model.reason === null && snapshot && snapshot.state !== 'final' && !model.matched)
    return (
      <div className="kc-as" ref={setRoot}>
        <p className="kc-as-empty" role="status">
          {snapshot.state === 'missed'
            ? t`没存到 09:25 的结果，这一天打不了分`
            : t`竞价结果还没到（09:25 撮合），现在还不能打分`}
        </p>
        {footer}
      </div>
    )

  if (model.reason !== null)
    return (
      <div className="kc-as" ref={setRoot}>
        <p className="kc-as-empty is-unavailable">
          <ReasonText reason={model.reason} />
        </p>
        {footer}
      </div>
    )

  return (
    <div className="kc-as" ref={setRoot} data-narrow={narrow || undefined}>
      {beforeAuction && (
        <p className="kc-as-banner" role="status">
          {narrow
            ? t`竞价未结束，下面是 ${model.date ?? ''} 的`
            : t`竞价未结束：今天的竞价 09:25 出结果，下面是 ${model.date ?? ''} 的竞价`}
        </p>
      )}
      <div className="kc-as-head">
        <div className="kc-as-tiers" role="group" aria-label={t`按档位筛`}>
          {AUCTION_TIERS.map((item) => (
            <button
              key={item}
              type="button"
              className="kc-as-tier"
              data-tier={item}
              title={tierName[item]}
              aria-label={`${tierName[item]} ${model.counts[item]}`}
              aria-pressed={tier === item}
              onClick={() => onTier?.(tier === item ? '' : item)}
            >
              <AuctionTierMark tier={item} />
              <span className="kc-as-tier-name">{tierName[item]}</span>
              <span className="kc-as-tier-count">{model.counts[item]}</span>
            </button>
          ))}
          {model.counts.thin > 0 && (
            <button
              type="button"
              className="kc-as-tier is-aside"
              data-tier="thin"
              title={tierName.thin}
              aria-label={`${tierName.thin} ${model.counts.thin}`}
              aria-pressed={tier === 'thin'}
              onClick={() => onTier?.(tier === 'thin' ? '' : 'thin')}
            >
              <span className="kc-as-tier-name">{tierName.thin}</span>
              <span className="kc-as-tier-count">{model.counts.thin}</span>
            </button>
          )}
          {model.idle.length > 0 && (
            <Tooltip label={model.idle.map((item) => item.name).join(' / ')}>
              <span className="kc-as-idle" tabIndex={0}>
                {t`无竞价成交 ${model.idle.length}`}
              </span>
            </Tooltip>
          )}
        </div>
        <div className="kc-as-tools">
          <div className="kc-as-min">
            <span className="kc-as-min-label">{t`最低分`}</span>
            <Slider
              label={t`最低分`}
              value={min}
              min={0}
              max={100}
              step={1}
              onValue={setDragging}
              onCommit={(value) => {
                setDragging(null)
                setShown({})
                onMinScore?.(String(value))
              }}
            />
            <span className="kc-as-min-value">{narrow ? `≥${min}` : min}</span>
          </div>
          <Segmented
            size="sm"
            label={t`排法`}
            value={view}
            options={[
              ['tiers', t`分组`],
              ['score', t`按分`],
            ]}
            onValue={(value) => onView?.(value)}
          />
          {!narrow && (
            <div className="kc-as-flags" role="group" aria-label={t`规则徽记`}>
              {(['highOpen', 'surge'] as const).map((flag) =>
                ruleTip(
                  flag,
                  <button
                    type="button"
                    className="kc-as-flag-toggle"
                    data-flag={flag}
                    aria-pressed={rules.flags[flag].enabled}
                    onClick={() => toggleFlag(flag)}
                  >
                    {flagName[flag]}
                  </button>,
                ),
              )}
            </div>
          )}
          <Button size="sm" onClick={() => setEditing(true)} aria-label={edited ? t`规则（已改）` : t`规则`}>
            {t`规则`}
            {edited && <span className="kc-as-edited">{t`已改`}</span>}
          </Button>
          {narrow ? (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger className={buttonClass({ size: 'sm' })} aria-label={t`更多：规则徽记、复制、导出`}>
                <Ellipsis size={14} aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="bottom" align="end" sideOffset={2} aria-label={t`更多`}>
                {(['highOpen', 'surge'] as const).map((flag) => (
                  <DropdownMenuCheckboxItem
                    key={flag}
                    checked={rules.flags[flag].enabled}
                    onCheckedChange={() => toggleFlag(flag)}
                  >
                    {flagName[flag]}
                  </DropdownMenuCheckboxItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={filtered.length === 0} onSelect={() => void copy()}>
                  {t`复制`}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={filtered.length === 0} onSelect={save}>
                  {t`导出 CSV`}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <span className="kc-as-actions">
              <Button size="sm" onClick={() => void copy()} disabled={filtered.length === 0}>
                {t`复制`}
              </Button>
              <Button size="sm" onClick={save} disabled={filtered.length === 0}>
                {t`导出 CSV`}
              </Button>
              <span className="kc-as-notice" role="status">
                {notice}
              </span>
            </span>
          )}
          {narrow && notice && (
            <span className="kc-as-notice" role="status">
              {notice}
            </span>
          )}
        </div>
      </div>
      <div className="kc-as-list" role="treegrid" aria-label={t`竞价评分`} aria-rowcount={filtered.length + 1}>
        <div className="kc-as-row is-head" role="row">
          <span role="columnheader" className="kc-as-c-name">
            {t`名称`}
          </span>
          <span role="columnheader" className="kc-as-c-score">
            {t`分`}
          </span>
          <span role="columnheader" className="kc-as-c-num">
            {t`竞价涨幅`}
          </span>
          <span role="columnheader" className="kc-as-c-num is-wide">
            {t`竞价额`}
          </span>
          <span role="columnheader" className="kc-as-c-num is-wide">
            {t`额比`}
          </span>
          <span role="columnheader" className="kc-as-c-num is-wide">
            {t`抢筹`}
          </span>
          <span role="columnheader" className="kc-as-c-num is-wide">
            {t`连板`}
          </span>
          <span role="columnheader" className="kc-as-c-flags">
            {t`标记`}
          </span>
        </div>
        {filtered.length === 0 && (
          <div className="kc-as-empty" role="row">
            <span role="cell">
              {model.scored.length === 0
                ? t`这一天的竞价榜是空的`
                : min > 0 && top !== null && top < min
                  ? t`没有 ${min} 分及以上的票：今天最高 ${top.toFixed(2)} 分`
                  : t`这一档没有票`}
            </span>
            {(min > 0 || tier !== null) && (
              <Button
                size="sm"
                variant="link"
                onClick={() => {
                  onMinScore?.('0')
                  onTier?.('')
                }}
              >
                {t`清除筛选`}
              </Button>
            )}
          </div>
        )}
        {groups.map((group) => (
          <Fragment key={group.tier ?? 'all'}>
            {group.tier !== null && (
              <div className="kc-as-group" role="row" data-tier={group.tier}>
                <span role="cell">
                  <AuctionTierMark tier={group.tier} />
                  {tierName[group.tier]}
                  <span className="kc-as-group-count">{t`${group.rows.length} 只`}</span>
                  {group.tier === 'thin' && (
                    <span className="kc-as-group-note">{t`有数的项不到覆盖门槛，分数不作数`}</span>
                  )}
                </span>
              </div>
            )}
            {group.rows.slice(0, limitOf(group.tier ?? 'all')).map((row) => {
              const expanded = open === row.symbol
              const change = pct(row.changePercent)
              const board = row.board ? BOARD_KIND[row.board] : undefined
              return (
                <Fragment key={row.symbol}>
                  <div
                    className="kc-as-row"
                    role="row"
                    data-tier={row.tier}
                    tabIndex={0}
                    aria-expanded={expanded}
                    aria-controls={expanded ? `as-why-${row.symbol}` : undefined}
                    aria-label={t`${row.name}，${row.score === null ? '—' : row.score.toFixed(2)} 分，${tierName[row.tier]}`}
                    onClick={() => toggle(row.symbol)}
                    onKeyDown={(event) => onRowKey(event, row.symbol)}
                  >
                    <span role="cell" className="kc-as-c-name">
                      <ChevronRight className="kc-as-chevron" size={12} aria-hidden />
                      <span className="kc-as-name" title={row.name}>
                        {row.name}
                      </span>
                      {board && board !== 'main' && <BoardMark kind={board} labels={labels.board} />}
                      <span className="kc-as-code">{row.symbol.split('.')[0]}</span>
                    </span>
                    <span role="cell" className="kc-as-c-score">
                      <span className="kc-as-score">{row.score === null ? '—' : row.score.toFixed(2)}</span>
                      <span className="kc-as-bar" aria-hidden>
                        <span style={{ inlineSize: `${row.score ?? 0}%` }} />
                      </span>
                    </span>
                    <span role="cell" className={`kc-as-c-num${change.tone ? ` is-${change.tone}` : ''}`}>
                      {change.text}
                    </span>
                    <span role="cell" className="kc-as-c-num is-wide">
                      {amount(row.amount)}
                    </span>
                    <span role="cell" className="kc-as-c-num is-wide">
                      {ratio(row.amountRatio)}
                    </span>
                    <span role="cell" className="kc-as-c-num is-wide">
                      {late(row.lateShare)}
                    </span>
                    <span role="cell" className="kc-as-c-num is-wide">
                      {streak(row.prevStreak)}
                    </span>
                    <span role="cell" className="kc-as-c-flags">
                      {row.limitUp && (
                        <LimitStatus status="auctionLimit" labels={limitLabels} className="kc-as-chip is-limit" />
                      )}
                      {enabledFlags
                        .filter((flag) => row.flags[flag])
                        .map((flag) =>
                          ruleTip(
                            flag,
                            <Tag
                              tone={flag === 'highOpen' ? 'warn' : 'neutral'}
                              outlined
                              className="kc-as-chip"
                              data-flag={flag}
                            >
                              {flagShort[flag]}
                            </Tag>,
                          ),
                        )}
                    </span>
                  </div>
                  {expanded && <AuctionBreakdown row={row} rules={rules} id={`as-why-${row.symbol}`} />}
                </Fragment>
              )
            })}
            {group.rows.length > limitOf(group.tier ?? 'all') && (
              <div className="kc-as-more" role="row">
                <span role="cell">
                  {t`这一组另有 ${group.rows.length - limitOf(group.tier ?? 'all')} 只没显示；复制与导出含全部`}
                </span>
                <Button
                  size="sm"
                  variant="link"
                  onClick={() =>
                    setShown((value) => ({
                      ...value,
                      [group.tier ?? 'all']: limitOf(group.tier ?? 'all') + (view === 'tiers' ? GROUP_PAGE : PAGE),
                    }))
                  }
                >
                  {t`再显示 ${Math.min(view === 'tiers' ? GROUP_PAGE : PAGE, group.rows.length - limitOf(group.tier ?? 'all'))} 只`}
                </Button>
              </div>
            )}
          </Fragment>
        ))}
      </div>
      {footer}
      {onRules && onSaved && (
        <AuctionRulesDialog
          open={editing}
          onOpenChange={setEditing}
          rules={rules}
          saved={saved}
          onRules={onRules}
          onSaved={(name) => onSaved(withSaved(saved, name, rules))}
          onRemove={(name) => onSaved(saved.filter((item) => item.name !== name))}
        />
      )}
    </div>
  )
}
