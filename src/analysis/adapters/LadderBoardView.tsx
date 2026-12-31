// SPDX-License-Identifier: AGPL-3.0-only
import { Cluster, EmphasisProvider, Scrubber, Sparkline, Stack, Toggle } from '@katana-ui/react'
import { LimitLadder, type LadderItem } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useRef, useState } from 'react'
import { SearchSelect } from '../../ui/SearchSelect'
import { Segmented } from '../../ui/Segmented'
import { formatValue } from '../format'
import {
  groupsOf,
  ladderAt,
  ladderCurve,
  ladderGroups,
  spanAt,
  type LadderCell,
  type LadderGroup,
} from '../ladder-replay-model'
import { useBoardStock, useRelated, useRelatedMarks } from './board-focus'
import { clockOfMinute, clockOfPull } from './day-tape'
import { fill } from './fill'
import type { LadderReplayProps } from './LadderReplayView'
import { ReplayButton } from './ReplayButton'
import { useReplay } from './use-replay'

// 「连板回放」在看盘「盘中」的画法：组件库的 LimitLadder（一档一层）加 Scrubber（拖时刻）与 Sparkline（封住几只的走势）。
// 数、口径、分组跟 LadderReplayView 一样，都在 ladder-replay-model.ts。

/** 下拉里「全部」那一项。 */
const ALL = ''

const STATUS = { sealed: 'sealed', open: 'broken', vague: 'priedOpen', down: 'down', wait: 'none' } as const

export function LadderBoardView(props: LadderReplayProps) {
  const { t } = useLingui()
  const { stocks, end, group } = props
  const related = useRelated()
  const selected = useBoardStock()
  const [at, setAt] = useState<number | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useRelatedMarks(root, '[role="option"]', (row) => row.dataset.code)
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
  const [playing, setPlaying] = useReplay((ratio) => {
    setAt(ratio >= 1 ? null : Math.round(end * ratio))
    return ratio >= 1
  })

  if (stocks.length === 0) return <div>{props.empty}</div>

  const tiers = props.firsts ? moment.tiers : moment.tiers.filter((row) => row.tier > 1)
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
        <Cluster gap="space-1">
          {themed && (
            <Segmented
              size="sm"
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
          <SearchSelect
            width={100}
            label={by === 'theme' ? t`只看一个题材` : t`只看一个行业`}
            value={picked ?? ALL}
            options={[
              { id: ALL, text: by === 'theme' ? t`全部题材` : t`全部行业` },
              ...groups.map((row) => ({ id: row.name, text: `${row.name} ${row.sealed}` })),
            ]}
            placeholder={t`全部`}
            searchPlaceholder={t`搜索`}
            empty={t`没有匹配的`}
            onValue={(value) => setPicked(value === ALL ? null : value)}
          />
          <Toggle
            size="sm"
            pressed={!props.firsts}
            title={t`不看首板`}
            onPressedChange={(only) => props.onFirsts?.(!only)}
          >
            {t`连板`}
          </Toggle>
          <Toggle size="sm" pressed={failed} onPressedChange={setFailed}>
            {t`没封住 ${missed}`}
          </Toggle>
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
              summary: { sealed: props.firsts ? t`封住` : t`连板封住`, highest: t`最高板`, promoteRate: t`晋级率` },
              list: t`连板梯队`,
              empty: t`此刻还没有封住的个股`,
            }}
          />
        </EmphasisProvider>
        <Sparkline label={t`封住只数的走势`} values={curve.sealed} tone="up" height={20} />
        <Cluster gap="space-1" style={{ flexWrap: 'nowrap' }}>
          <ReplayButton
            playing={playing}
            disabled={end === 0}
            onClick={() => {
              if (!playing) setAt(0)
              setPlaying(!playing)
            }}
          />
          <div style={{ flex: '1 1 0', minWidth: 0 }}>
            <Scrubber
              label={t`选择时刻`}
              value={m}
              min={0}
              max={Math.max(1, end)}
              step={1}
              ticks={0}
              format={(value) => (value >= end ? t`${clockOfMinute(end)} 最新` : clockOfPull(value))}
              onValueChange={(next) => {
                setPlaying(false)
                setAt(next >= end ? null : next)
              }}
            />
          </div>
        </Cluster>
        {props.loading ? (
          <div>{t`正在读取逐笔的封、开时刻`}</div>
        ) : (
          !props.exact && <div>{props.reason ?? t`没有逐笔的封、开时刻，炸过板的标「炸过」`}</div>
        )}
      </Stack>
    </div>
  )
}
