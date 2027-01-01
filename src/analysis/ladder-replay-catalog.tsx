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
import { isUnavailable } from './format'
import type { AnalysisEnv } from './functions'
import { dayOf, ladderDay, ladderEnd, replayStocks } from './ladder-replay-model'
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

export function createLadderReplayComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(LadderReplayApi, ({ props }) => {
      const { t } = useLingui()
      const ladder = useMemo(() => tableData(props.ladder), [props.ladder])
      const broken = useMemo(() => tableData(props.broken), [props.broken])
      const changes = useMemo(() => tableData(props.changes), [props.changes])
      const reasons = useMemo(() => tableData(props.reasons), [props.reasons])
      const asOf = asOfOf(props.ladder)
      const day = useMemo(() => ladderDay([...ladder.rows, ...broken.rows], asOf), [ladder, broken, asOf])
      const end = ladderEnd(day, asOf)
      const stocks = useMemo(
        () => replayStocks(ladder.rows, broken.rows, changes.rows, reasons.rows, day, end),
        [ladder, broken, changes, reasons, day, end],
      )
      const gone = isUnavailable(props.changes) && props.changes.absent === true
      const exact = changes.rows.some((row) => typeof row.time === 'number' && dayOf(row.time) === day)
      return (
        <LadderBoardView
          stocks={stocks}
          empty={
            props.ladder === undefined ? (
              t`正在读取`
            ) : ladder.reason ? (
              <ReasonText reason={ladder.reason} />
            ) : (
              t`这一天没有涨停`
            )
          }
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
      const { t } = useLingui()
      const ladder = useMemo(() => tableData(props.ladder), [props.ladder])
      const broken = useMemo(() => tableData(props.broken), [props.broken])
      const changes = useMemo(() => tableData(props.changes), [props.changes])
      const reasons = useMemo(() => tableData(props.reasons), [props.reasons])
      const asOf = asOfOf(props.ladder)
      const day = useMemo(() => ladderDay([...ladder.rows, ...broken.rows], asOf), [ladder, broken, asOf])
      const end = ladderEnd(day, asOf)
      const stocks = useMemo(
        () => replayStocks(ladder.rows, broken.rows, changes.rows, reasons.rows, day, end),
        [ladder, broken, changes, reasons, day, end],
      )
      const empty =
        props.ladder === undefined ? (
          t`正在读取`
        ) : ladder.reason ? (
          <ReasonText reason={ladder.reason} />
        ) : (
          t`这一天没有涨停`
        )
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
