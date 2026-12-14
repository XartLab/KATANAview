// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicStringSchema, DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useMemo } from 'react'
import { z } from 'zod'
import { FormulaScreenView } from './adapters/FormulaScreenView'
import { plainText } from './format'
import { formulaList, formulaSettings, type FormulaSort } from './formula-model'
import type { AnalysisEnv } from './functions'
import { tableData } from './table-rows'
import { TableLoading } from './views/TableLoading'

// 「选股公式」件（FormulaScreen，#2733）的目录登记：hits 是 cn.formulaHits、counts 是 cn.formulaCounts 的表；
// hidden（策略池里拿掉的）、watch（盯着的）、focus（左栏选的那条）、settings（本机阈值 JSON）、display（表格 / 卡片）、sort（排序）各绑 /params/<名字>，
// date 绑联动组的 /tradeDate（交易日步进经 env.link 写回联动组），件里改了经 set<名字> 写回
// （同 RpsBoard：绑整个 /params 时子路径改了件收不到更新）。点一行把品种写进联动组。
// 只给内置工具用，不写进 Agent 的说明（agent-guide.ts 的 BUILT_IN_ONLY）：Agent 要看命中用 Table 配 query 就够。

const PARAM = DynamicStringSchema.optional()

const FormulaScreenApi = {
  name: 'FormulaScreen',
  schema: z
    .object({
      hits: DynamicValueSchema,
      counts: DynamicValueSchema,
      hidden: PARAM,
      watch: PARAM,
      focus: PARAM,
      settings: PARAM,
      display: PARAM,
      sort: PARAM,
      date: PARAM,
    })
    .strict(),
} satisfies ComponentApi

/** 绑到数据模型路径的属性，渲染器给一个 set<名字>（A2UI 的 generic-binder）；没有就是 undefined。 */
const setter = (props: object, name: string): ((value: string) => void) | undefined => {
  const set: unknown = (props as Record<string, unknown>)[name]
  return typeof set === 'function' ? (value: string) => (set as (value: string) => void)(value) : undefined
}

const SORTS: readonly FormulaSort[] = ['hits', 'change', 'volumeRatio', 'change5', 'amount']
const sortOf = (value: unknown): FormulaSort =>
  SORTS.includes(plainText(value) as FormulaSort) ? (plainText(value) as FormulaSort) : 'hits'

export function createFormulaComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(FormulaScreenApi, ({ props }) => {
      const hits = useMemo(() => tableData(props.hits), [props.hits])
      const counts = useMemo(() => tableData(props.counts), [props.counts])
      const hidden = useMemo(() => formulaList(props.hidden), [props.hidden])
      const watch = useMemo(() => formulaList(props.watch), [props.watch])
      const settings = useMemo(() => formulaSettings(props.settings), [props.settings])
      const focus = formulaList(props.focus)[0] ?? null
      return (
        <TableLoading
          pending={props.hits === undefined || props.counts === undefined}
          fetching={env.fetching}
          onRetry={env.retry}
        >
          <FormulaScreenView
            hits={hits}
            counts={counts}
            hidden={hidden}
            watch={watch}
            focus={focus}
            settings={settings}
            onHidden={setter(props, 'setHidden')}
            onWatch={setter(props, 'setWatch')}
            onFocus={setter(props, 'setFocus')}
            onSettings={setter(props, 'setSettings')}
            view={plainText(props.display) === 'cards' ? 'cards' : 'table'}
            sort={sortOf(props.sort)}
            date={plainText(props.date)}
            onView={setter(props, 'setDisplay')}
            onSort={setter(props, 'setSort')}
            onDate={(value) => env.link('tradeDate', value)}
            onLink={(symbol) => env.link('symbol', plainText(symbol))}
            actions={env.rowActions}
          />
        </TableLoading>
      )
    }),
  ]
}
