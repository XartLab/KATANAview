// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext } from 'react'

/** 表的行高档：看板的格子里用最紧的一档（用户 2026-11-11 要紧凑画法），单开分析面板用默认档。 */
export type TableDensity = 'compact' | 'default'

export const TableDensityContext = createContext<TableDensity>('default')

export const useTableDensity = (): TableDensity => useContext(TableDensityContext)

/** DataGrid 各档的行高（px），与 KatanaUI 的 ROW_HEIGHTS 一致，用来估一张 fit 表的高。 */
export const TABLE_ROW_PX: Readonly<Record<TableDensity, number>> = { compact: 20, default: 24 }
