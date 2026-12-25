// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useMemo } from 'react'
import { z } from 'zod'
import { TerrainView } from './adapters/TerrainView'
import type { AnalysisEnv } from './functions'
import { tableData } from './table-rows'
import { terrainMatrix } from './terrain-model'
import { TableLoading } from './views/TableLoading'

// 「地形」件（Terrain，#3133）的目录登记：吃 matrix 形状的表，一行一个名字、几列计数，画成 KatanaUI 的 HeatTerrain（平面 / 立体）。
// 主要从「换个画法」进来，字段由 view-switch.ts 绑好；属性不写说明，理由同 BoardStrength。

const TerrainApi = {
  name: 'Terrain',
  schema: z
    .object({
      label: z.string(),
      rows: DynamicValueSchema,
      nameField: z.string(),
      valueFields: z.array(z.object({ field: z.string(), label: z.string() }).strict()).min(1),
      /** 从表格换过来时带着的列：列头用它写的名字。 */
      columns: z.array(z.object({ key: z.string(), label: z.string().optional() }).passthrough()).optional(),
      limit: z.number().int().positive().optional(),
      empty: z.string().optional(),
    })
    .strict(),
} satisfies ComponentApi

export function createTerrainComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(TerrainApi, ({ props }) => {
      const data = useMemo(() => tableData(props.rows), [props.rows])
      const matrix = useMemo(
        () => terrainMatrix(data.rows, props.nameField, props.valueFields, props.columns, props.limit),
        [data, props.nameField, props.valueFields, props.columns, props.limit],
      )
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry}>
          <TerrainView
            label={props.label}
            matrix={matrix}
            reason={data.reason}
            stale={data.stale}
            empty={props.empty}
          />
        </TableLoading>
      )
    }),
  ]
}
