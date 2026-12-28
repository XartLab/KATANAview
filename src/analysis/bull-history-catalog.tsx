// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useMemo } from 'react'
import { z } from 'zod'
import { BullHistoryView } from './adapters/BullHistoryView'
import { parseBullParams, parseBullRows, parsePath } from './bull-history-model'
import type { AnalysisEnv } from './functions'
import { tableData } from './table-rows'

// 「历史牛股」件（BullHistory，#2990）的目录登记：rows 是 cn.bullHistory（窗口绑 /params/days），path 是 cn.bullPath（选中那只，绑 /params/pick），
// params 绑数据模型的 /params（窗口、年、月、题材、筛掉的标签、选中的票），件里的切换整个写回去（渲染器给 setParams，同 EmotionCurves）。
// 不绑联动品种（绑了 /symbol 的工具会被当成「要先选品种」）；点一行另外写联动组的品种。属性不写说明、不进给 Agent 的说明（BUILT_IN_ONLY）。

const VALUE = DynamicValueSchema

const BullHistoryApi = {
  name: 'BullHistory',
  schema: z
    .object({
      rows: VALUE,
      path: VALUE,
      params: VALUE,
    })
    .strict(),
} satisfies ComponentApi

/** 表来源里写的「不全」（存档还在回补、中间缺日）。 */
function incompleteOf(value: unknown): string | null {
  if (typeof value !== 'object' || value === null || !('source' in value)) return null
  const source = (value as { source?: { incomplete?: unknown } }).source
  return typeof source?.incomplete === 'string' ? source.incomplete : null
}

export function createBullHistoryComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(BullHistoryApi, ({ props }) => {
      const raw: Record<string, unknown> =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const params = parseBullParams(raw)
      const table = useMemo(() => tableData(props.rows), [props.rows])
      const rows = useMemo(() => parseBullRows(table.rows), [table.rows])
      const path = useMemo(() => tableData(props.path), [props.path])
      const points = useMemo(() => parsePath(path.rows), [path.rows])
      return (
        <BullHistoryView
          rows={rows}
          pending={props.rows === undefined}
          reason={table.reason}
          incomplete={incompleteOf(props.rows)}
          params={params}
          onParams={(patch) => {
            if (typeof setParams === 'function') (setParams as (next: unknown) => void)({ ...raw, ...patch })
          }}
          path={{ points, pending: params.pick !== '' && props.path === undefined, reason: path.reason }}
          onLink={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
  ]
}
