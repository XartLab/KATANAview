// SPDX-License-Identifier: AGPL-3.0-only
import { Button, Skeleton, Cluster, EmphasisProvider, Scrubber, Sparkline } from '@katana-ui/react'
import { LimitLadder, type LadderItem } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { formatValue } from '../format'
import { ladderAt, ladderCurve, spanAt, type LadderCell, type ReplayStock } from '../ladder-replay-model'
import { useBoardStock, useRelated, useRelatedMarks } from './board-focus'
import { clockOfMinute, clockOfPull } from './day-tape'
import { fill, REST } from './fill'
import { LadderHero } from './LadderHero'
import type { StockSource } from './MainlineStock'

// 「连板回放」（#3124）的画法：组件库的 LimitLadder（一档一层）加 Scrubber（拖时刻）与 Sparkline（封住几只的走势）。
// 数与口径在 ladder-replay-model.ts。

export type LadderReplayProps = {
  stocks: readonly ReplayStock[]
  /** 没有票时写的话：正在读、取不到、这一天没有。 */
  empty: ReactNode
  /** 哪一天，和从哪里取这只票的分时；没有就不画主角那张图。 */
  day?: string | null
  source?: StockSource
  /** 数据到哪一分钟。 */
  end: number
  /** 有没有逐笔的封、开时刻（往日没有，还没读到时也算没有）。 */
  exact: boolean
  /** 逐笔时刻还在读。 */
  loading?: boolean
  /** 逐笔时刻没取到的原因。 */
  reason?: ReactNode
  onStock?: (code: string) => void
}

const STATUS = { sealed: 'sealed', open: 'broken', vague: 'priedOpen', down: 'down', wait: 'none' } as const

export function LadderBoardView(props: LadderReplayProps) {
  const { t } = useLingui()
  // 没有分组、「只看一个」和「连板」开关：有题材写题材、首板照常。
  // 看一个题材用顶上的题材条。
  const { stocks, end } = props
  const related = useRelated()
  const selected = useBoardStock()
  const [at, setAt] = useState<number | null>(null)
  // 只看哪一档；'missed' 是没封住的。null 是都看（没封住的收着，只写只数）。
  const [picked, setOnly] = useState<number | 'missed' | null>(null)
  const root = useRef<HTMLDivElement>(null)
  useRelatedMarks(root, '[role="option"]', (row) => row.dataset.code)
  const m = Math.min(at ?? end, end)
  const themed = useMemo(() => stocks.some((stock) => stock.topics.length > 0), [stocks])
  const moment = useMemo(() => ladderAt(stocks, m, end), [stocks, m, end])
  const curve = useMemo(() => ladderCurve(stocks, end), [stocks, end])

  if (stocks.length === 0) return <div>{props.empty}</div>

  const { tiers } = moment
  const missed = tiers.reduce((sum, row) => sum + row.trying.length, 0)
  const tabs = [
    ...tiers
      .filter((row) => row.sealed.length > 0)
      .slice(0, 4)
      .map((row) => ({ id: row.tier, name: row.tier > 1 ? t`${row.tier} 板` : t`首板`, count: row.sealed.length })),
    ...(missed > 0 ? [{ id: 'missed' as const, name: t`没封住`, count: missed }] : []),
  ]
  // 拖到那一档还没有票的时刻：钮没了，就当没选。
  const only = tabs.some(({ id }) => id === picked) ? picked : null
  const rows = (row: (typeof tiers)[number]) =>
    only === 'missed' ? row.trying : only === null || only === row.tier ? row.sealed : []
  const shown = tiers.filter((row) => only === null || rows(row).length > 0)
  // 主角：人选中的那只；没选，或选的不在这一天的涨停里，就是最高那一档的头一只。
  const cells = tiers.flatMap((row) => [...row.sealed, ...row.trying])
  const lead = cells.find((cell) => cell.stock.code === selected) ?? cells[0]
  const item = (cell: LadderCell): LadderItem => {
    const { stock, state, since, opens } = cell
    const days = spanAt(cell)
    // 往回拖时没有那一刻的涨幅与封单额，不拿现在的顶。
    const now = m === end
    return {
      code: stock.code,
      name: stock.name,
      note: days ? t`${days.days} 天 ${days.boards} 板` : undefined,
      change: now && stock.change !== null ? stock.change * 100 : Number.NaN,
      firstSeal: since === null ? undefined : since === 0 && stock.auction ? t`竞价` : clockOfMinute(since),
      sealAmount: state === 'sealed' && now ? (stock.sealAmount ?? undefined) : undefined,
      opens,
      industry: stock.topics.join(t`、`) || (stock.industry ?? undefined),
      status: STATUS[state],
    }
  }
  return (
    <div ref={root} className="kc-an-fill" style={{ ...fill(320), display: 'flex' }}>
      <div className="kc-lr" data-testid="ladder-replay">
        {lead && (
          <LadderHero
            cell={lead}
            day={props.day ?? null}
            m={m}
            end={end}
            source={props.source?.(lead.stock.code) ?? null}
          />
        )}
        <div className="kc-lr-tiers">
          {tabs.map(({ id, name, count }) => (
            <Button
              key={id}
              variant="ghost"
              aria-pressed={only === id}
              onClick={() => setOnly(only === id ? null : id)}
            >
              {name} <b>{count}</b>
            </Button>
          ))}
        </div>
        <div className="is-well is-list" style={REST}>
          <div className="kc-lr-time">
            <div className="kc-lr-curve">
              <Sparkline label={t`封住只数的走势`} values={curve.sealed} tone="up" height={22} showLast={false} />
            </div>
            <EmphasisProvider value="compact">
              <Scrubber
                label={t`选择时刻`}
                value={m}
                min={0}
                max={Math.max(1, end)}
                step={1}
                ticks={0}
                format={(value) => (value >= end ? t`${clockOfMinute(end)} 最新` : clockOfPull(value))}
                onValueChange={(next) => setAt(next >= end ? null : next)}
              />
            </EmphasisProvider>
          </div>
          <Cluster gap="space-2" data-testid="ladder-say" data-moved={at !== null || undefined}>
            <b>{m === end ? clockOfMinute(m) : clockOfPull(m)}</b>
            <span>{t`封住 ${moment.sealed} 只`}</span>
            <span>
              {moment.vague > 0 ? t`炸过板、当时是否封住不明的 ${moment.vague} 只` : t`炸板 ${moment.open} 只`}
            </span>
            {moment.rate !== null && (
              <span>{t`封板率 ${formatValue(moment.rate, 'percent', { digits: 0, signed: false }).text}`}</span>
            )}
            {moment.again.from > 0 && <span>{t`昨天涨停晋级 ${moment.again.done}/${moment.again.from}`}</span>}
            {m < end && moment.sealed > 0 && <span>{t`现在仍封住 ${moment.held} 只`}</span>}
          </Cluster>
          <EmphasisProvider value="compact">
            <LimitLadder
              locale="zh-CN"
              levels={shown.map((row) => ({
                board: row.tier,
                promoted: row.from === null ? undefined : [row.sealed.length, row.from],
                items: related.first(rows(row), (cell) => cell.stock.code).map(item),
              }))}
              selected={selected}
              onSelect={(row) => props.onStock?.(row.code)}
              labels={{
                board: t`板`,
                promoted: (done, total) => t`晋级 ${done}/${total}`,
                count: (n) => t`${n} 只`,
                status: { sealed: t`封住`, broken: t`炸板`, down: t`跌停`, none: t`未封`, priedOpen: t`炸过` },
                columns: {
                  name: t`名称`,
                  change: t`涨幅`,
                  firstSeal: t`时刻`,
                  sealAmount: t`封单`,
                  opens: t`开板`,
                  industry: themed ? t`题材` : t`行业`,
                },
                summary: { sealed: t`封住`, highest: t`最高板`, promoteRate: t`晋级率` },
                list: t`连板梯队`,
                empty: t`此刻还没有封住的个股`,
              }}
            />
          </EmphasisProvider>
          {props.loading ? (
            <div>
              <Skeleton shape="inline" label={t`正在读取逐笔的封、开时刻`} />
            </div>
          ) : (
            !props.exact && <div>{props.reason ?? t`没有逐笔的封、开时刻，炸过板的标「炸过」`}</div>
          )}
        </div>
      </div>
    </div>
  )
}
