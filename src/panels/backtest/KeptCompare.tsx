// SPDX-License-Identifier: AGPL-3.0-only
import { frameLabel, parseFrame } from '@katanaview/market/frames'
import { useLingui } from '@lingui/react/macro'
import { useState, type ReactNode } from 'react'
import { textOf } from '../../i18n/text'
import { formatDate, formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { percent, signed } from '../kit/number-text'
import { useCostText } from '../kit/order/use-cost-text'
import { CompareCurves } from './CompareCurves'
import { differences, type Difference, type KeptRun } from './kept-model'
import { LeverageText, useRuinText } from './LeverageText'
import { dropRun, useKeptRuns } from './kept-store'

/** 一次叠几条：再多曲线分不清，窄栏也排不下。 */
const MAX_LINES = 3
const LETTERS = ['A', 'B', 'C']

/** 几次回测并排：勾两三份，叠净值，逐项并列；区间、成本这些不一样的标出来。 */
export function KeptCompare({ current }: { current: KeptRun | null }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const costText = useCostText()
  const kept = useKeptRuns()
  const list = [...(current ? [current] : []), ...[...kept].reverse().filter(({ id }) => id !== current?.id)]
  // 没动过勾选时看图上这份和最近存的；图上换了一份，跟着换。
  const [picked, setPicked] = useState<{ now: boolean; ids: readonly string[] } | null>(null)
  const on = (run: KeptRun, at: number) =>
    picked === null ? at < MAX_LINES : run === current ? picked.now : picked.ids.includes(run.id)
  const shown = list.filter(on).slice(0, MAX_LINES)
  const toggle = (run: KeptRun, checked: boolean) => {
    const next = checked ? [...shown, run] : shown.filter((item) => item !== run)
    setPicked({
      now: current !== null && next.includes(current),
      ids: next.filter((item) => item !== current).map(({ id }) => id),
    })
  }
  const differs = differences(shown)
  const nameOf: Record<Difference, string> = {
    symbol: t`品种`,
    span: t`区间`,
    costs: t`成本`,
    capital: t`本金`,
    exits: t`离场规则`,
    leverage: t`杠杆`,
  }
  const ruinText = useRuinText()
  const day = (time: number) => formatDate(time, zone)
  const exitText = ({ exits }: KeptRun) =>
    [
      exits.stopLossPercent !== null && t`止损 ${exits.stopLossPercent}%`,
      exits.takeProfitPercent !== null && t`止盈 ${exits.takeProfitPercent}%`,
      exits.maxHoldDays !== null && t`最长拿 ${exits.maxHoldDays} 天`,
    ]
      .filter(Boolean)
      .join(' · ') || t`只按信号`
  const feeText = ({ costs, ashare }: KeptRun) =>
    typeof costs?.commission === 'number' && !ashare ? t`手续费 ${costs.commission}%` : ''
  const frameText = (id: string | null) => {
    const frame = id === null ? null : parseFrame(id)
    return frame ? textOf(frameLabel(frame)) : ''
  }
  const rows: { id: string; label: string; from?: Difference; text: (run: KeptRun) => ReactNode }[] = [
    { id: 'rate', label: t`收益率`, text: ({ figures }) => <b>{percent(figures.returnRate)}</b> },
    { id: 'profit', label: t`净盈亏`, text: ({ figures }) => signed(figures.profit) },
    { id: 'dd', label: t`最大回撤`, text: ({ figures }) => percent(figures.drawdownRate) },
    {
      id: 'leverage',
      label: t`杠杆`,
      from: 'leverage',
      text: ({ figures }) => (figures.leverage ? <LeverageText leverage={figures.leverage} /> : '—'),
    },
    ...(shown.some(({ figures }) => figures.ruinedAt !== null)
      ? [{ id: 'ruined', label: t`亏光`, text: ({ figures }: KeptRun) => ruinText(figures) ?? '—' }]
      : []),
    { id: 'trades', label: t`平仓笔数`, text: ({ figures }) => figures.trades },
    {
      id: 'avg',
      label: t`每笔平均`,
      text: ({ figures }) => (figures.avgTrade === null ? '—' : signed(figures.avgTrade)),
    },
    {
      id: 'costs',
      label: t`成本`,
      from: 'costs',
      text: ({ costs, ashare, fundingShort }) => (costs ? costText(costs, { ashare, fundingShort }).text : '—'),
    },
    {
      id: 'span',
      label: t`区间`,
      from: 'span',
      text: ({ timeframe, figures: { from, to, bars } }) => (
        <span title={t`${formatDateTime(from, zone)} 至 ${formatDateTime(to, zone)}`}>
          {t`${frameText(timeframe)} · ${day(from)} 至 ${day(to)} · ${bars} 根`}
        </span>
      ),
    },
    ...(differs.includes('symbol')
      ? [{ id: 'symbol', label: t`品种`, from: 'symbol' as const, text: (run: KeptRun) => run.symbol }]
      : []),
    ...(differs.includes('capital')
      ? [{ id: 'capital', label: t`本金`, from: 'capital' as const, text: (run: KeptRun) => run.capital }]
      : []),
    ...(differs.includes('exits') ? [{ id: 'exits', label: t`离场规则`, from: 'exits' as const, text: exitText }] : []),
  ]
  return (
    <div className="kc-opt" data-testid="kept-compare">
      <div className="kc-bt-kept" role="group" aria-label={t`比哪几份`}>
        {list.map((run) => (
          <div key={run === current ? 'now' : run.id} className="kc-bt-kept-row">
            <Checkbox
              checked={shown.includes(run)}
              disabled={!shown.includes(run) && shown.length >= MAX_LINES}
              onChange={(checked) => toggle(run, checked)}
            >
              {shown.length > 1 && shown.includes(run) && <b>{LETTERS[shown.indexOf(run)]} </b>}
              {run === current && <b>{t`图上这份`} </b>}
              {run.title}
              <span className="kc-backtest-note">
                {' '}
                {[
                  run.params,
                  feeText(run),
                  `${frameText(run.timeframe)} ${day(run.figures.from)} → ${day(run.figures.to)}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </Checkbox>
            <span className="kc-backtest-summary">{percent(run.figures.returnRate)}</span>
            {kept.some(({ id }) => id === run.id) && (
              <Button
                size="sm"
                variant="link"
                aria-label={t`删掉存的 ${run.title} ${run.params}`}
                onClick={() => dropRun(run.id)}
              >{t`删掉`}</Button>
            )}
          </div>
        ))}
      </div>
      {list.length === 0 && <p className="kc-backtest-note">{t`还没有能比的回测。`}</p>}
      {kept.length === 0 && (
        <p className="kc-backtest-note">{t`点「存下来比」留住这次结果，改完参数或脚本再跑，回这里并排看。`}</p>
      )}
      {shown.length > 1 && differs.length > 0 && (
        <p className="kc-bt-verdict" role="status" data-testid="kept-differs">
          {t`${differs.map((key) => nameOf[key]).join('、')}不一样，收益不能直接比。`}
        </p>
      )}
      {shown.length > 0 && (
        <>
          <CompareCurves
            label={t`几份回测的净值曲线`}
            lines={shown.map((run, at) => ({ id: run.id, name: labelOf(run, at), points: run.curve }))}
          />
          <div
            className="kc-bt-sides"
            role="table"
            aria-label={t`几份回测并排`}
            style={{ gridTemplateColumns: `max-content repeat(${shown.length}, minmax(0, 1fr))` }}
          >
            <div role="row">
              <span role="columnheader" />
              {shown.map((run, at) => (
                <span key={run.id} role="columnheader" title={`${run.title} ${run.params}`}>
                  <i className={`kc-eq-key-line kc-bt-line-${at + 1}`} /> {labelOf(run, at)}
                </span>
              ))}
            </div>
            {rows.map((row) => (
              <div key={row.id} role="row" data-row={row.id} data-differs={row.from && differs.includes(row.from)}>
                <span role="rowheader">
                  {row.label}
                  {row.from && differs.includes(row.from) && ` · ${t`不同`}`}
                </span>
                {shown.map((run) => (
                  <span key={run.id} role="cell">
                    {row.text(run)}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )

  function labelOf(run: KeptRun, at: number) {
    const name = run === current ? t`图上这份` : run.params || run.title
    return shown.length > 1 ? `${LETTERS[at]} ${name}` : name
  }
}
