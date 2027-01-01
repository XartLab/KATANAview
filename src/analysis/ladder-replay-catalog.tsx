// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { z } from 'zod'
import { ReasonText } from '../ui/ReasonText'
import { LadderBoardView } from './adapters/LadderBoardView'
import { MainlineView } from './adapters/MainlineView'
import { now as clockNow } from '../connections/clock'
import { useNow } from '../ui/use-now'
import { isUnavailable } from './format'
import type { AnalysisEnv } from './functions'
import { dayOf, ladderDay, ladderEnd, replayStocks, minuteOf } from './ladder-replay-model'
import { tableData } from './table-rows'

// 「连板回放」件（LadderReplay，#3124）的目录登记：ladder 绑 cn.ladder，broken 补首板炸了的，changes 给逐笔的封、开时刻，reasons 给题材。
// 点一只票写进联动组的品种。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件是内置工具用的。

const VALUE = DynamicValueSchema

const LadderReplayApi = {
  name: 'LadderReplay',
  schema: z
    .object({
      ladder: VALUE,
      broken: VALUE.optional(),
      changes: VALUE.optional(),
      reasons: VALUE.optional(),
      // 旧定义里带着（分组、列不列首板），收下不读。
      params: VALUE.optional(),
    })
    .strict(),
} satisfies ComponentApi

const MainlineApi = { name: 'Mainline', schema: LadderReplayApi.schema } satisfies ComponentApi

const asOfOf = (value: unknown): number | null => {
  const asOf = (value as { asOf?: unknown } | null | undefined)?.asOf
  return typeof asOf === 'number' && Number.isFinite(asOf) ? asOf : null
}

type ReplayProps = Partial<Record<'ladder' | 'broken' | 'changes' | 'reasons', unknown>>

/** 「连板回放」「主线」同一份数。涨停池没到、没取到，就一只票都不交出去：只剩炸板池会把封住的写成 0。 */
function useReplay(props: ReplayProps) {
  const { t } = useLingui()
  const ladder = useMemo(() => tableData(props.ladder), [props.ladder])
  const broken = useMemo(() => tableData(props.broken), [props.broken])
  const changes = useMemo(() => tableData(props.changes), [props.changes])
  const reasons = useMemo(() => tableData(props.reasons), [props.reasons])
  const asOf = asOfOf(props.ladder)
  const day = useMemo(() => ladderDay([...ladder.rows, ...broken.rows], asOf), [ladder, broken, asOf])
  // 今天的时间线最多走到此刻：午休停在 11:30，数没带时刻也不会画到收盘。
  const now = useNow(30_000, clockNow)
  const end = Math.min(ladderEnd(day, asOf), dayOf(now) === day ? minuteOf(now) : Infinity)
  const missing = ladder.rows.length === 0 && (props.ladder === undefined || Boolean(ladder.reason))
  const stocks = useMemo(
    () => (missing ? [] : replayStocks(ladder.rows, broken.rows, changes.rows, reasons.rows, day, end)),
    [missing, ladder, broken, changes, reasons, day, end],
  )
  const empty =
    props.ladder === undefined ? t`正在读取` : ladder.reason ? <ReasonText reason={ladder.reason} /> : t`这一天没有涨停`
  return { stocks, empty, day, end, changes }
}

export function createLadderReplayComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(LadderReplayApi, ({ props }) => {
      const { stocks, empty, day, end, changes } = useReplay(props)
      const gone = isUnavailable(props.changes) && props.changes.absent === true
      const exact = changes.rows.some((row) => typeof row.time === 'number' && dayOf(row.time) === day)
      return (
        <LadderBoardView
          stocks={stocks}
          empty={empty}
          // 换了一天是另一批票：拖着的那一刻从头来。
          key={day ?? ''}
          day={day}
          source={env.source}
          end={end}
          exact={exact}
          loading={props.changes === undefined}
          // 往日本来就没有逐笔的：写件自己那句，不写「只有哪天的」（读不出说的是哪张表）。
          reason={changes.reason && !gone ? <ReasonText reason={changes.reason} /> : undefined}
          onStock={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
    createComponentImplementation(MainlineApi, ({ props }) => {
      const { stocks, empty, day, end } = useReplay(props)
      return (
        <MainlineView
          key={day ?? ''}
          stocks={stocks}
          empty={empty}
          day={day}
          end={end}
          source={env.source}
          onStock={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
  ]
}
