// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { z } from 'zod'
import { ReasonText } from '../ui/ReasonText'
import { useLibraryView } from './adapters/board-cell'
import { LadderBoardView } from './adapters/LadderBoardView'
import { LadderReplayView } from './adapters/LadderReplayView'
import { isUnavailable, plainText } from './format'
import type { AnalysisEnv } from './functions'
import { dayOf, ladderDay, ladderEnd, replayStocks } from './ladder-replay-model'
import { tableData } from './table-rows'

// 「连板回放」件（LadderReplay，#3124）的目录登记：ladder 绑 cn.ladder，broken 补首板炸了的，changes 给逐笔的封、开时刻，reasons 给题材。
// params 绑数据模型的 /params，件里的切换整个写回去（渲染器给 setParams）；点一只票写进联动组的品种。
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
      params: VALUE,
    })
    .strict(),
} satisfies ComponentApi

const asOfOf = (value: unknown): number | null => {
  const asOf = (value as { asOf?: unknown } | null | undefined)?.asOf
  return typeof asOf === 'number' && Number.isFinite(asOf) ? asOf : null
}

export function createLadderReplayComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(LadderReplayApi, ({ props }) => {
      const { t } = useLingui()
      const View = useLibraryView() ? LadderBoardView : LadderReplayView
      const params: Record<string, unknown> =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const write = (next: Record<string, unknown>) => {
        if (typeof setParams === 'function') (setParams as (value: unknown) => void)({ ...params, ...next })
      }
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
        <View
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
          day={day ?? ''}
          end={end}
          exact={exact}
          loading={props.changes === undefined}
          // 往日本来就没有逐笔的：写件自己那句，不写「只有哪天的」（读不出说的是哪张表）。
          reason={changes.reason && !gone ? <ReasonText reason={changes.reason} /> : undefined}
          group={plainText(params.group) === 'industry' ? 'industry' : 'theme'}
          onGroup={(group) => write({ group })}
          firsts={params.firsts !== false}
          onFirsts={(firsts) => write({ firsts })}
          onStock={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
  ]
}
