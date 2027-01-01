// SPDX-License-Identifier: AGPL-3.0-only
import { BoardMark, MiniKline } from '@katana-ui/react/cn'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { boardOf } from '../cn-pieces'
import { formatValue } from '../format'
import type { FormulaHitRow } from '../formula-model'
import { formulaTexts } from '../formula-texts'
import { cnLabelsFor } from './cn-labels'
import { FormulaWhy } from './FormulaWhy'

// 选股结果的卡片视图（#2733）：照复盘吧选股卡片（一只一张：代码名称、价与涨跌、近 90 根日 K 加 MA5/10/20 与量柱、换手 / 成交额 / 流通市值 / 连板、起止日期，
// 84x.cn/xg 2026-12-06 看），我们多了命中的公式标签与「为什么命中」，日 K 的最后一根（命中那天）有底色标记。我们没有换手与流通市值（日线存档里没有股本），
// 换成量比与近 5 日涨幅。卡片按合并表同一个次序；一次画 CARD_PAGE 张，多的写「另有 N 只」点了再画，不悄悄截断。
// 点卡片联动品种（同点表格的一行），选中的那张描边。

/** 一次画几张卡片。依据：推导——卡片约 300 × 230，1600 宽的格子一行 4–5 张，48 张约十屏；再多点「显示更多」。 */
const CARD_PAGE = 48

export function FormulaResultCards({
  rows,
  selected,
  watch,
  onPick,
}: {
  rows: readonly FormulaHitRow[]
  selected: string | null
  watch: readonly string[]
  onPick: (row: FormulaHitRow) => void
}) {
  const { t, i18n } = useLingui()
  const labels = cnLabelsFor(i18n.locale)
  const [limit, setLimit] = useState(CARD_PAGE)
  const [open, setOpen] = useState<string | null>(null)
  const shown = rows.slice(0, limit)
  const pct = (value: number | null) => formatValue(value, 'percent', { signed: true }).text
  const tone = (value: number | null) => (value === null || value === 0 ? '' : value > 0 ? 'is-up' : 'is-down')
  return (
    <div className="kc-fs-cards-view">
      <ul className="kc-fs-cardgrid" aria-label={t`命中的票（卡片）`}>
        {shown.map((row) => (
          <li
            key={row.symbol}
            className="kc-fs-rcard"
            data-symbol={row.symbol}
            data-selected={selected === row.symbol || undefined}
          >
            <Button
              variant="ghost"
              className="kc-fs-rcard-main"
              aria-label={t`联动到 ${row.name}`}
              onClick={() => onPick(row)}
            >
              <span className="kc-fs-rcard-head">
                <span className="kc-fs-rcard-code">{row.code}</span>
                <span className="kc-fs-rcard-name" title={row.name}>
                  {row.name}
                </span>
                <BoardMark kind={boardOf(row.code, row.name)} labels={labels.board} />
                <span className="kc-fs-rcard-price">
                  {formatValue(row.last, 'number', { digits: 2, signed: false }).text}
                </span>
                <span className={`kc-fs-rcard-change ${tone(row.change)}`}>{pct(row.change)}</span>
              </span>
              <span className="kc-fs-rcard-legend" aria-hidden="true">
                <i className="is-ma5">MA5</i>
                <i className="is-ma10">MA10</i>
                <i className="is-ma20">MA20</i>
                {row.bars.length > 1 && (
                  <span className="kc-fs-rcard-range">
                    <span>{t`高 ${Math.max(...row.bars.map((bar) => bar.high)).toFixed(2)}`}</span>
                    <span>{t`低 ${Math.min(...row.bars.map((bar) => bar.low)).toFixed(2)}`}</span>
                  </span>
                )}
              </span>
              <span className="kc-fs-rcard-chart">
                <MiniKline
                  candles={row.bars}
                  movingAverages
                  volume
                  frame={{
                    width: 300,
                    height: 120,
                    hitIndex: row.bars.length - 1,
                    label: t`${row.name} 近 ${row.bars.length} 根日 K，最后一根是 ${row.endDate}（命中那天）`,
                    emptyText: '—',
                  }}
                />
              </span>
              <span className="kc-fs-rcard-stats">
                <span>{t`量比`}</span>
                <b>{formatValue(row.volumeRatio, 'number', { digits: 2, signed: false }).text}</b>
                <span>{t`成交额`}</span>
                <b>{formatValue(row.amount, 'cnAmount', { signed: false, cn: true }).text}</b>
                <span>{t`近 5 日`}</span>
                <b className={tone(row.change5)}>{pct(row.change5)}</b>
                <span>{t`连板`}</span>
                <b className={row.streak > 0 ? 'is-up' : ''}>{row.streak > 0 ? t`${row.streak} 板` : '—'}</b>
              </span>
              <span className="kc-fs-rcard-chips">
                {row.hits.map((id) => (
                  <span
                    key={id}
                    className={`kc-fs-chip${row.fresh.includes(id) ? ' is-fresh' : ''}${row.fresh.includes(id) && watch.includes(id) ? ' is-watched' : ''}`}
                    data-formula={id}
                  >
                    {formulaTexts(id).name}
                  </span>
                ))}
              </span>
            </Button>
            <span className="kc-fs-rcard-foot">
              <span>{row.barsFrom && t`${row.barsFrom} 至 ${row.endDate}`}</span>
              <Button
                variant="ghost"
                className="kc-fs-rcard-why"
                aria-expanded={open === row.symbol}
                onClick={() => setOpen(open === row.symbol ? null : row.symbol)}
              >
                {t`为什么命中`}
              </Button>
            </span>
            {open === row.symbol && <FormulaWhy row={row} watched={watch} />}
          </li>
        ))}
      </ul>
      {rows.length > shown.length && (
        <p className="kc-fs-more">
          <Button size="sm" onClick={() => setLimit(limit + CARD_PAGE)}>
            {t`再显示 ${Math.min(CARD_PAGE, rows.length - shown.length)} 只（另有 ${rows.length - shown.length} 只）`}
          </Button>
        </p>
      )}
    </div>
  )
}
