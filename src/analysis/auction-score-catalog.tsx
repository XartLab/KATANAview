// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicStringSchema, DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { parseAuctionRules } from '@katanaview/market/cn-auction-score'
import { useEffect, useMemo } from 'react'
import { z } from 'zod'
import { AuctionScoreView } from './adapters/AuctionScoreView'
import { auctionModel, minScoreParam, parseSaved, tierParam, viewParam } from './auction-score-model'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { TableLoading } from './views/TableLoading'

// 「竞价评分」件（AuctionScore，#2762）的目录登记：auction 是 cn.auction、base 是 cn.auctionBase 的表（都绑联动组的 /tradeDate）；
// rules（规则 JSON）、saved（另存的规则 JSON）、view（分组 / 按分）、tier（只看哪一档）、minScore（最低分）各绑 /params/<名字>，
// 件里改了经 set<名字> 写回（同 FormulaScreen：绑整个 /params 时子路径改了件收不到更新）。date 绑 /tradeDate，只用来判断「没选交易日」。
// 只给内置工具用，不写进 Agent 的说明（agent-guide.ts 的 BUILT_IN_ONLY）：Agent 要看竞价用 Table 配 query 就够。

const PARAM = DynamicStringSchema.optional()

const AuctionScoreApi = {
  name: 'AuctionScore',
  schema: z
    .object({
      auction: DynamicValueSchema,
      base: DynamicValueSchema,
      baseDate: PARAM,
      rules: PARAM,
      saved: PARAM,
      view: PARAM,
      tier: PARAM,
      minScore: PARAM,
      date: PARAM,
    })
    .strict(),
} satisfies ComponentApi

/** 绑到数据模型路径的属性，渲染器给一个 set<名字>（A2UI 的 generic-binder）；没有就是 undefined。 */
const setter = (props: object, name: string): ((value: string) => void) | undefined => {
  const set: unknown = (props as Record<string, unknown>)[name]
  return typeof set === 'function' ? (value: string) => (set as (value: string) => void)(value) : undefined
}

export function createAuctionScoreComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(AuctionScoreApi, ({ props }) => {
      const rulesText = plainText(props.rules)
      const rules = useMemo(() => parseAuctionRules(rulesText), [rulesText])
      const model = useMemo(() => auctionModel(props.auction, props.base, rules), [props.auction, props.base, rules])
      const saved = useMemo(() => parseSaved(plainText(props.saved)), [props.saved])
      const setRules = setter(props, 'setRules')
      const setSaved = setter(props, 'setSaved')
      const setBaseDate = setter(props, 'setBaseDate')
      const baseDate = plainText(props.baseDate)
      useEffect(() => {
        if (model.date !== null && model.date !== baseDate) setBaseDate?.(model.date)
      }, [model.date, baseDate, setBaseDate])
      return (
        <TableLoading
          // 基准日跟着竞价榜走，竞价榜取不到就不会去要基准：这时别一直转，写竞价榜的原因。
          pending={props.auction === undefined || (props.base === undefined && model.reason === null)}
          fetching={env.fetching}
          onRetry={env.retry}
        >
          <AuctionScoreView
            model={model}
            rules={rules}
            saved={saved}
            view={viewParam(plainText(props.view))}
            tier={tierParam(plainText(props.tier))}
            minScore={minScoreParam(plainText(props.minScore))}
            tradeDate={plainText(props.date)}
            onRules={setRules && ((next) => setRules(next === null ? '' : JSON.stringify(next)))}
            onSaved={setSaved && ((next) => setSaved(JSON.stringify(next)))}
            onView={setter(props, 'setView')}
            onTier={setter(props, 'setTier')}
            onMinScore={setter(props, 'setMinScore')}
            onLink={(symbol) => env.link('symbol', symbol)}
          />
        </TableLoading>
      )
    }),
  ]
}
