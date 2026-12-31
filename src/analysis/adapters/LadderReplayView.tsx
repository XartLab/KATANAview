// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState, type ReactNode } from 'react'
import { Segmented } from '../../ui/Segmented'
import { cnAmountText, formatValue } from '../format'
import {
  groupsOf,
  ladderAt,
  ladderCurve,
  ladderGroups,
  spanAt,
  type LadderCell,
  type LadderGroup,
  type ReplayStock,
} from '../ladder-replay-model'
import { useRelated } from './board-focus'
import { StockLogo } from './StockLogo'
import { ThemeIcon } from './ThemeIcon'
import { DayScrub } from './DayScrub'
import { clockOfMinute, clockOfPull, DAY } from './day-tape'
import { useFly } from './use-fly'
import { PulledNumber } from './PulledNumber'
import { ReplayButton } from './ReplayButton'
import { useReplay } from './use-replay'
import { useWholeRows } from './use-whole-rows'
import '../../styles/board-rotation.css'
import '../../styles/day-tape.css'
import '../../styles/ladder-replay.css'

// 「连板回放」（#3124）：一档一行，右边是封住的，左边是还没封住的；拖时间，封上的飞到右边，炸了的飞回左边。
// 搬自 XartLab/design-pipeline examples/a-share-board 的「盘中 · 连板梯队」，数换成涨停池与盘口异动的封、开时刻。
// 只在用户拖、点、重放的时候动，数据刷新直接换。

export type LadderReplayProps = {
  stocks: readonly ReplayStock[]
  /** 没有票时写的话：正在读、取不到、这一天没有。 */
  empty: ReactNode
  /** 哪一天（YYYY-MM-DD）与数据到哪一分钟。 */
  day: string
  end: number
  /** 有没有逐笔的封、开时刻（往日没有，还没读到时也算没有）。 */
  exact: boolean
  /** 逐笔时刻还在读。 */
  loading?: boolean
  /** 逐笔时刻没取到的原因。 */
  reason?: ReactNode
  group: LadderGroup
  onGroup?: (group: LadderGroup) => void
  /** 列不列首板。 */
  firsts: boolean
  onFirsts?: (firsts: boolean) => void
  onStock?: (code: string) => void
}

/** 画曲线的坐标：宽按分钟，高 100。 */
const CURVE_H = 100
/** 一共不到这么多只时，每张都写两行。 */
const ROOMY_MAX = 24
/** 题材超过几个才给「全部」。 */
const GROUPS_FEW = 4
/** 一档里没封住的先露几只，其余点开看：不然昨天的首板一多，今天的首板被挤到看不见。窄格两列四行，宽格两行。 */
const TRY_FEW = 8

export function LadderReplayView(props: LadderReplayProps) {
  const { t } = useLingui()
  const { stocks, end, group } = props
  const related = useRelated()
  const [at, setAt] = useState<number | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [allGroups, setAllGroups] = useState(false)
  const [openTiers, setOpenTiers] = useState<readonly number[]>([])
  const m = Math.min(at ?? end, end)
  const themed = useMemo(() => stocks.some((stock) => stock.topics.length > 0), [stocks])
  const by: LadderGroup = themed ? group : 'industry'
  const whole = useMemo(() => ladderAt(stocks, m, end), [stocks, m, end])
  const groups = useMemo(() => ladderGroups(whole, by), [whole, by])
  const mine = useMemo(
    () => (picked === null ? stocks : stocks.filter((stock) => groupsOf(stock, by).includes(picked))),
    [stocks, picked, by],
  )
  const moment = useMemo(() => (picked === null ? whole : ladderAt(mine, m, end)), [whole, mine, picked, m, end])
  const curve = useMemo(() => ladderCurve(mine, end), [mine, end])
  const tiers = useMemo(() => {
    const first = (cells: readonly LadderCell[]) => related.first(cells, (cell) => cell.stock.code)
    return (props.firsts ? moment.tiers : moment.tiers.filter((row) => row.tier > 1)).map((row) => ({
      ...row,
      sealed: first(row.sealed),
      trying: first(row.trying),
    }))
  }, [moment, props.firsts, related])
  const board = useFly<HTMLDivElement>(
    tiers
      .map((row) => [row.sealed, row.trying].map((cells) => cells.map((c) => c.stock.code).join()).join('/'))
      .join('|'),
    // 跟着最新一分钟走时 at 一直是 null：每分钟刷新直接换，不飞。
    `${at}·${picked}·${props.firsts}`,
  )
  const [scroll, below] = useWholeRows<HTMLDivElement>(
    '.kc-lr-cell, .kc-lr-rest, .kc-lr-rung > b',
    '.kc-lr-cell',
    tiers,
  )
  const [playing, setPlaying] = useReplay((ratio) => {
    setAt(ratio >= 1 ? null : Math.round(end * ratio))
    return ratio >= 1
  })
  const pull = (next: number | null) => {
    setPlaying(false)
    setAt(next)
  }

  if (stocks.length === 0) return <p className="kc-lr-empty">{props.empty}</p>

  const closed = end >= DAY
  const percent = (value: number) => formatValue(value, 'percent', { digits: 0, signed: false }).text
  // 票少（点了一个题材、只看连板）时每张都写两行，把地方用上。
  const roomy = tiers.reduce((sum, row) => sum + row.sealed.length + row.trying.length, 0) <= ROOMY_MAX
  const cell = (item: LadderCell) => {
    const { stock, state, since, opens } = item
    const days = spanAt(item)
    const clock = since === null ? '' : clockOfMinute(since)
    // 时刻前面那个字窄格里不写（底色和边已经分得出），只有字没有时刻的照写。
    const [tag, word] =
      state === 'sealed'
        ? opens > 0
          ? [t`回封`, clock]
          : [null, since === 0 && stock.auction ? t`竞价` : clock]
        : state === 'open'
          ? stock.vague
            ? [null, t`炸板`]
            : [t`炸`, clock]
          : [null, state === 'vague' ? t`炸过` : state === 'down' ? t`跌停` : null]
    const money = state === 'sealed' && m === end && stock.sealAmount !== null ? cnAmountText(stock.sealAmount) : null
    const change =
      state !== 'sealed' && state !== 'down' && m === end && stock.change !== null
        ? formatValue(stock.change, 'percent', { digits: 1, signed: true }).text
        : null
    const span = days && t`${days.days} 天 ${days.boards} 板`
    // 点着的那个题材每张都有，不重复写。
    const topics = stock.topics.length > 0 ? stock.topics.filter((topic) => topic !== picked) : [stock.industry]
    const opened = opens > 0 ? t`开板 ${opens} 次` : null
    // 连板封住的是一张两行的卡，别的一行。
    const card = roomy || (state === 'sealed' && stock.tier > 1)
    return (
      <button
        key={stock.code}
        type="button"
        {...related.mark(stock.code)}
        className="kc-lr-cell"
        data-fly={stock.code}
        data-state={state}
        data-card={card || undefined}
        title={[stock.name, span, topics.join(t`、`), opened, money && t`封单 ${money}`].filter(Boolean).join(' · ')}
        onClick={() => props.onStock?.(stock.code)}
      >
        <StockLogo symbol={stock.code}>
          <ThemeIcon name={stock.topics[0] ?? stock.industry} size={13} />
        </StockLogo>
        <span className="kc-lr-who">
          <b>{stock.name}</b>
          {!card && days && (
            <i>
              {days.days}/{days.boards}
            </i>
          )}
        </span>
        {word !== null && (
          <span className="kc-lr-word">
            {tag !== null && <small>{tag} </small>}
            {word}
          </span>
        )}
        {money !== null && <em>{money}</em>}
        {change !== null && (
          <em data-sign={stock.change! > 0 ? 'up' : stock.change! < 0 ? 'down' : undefined}>{change}</em>
        )}
        {card && (
          <span className="kc-lr-more">
            {[span, opened, ...topics].filter(Boolean).map((part) => (
              <span key={part}>{part}</span>
            ))}
          </span>
        )}
      </button>
    )
  }

  const peak = Math.max(1, ...curve.sealed, ...curve.open)
  const line = (counts: readonly number[]) =>
    counts
      .map(
        (n, x) =>
          `${x === 0 ? 'M' : 'H'}${x === 0 ? `0 ${CURVE_H - (n / peak) * CURVE_H}` : `${x}V${CURVE_H - (n / peak) * CURVE_H}`}`,
      )
      .join('')

  return (
    <div className="kc-lr" data-testid="ladder-replay">
      <div className="kc-br-bar">
        {themed && (
          <Segmented
            label={t`分组方式`}
            value={group}
            onValue={(value) => {
              setPicked(null)
              props.onGroup?.(value === 'industry' ? value : 'theme')
            }}
            options={[
              ['theme', t`题材`],
              ['industry', t`行业`],
            ]}
          />
        )}
        <button
          type="button"
          className="kc-lr-chip"
          aria-pressed={!props.firsts}
          onClick={() => props.onFirsts?.(!props.firsts)}
        >
          {t`只看连板`}
        </button>
        {below > 0 && <span className="kc-lr-below">{t`往下还有 ${below} 只`}</span>}
        <span className="kc-br-spacer" />
        <ReplayButton
          playing={playing}
          disabled={end === 0}
          onClick={() => {
            if (!playing) setAt(0)
            setPlaying(!playing)
          }}
        />
        <span className="kc-br-clock">{`${props.day.slice(5)} ${clockOfMinute(end)}`}</span>
      </div>

      <p className="kc-lr-say" data-moved={at !== null || undefined} data-testid="ladder-say">
        <b className="kc-lr-when">{m === end ? clockOfMinute(m) : clockOfPull(m)}</b>
        <span data-now="">
          {t`封住`}{' '}
          <strong data-sign="up">
            <PulledNumber text={String(moment.sealed)} value={moment.sealed} pulled={at !== null} />
          </strong>{' '}
          {t`只`}
        </span>
        {moment.vague === 0 && (
          <span data-now="">
            {t`炸板`}{' '}
            <strong data-sign="down">
              <PulledNumber text={String(moment.open)} value={moment.open} pulled={at !== null} />
            </strong>{' '}
            {t`只`}
          </span>
        )}
        {moment.vague > 0 && <span>{t`炸过板、当时是否封住不明的 ${moment.vague} 只`}</span>}
        {moment.rate !== null && (
          <span data-now="">
            {t`封板率`} <b>{percent(moment.rate)}</b>
          </span>
        )}
        {moment.again.from > 0 && (
          <span title={t`昨天涨停的个股里，今天又封住的只数`}>
            {t`昨天涨停晋级`} <b>{`${moment.again.done}/${moment.again.from}`}</b>
          </span>
        )}
        {moment.top && moment.top.tier > 1 && (
          <span className="kc-lr-top">
            {t`最高连板`} <b data-now="">{t`${moment.top.tier} 板`} </b>
            <b>{moment.top.names.slice(0, 2).join(t`、`)}</b>
            {moment.top.names.length > 2 && t`等 ${moment.top.names.length} 只`}
          </span>
        )}
        {m < end && moment.sealed > 0 && (
          <span className="kc-lr-held">
            {closed ? t`此刻封住的，收盘仍封住 ${moment.held} 只` : t`此刻封住的，现在仍封住 ${moment.held} 只`}
          </span>
        )}
      </p>

      <div className="kc-lr-topics">
        <div
          className="kc-lr-groups"
          role="group"
          aria-label={by === 'theme' ? t`题材` : t`行业`}
          data-all={allGroups || undefined}
          data-testid="ladder-groups"
        >
          {picked !== null && !groups.some((row) => row.name === picked) && (
            <button type="button" aria-pressed="true" onClick={() => setPicked(null)}>
              {picked} <b>0</b>
            </button>
          )}
          {groups.map((row) => (
            <button
              key={row.name}
              type="button"
              aria-pressed={row.name === picked}
              title={t`${row.name}：封住 ${row.sealed} 只，炸板 ${row.open} 只`}
              onClick={() => setPicked(row.name === picked ? null : row.name)}
            >
              {row.name} <b>{row.sealed}</b>
              {row.open > 0 && <i>{row.open}</i>}
            </button>
          ))}
        </div>
        {groups.length > GROUPS_FEW && (
          <button
            type="button"
            className="kc-lr-chip"
            aria-expanded={allGroups}
            onClick={() => setAllGroups(!allGroups)}
          >
            {allGroups ? t`收起` : t`全部 ${groups.length} 个`}
          </button>
        )}
      </div>

      <div className="kc-lr-scroll" ref={scroll}>
        <div className="kc-lr-head" aria-hidden="true">
          <span />
          <span>{t`未封住`}</span>
          <span>{t`已封住`}</span>
        </div>
        <div className="kc-lr-board" ref={board}>
          {tiers.map((row) => (
            <div key={row.tier} className="kc-lr-tier" data-tier={Math.min(row.tier, 3)}>
              <div className="kc-lr-rung">
                <b>{row.tier === 1 ? t`首板` : t`${row.tier} 板`}</b>
                {row.from === null ? (
                  <span>{t`${row.sealed.length} 只`}</span>
                ) : (
                  <>
                    <span>{`${row.sealed.length}/${row.from}`}</span>
                    <i title={t`${row.tier - 1} 进 ${row.tier}：${row.from} 只里晋级 ${row.sealed.length} 只`}>
                      <i style={{ width: `${(row.sealed.length / row.from) * 100}%` }} />
                    </i>
                  </>
                )}
              </div>
              <div className="kc-lr-side" data-side="try" data-open={openTiers.includes(row.tier) || undefined}>
                {/* 只在笔记本屏的矮格里出现（theme-focus.css）：没封住的先收着。 */}
                {row.trying.length > 0 && !openTiers.includes(row.tier) && (
                  <button
                    type="button"
                    className="kc-lr-rest kc-lr-fold"
                    aria-expanded={false}
                    onClick={() => setOpenTiers((tiers) => [...tiers, row.tier])}
                  >
                    {t`没封住 ${row.trying.length} 只`}
                  </button>
                )}
                {(openTiers.includes(row.tier) ? row.trying : row.trying.slice(0, TRY_FEW)).map(cell)}
                {row.trying.length > TRY_FEW && (
                  <button
                    type="button"
                    className="kc-lr-rest"
                    aria-expanded={openTiers.includes(row.tier)}
                    onClick={() =>
                      setOpenTiers((tiers) =>
                        tiers.includes(row.tier) ? tiers.filter((tier) => tier !== row.tier) : [...tiers, row.tier],
                      )
                    }
                  >
                    {openTiers.includes(row.tier) ? t`收起` : t`还有 ${row.trying.length - TRY_FEW} 只`}
                  </button>
                )}
              </div>
              <div className="kc-lr-side" data-side="sealed">
                {row.sealed.map(cell)}
              </div>
            </div>
          ))}
          {tiers.length === 0 && <p className="kc-lr-empty">{t`此刻还没有封住的个股`}</p>}
        </div>
      </div>

      <div className="kc-lr-time">
        <p className="kc-lr-key" aria-hidden="true">
          <span data-line="sealed">{t`封住`}</span>
          {props.exact && <span data-line="open">{t`炸板`}</span>}
        </p>
        <DayScrub label={t`选择时刻`} end={end} at={at} onAt={pull} />
        <svg viewBox={`0 0 ${DAY} ${CURVE_H}`} preserveAspectRatio="none" aria-hidden="true">
          <path className="kc-lr-area" d={`${line(curve.sealed)}V${CURVE_H}H0Z`} />
          <path data-line="sealed" d={line(curve.sealed)} />
          {props.exact && <path data-line="open" d={line(curve.open)} />}
        </svg>
      </div>
      {props.loading ? (
        <p className="kc-lr-note">{t`正在读取逐笔的封、开时刻`}</p>
      ) : (
        !props.exact && (
          <p className="kc-lr-note">
            {props.reason ?? t`这一天没有逐笔的封、开时刻`}
            {t`；炸过板的个股不知道中途哪几分钟打开，标为「炸过」，不计入封住`}
          </p>
        )
      )}
    </div>
  )
}
