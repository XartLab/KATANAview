// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton, Cluster, EmphasisProvider, Scrubber, Sparkline, Stack, Toggle } from '@katana-ui/react'
import { LimitLadder, type LadderItem } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { formatValue } from '../format'
import { ladderAt, ladderCurve, spanAt, type LadderCell, type ReplayStock } from '../ladder-replay-model'
import { useBoardStock, useRelated, useRelatedMarks } from './board-focus'
import { clockOfMinute, clockOfPull } from './day-tape'
import { fill } from './fill'

// 「连板回放」（#3124）的画法：组件库的 LimitLadder（一档一层）加 Scrubber（拖时刻）与 Sparkline（封住几只的走势）。
// 数与口径在 ladder-replay-model.ts。

export type LadderReplayProps = {
  stocks: readonly ReplayStock[]
  /** 没有票时写的话：正在读、取不到、这一天没有。 */
  empty: ReactNode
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
  const [failed, setFailed] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useRelatedMarks(root, '[role="option"]', (row) => row.dataset.code)
  const m = Math.min(at ?? end, end)
  const themed = useMemo(() => stocks.some((stock) => stock.topics.length > 0), [stocks])
  const moment = useMemo(() => ladderAt(stocks, m, end), [stocks, m, end])
  const curve = useMemo(() => ladderCurve(stocks, end), [stocks, end])

  if (stocks.length === 0) return <div>{props.empty}</div>

  const { tiers } = moment
  const missed = tiers.reduce((sum, row) => sum + row.trying.length, 0)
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
      <Stack gap="space-1" style={fill(0)} data-testid="ladder-replay">
        {/* 时刻跟钮排一行，跟「资金轮动」一样：省下的高给梯队。 */}
        <Cluster gap="space-2" style={{ flexWrap: 'nowrap' }}>
          <Toggle size="sm" pressed={failed} onPressedChange={setFailed}>
            {t`没封住 ${missed}`}
          </Toggle>
          <div style={{ flex: '1 1 0', minWidth: 0 }}>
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
        </Cluster>
        <Cluster gap="space-2" data-testid="ladder-say" data-moved={at !== null || undefined}>
          <b>{m === end ? clockOfMinute(m) : clockOfPull(m)}</b>
          <span>{t`封住 ${moment.sealed} 只`}</span>
          <span>{moment.vague > 0 ? t`炸过板、当时是否封住不明的 ${moment.vague} 只` : t`炸板 ${moment.open} 只`}</span>
          {moment.rate !== null && (
            <span>{t`封板率 ${formatValue(moment.rate, 'percent', { digits: 0, signed: false }).text}`}</span>
          )}
          {moment.again.from > 0 && <span>{t`昨天涨停晋级 ${moment.again.done}/${moment.again.from}`}</span>}
          {m < end && moment.sealed > 0 && <span>{t`现在仍封住 ${moment.held} 只`}</span>}
        </Cluster>
        <EmphasisProvider value="compact">
          <LimitLadder
            locale="zh-CN"
            levels={tiers.map((row) => ({
              board: row.tier,
              promoted: row.from === null ? undefined : [row.sealed.length, row.from],
              items: related.first([...row.sealed, ...(failed ? row.trying : [])], (cell) => cell.stock.code).map(item),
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
        <Sparkline label={t`封住只数的走势`} values={curve.sealed} tone="up" height={20} />
        {props.loading ? (
          <div>
            <Skeleton shape="inline" label={t`正在读取逐笔的封、开时刻`} />
          </div>
        ) : (
          !props.exact && <div>{props.reason ?? t`没有逐笔的封、开时刻，炸过板的标「炸过」`}</div>
        )}
      </Stack>
    </div>
  )
}
