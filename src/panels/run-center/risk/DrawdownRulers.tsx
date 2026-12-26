// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import type { EngineBudgetState } from '@katanaview/market/wire/engine-budget'
import { t } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useId, useState } from 'react'
import { formatTimeOrDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { Slider } from '../../../ui/Slider'
import { blindTexts, lineEffect, lineOwner, usedPct } from '../watch-model'
import {
  drawdownRulers,
  hitsAt,
  moveFor,
  reachesAfter,
  runsPastLine,
  usedAfter,
  type DrawdownRuler,
  type RulerLine,
} from './drawdown-ruler'
import { readRulerOpen, writeRulerOpen } from './ruler-open'
import './risk.css'

/** 总滑块两边各能推多少（百分数）；拖单条尺可以推得更远。2026-12-26 按草图定的。 */
const MOVE_RANGE = 10

const money = (value: string | number) => Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 })
const signed = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(2)}%`

/**
 * 离回撤线还有多远。默认一行：最近的一条加「假如一起涨跌」；展开才有滑杆和每个有线的实例一把尺（先碰线的在最上面）。
 * 展开与否记在本机。余量算不准的不当最近的，收起时也点名写出。
 */
export function DrawdownRulers({
  snapshot,
  budgets,
  current,
  now,
  selected,
  onSelect,
  initialMove = 0,
}: {
  snapshot: EngineSnapshot
  budgets: Readonly<Record<string, EngineBudgetState>>
  /** 快照是不是眼下的；不是就写明，不说「最先碰线」。 */
  current: boolean
  now: number
  selected: string | null
  /** 点名字：列表、时间带一起换到这个实例。 */
  onSelect: (id: string) => void
  /** 滑杆一开始在哪（百分数）；测试用，界面里总是 0。 */
  initialMove?: number
}) {
  const { t } = useLingui()
  const [move, setMove] = useState(initialMove)
  const [open, setOpen] = useState(readRulerOpen)
  const body = useId()
  const rulers = drawdownRulers(snapshot, budgets, now)
  if (rulers.length === 0) return null
  const lined = rulers.filter((row) => row.state !== 'no-line' && row.state !== 'not-given')
  const names = (state: DrawdownRuler['state']) =>
    rulers
      .filter((row) => row.state === state)
      .map((row) => row.id)
      .join(t`、`)
  const unset = names('no-line')
  const silent = names('not-given')
  const hit = lined
    .filter((row) => row.state === 'tripped')
    .map((row) => row.id)
    .join(t`、`)
  const loose = lined
    .filter(runsPastLine)
    .map((row) => row.id)
    .join(t`、`)
  // 有持仓却没设线：风险不比有线的轻，收起时也点名。
  const bare = rulers
    .filter((row) => (row.state === 'no-line' || row.state === 'not-given') && row.legs.length > 0)
    .map((row) => row.id)
    .join(t`、`)
  const near = lined.find((row) => row.state !== 'tripped' && row.breachPct !== null)
  // 有线但眼下算不准、算不出的：不跟别人比远近。
  const unsure = lined
    .filter(
      (row) => row.state === 'unknown' || (row.state === 'line' && (row.blind.length > 0 || row.exposure === null)),
    )
    .map((row) => row.id)
    .join(t`、`)
  // 余量算不准、没设线的持仓：滑杆算不了它们，摘要不能说没有碰线。
  const doubtful = [unsure, bare].filter(Boolean).join(t`、`)
  const amount = near?.line ? `${money(near.line.remaining)}${near.line.currency ? ` ${near.line.currency}` : ''}` : ''
  const movable = lined.some((row) => row.state === 'line' && row.blind.length === 0 && row.exposure)
  const hits = movable && move !== 0 ? hitsAt(rulers, move) : null
  const toggle = () => {
    writeRulerOpen(!open)
    setOpen(!open)
  }
  return (
    <section className={`kc-ruler${current ? '' : ' is-stale'}`} aria-label={t`离回撤线还有多远`}>
      <div className="kc-ruler-line">
        <p className="kc-ruler-near">
          <span className="kc-ruler-tag">{t`离回撤线`}</span>
          {!current && <span>{t`数据旧了，最后一帧：`}</span>}
          {lined.length === 0 && <span>{t`${rulers.length} 个策略没设回撤线`}</span>}
          {hit && <span className="kc-ruler-hit">{t`${hit} 已经碰线`}</span>}
          {loose && <span className="kc-ruler-hit">{t`${loose} 还没停下，仍可能下单`}</span>}
          {near?.line ? (
            <span>
              {current
                ? t`最近：${near.id}，还差 ${amount}，${breachText(near)}`
                : t`${near.id}，还差 ${amount}，${breachText(near)}`}
            </span>
          ) : !hit && !unsure && !bare && lined.length > 0 ? (
            <span>{t`没有会碰线的持仓`}</span>
          ) : null}
          {bare && <span className="kc-ruler-unsure">{t`没设线：${bare}`}</span>}
          {unsure && <span className="kc-ruler-unsure">{t`余量算不准：${unsure}`}</span>}
        </p>
        <Button size="sm" aria-expanded={open} aria-controls={body} onClick={toggle}>
          {movable ? t`假如一起涨跌` : lined.length > 0 ? t`各策略的线` : t`看名单`}
        </Button>
      </div>
      {open && (
        <div id={body} className="kc-ruler-body">
          {movable && (
            <div className="kc-ruler-move">
              <span>{t`假如持仓一起涨跌`}</span>
              <Slider
                plain
                label={t`假如持仓一起涨跌百分之几`}
                min={-MOVE_RANGE}
                max={MOVE_RANGE}
                step={0.1}
                value={Math.min(MOVE_RANGE, Math.max(-MOVE_RANGE, move))}
                onValue={setMove}
              />
              <output>{signed(move)}</output>
              <Button size="sm" disabled={move === 0} onClick={() => setMove(0)}>{t`归零`}</Button>
            </div>
          )}
          {hits && (
            <p className={`kc-ruler-detail${hits.length > 0 ? ' is-hit' : ''}`} role="status">
              {hits.length > 0
                ? t`${signed(move)} 时会碰线：${hits.join(t`、`)}`
                : doubtful
                  ? t`${signed(move)} 时，算得准的里没有碰线`
                  : t`${signed(move)} 时，没有策略碰线`}
              {doubtful && t`；${doubtful} 算不准`}
            </p>
          )}
          {lined.map((row) => (
            <Ruler
              key={row.id}
              row={row}
              move={move}
              onMove={setMove}
              now={now}
              selected={row.id === selected}
              onSelect={onSelect}
            />
          ))}
          {unset && <p className="kc-ruler-foot">{t`没设回撤线：${unset}`}</p>}
          {silent && <p className="kc-ruler-foot">{t`没设回撤线，引擎也没报它自己的：${silent}`}</p>}
          {movable && (
            <p className="kc-ruler-foot">
              <Trans>碰线的涨跌幅按现在的净持仓算，所有持仓同一个幅度，不含手续费和资金费。</Trans>
            </p>
          )}
        </div>
      )}
    </section>
  )
}

/** 价格再走多少会碰线；说不出的写为什么。 */
function BreachText({ row }: { row: DrawdownRuler }) {
  const { t } = useLingui()
  if (row.state === 'tripped') {
    if (row.trippedBy === 'engine') return t`碰过线，只许减仓，解锁才恢复`
    if (row.halted) return t`碰过线，已暂停`
    return row.watched ? t`碰过线，叫它暂停了，引擎还没停下，仍可能下单` : t`碰过线`
  }
  if (row.blind.length > 0) return t`余量算不准：${blindTexts(row)}`
  if (row.legs.length === 0) return t`空仓，价格怎么走都不碰线`
  if (row.unreachable) return t`跌到 0 也碰不到线`
  if (row.exposure === null) return t`持仓不是 U 本位，或缺合约乘数，算不出还能走多少`
  if (row.breachPct === null) return t`多空抵平，一起涨跌不碰线`
  return breachText(row)
}

/** 「再跌 3.10% 碰线」。只给 breachPct 有数的用。 */
function breachText({ breachPct }: DrawdownRuler): string {
  const pct = Math.abs(breachPct ?? 0).toFixed(2)
  return (breachPct ?? 0) < 0 ? t`再跌 ${pct}% 碰线` : t`再涨 ${pct}% 碰线`
}

/** sure 是 false：数算不准，只写引擎或服务给的已用多少，不写还差多少。 */
function LineText({ line, sure }: { line: RulerLine; sure: boolean }) {
  const { t } = useLingui()
  const unit = line.currency ? ` ${line.currency}` : ''
  const used = t`已用 ${money(line.used)} / ${money(line.stop)}${unit}（${usedPct(line)}%）`
  return sure ? t`${used}，还差 ${money(line.remaining)}` : used
}

function Ruler({
  row,
  move,
  onMove,
  now,
  selected,
  onSelect,
}: {
  row: DrawdownRuler
  move: number
  onMove: (move: number) => void
  now: number
  selected: boolean
  onSelect: (id: string) => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const { line, other } = row
  const stop = Number(line?.stop ?? 0)
  const used = line ? usedAfter(row, move) : 0
  const sure = row.blind.length === 0
  const draggable = row.state === 'line' && sure && !!row.exposure
  return (
    <div className={`kc-ruler-row${row.state === 'tripped' || (line && reachesAfter(row, move)) ? ' is-hit' : ''}`}>
      <div className="kc-ruler-head">
        <Button size="sm" variant="ghost" aria-pressed={selected} onClick={() => onSelect(row.id)}>
          {row.id}
        </Button>
        {line && sure && row.state !== 'tripped' && (
          <span>{t`还差 ${money(line.remaining)}${line.currency ? ` ${line.currency}` : ''}`}</span>
        )}
        <span className="kc-ruler-breach">
          <BreachText row={row} />
        </span>
      </div>
      {line && stop > 0 && (
        <div className="kc-ruler-bar">
          <Slider
            plain
            label={t`${row.id} 的回撤`}
            min={0}
            max={stop}
            step={stop / 500}
            value={Math.min(stop, used)}
            disabled={!draggable}
            onValue={(value) => {
              const next = moveFor(row, value)
              if (next !== null) onMove(next)
            }}
          />
          <i
            className="kc-ruler-now"
            title={t`现在`}
            style={{ insetInlineStart: `${Math.min(100, (Number(line.used) / stop) * 100)}%` }}
          />
        </div>
      )}
      {line && move !== 0 && draggable && (
        <p className="kc-ruler-detail kc-ruler-guess">
          {reachesAfter(row, move)
            ? t`${signed(move)} 时碰线，回撤 ${money(used)}`
            : t`${signed(move)} 时回撤 ${money(used)}，还差 ${money(stop - used)}`}
        </p>
      )}
      <details className="kc-ruler-more">
        <summary>{t`怎么算的`}</summary>
        {[line, other].map(
          (item) =>
            item && (
              <p key={item.by} className="kc-ruler-detail">
                <LineText line={item} sure={sure} />
                <span>{t`${lineOwner(item.by)}，${lineEffect(item.by)}`}</span>
              </p>
            ),
        )}
        {row.state !== 'unknown' && row.why && <p className="kc-ruler-detail">{row.why}</p>}
        {row.breachPct !== null && line && (
          <p className="kc-ruler-detail">
            {t`碰线幅度 ${Math.abs(row.breachPct).toFixed(2)}% = 还差 ${money(line.remaining)} ÷ 净持仓价值 ${money(Math.abs(row.exposure ?? 0))}`}
          </p>
        )}
        {row.legs.length > 0 && (
          <p className="kc-ruler-detail">
            {row.legs.map((leg) => (
              <span key={`${leg.instrumentId}:${leg.long}`}>
                {leg.instrumentId} {leg.long ? t`多` : t`空`} {leg.price === null ? t`没有价格` : money(leg.price)}
                {leg.priceTs !== null && t`（${formatTimeOrDateTime(leg.priceTs, now, zone)} 的价）`}{' '}
                {leg.stop === null
                  ? t`场上没有止损单`
                  : !leg.stop.confirmed
                    ? t`止损已发出，等交易所确认`
                    : leg.stop.price === null
                      ? t`止损单挂在场上`
                      : leg.stop.distancePct === null
                        ? t`场上止损 ${money(leg.stop.price)}`
                        : t`场上止损 ${money(leg.stop.price)}，离现价 ${leg.stop.distancePct}%`}
              </span>
            ))}
            {row.placesStop === false && <span>{t`策略不挂止损单`}</span>}
            <span>{t`杠杆引擎没给`}</span>
          </p>
        )}
      </details>
    </div>
  )
}
