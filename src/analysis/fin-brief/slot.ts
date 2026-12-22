// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { createContext, type ComponentType } from 'react'

// 「AI 财务分析」的插口（#3009）：财务分析件（adapters/FinancialsView.tsx）在分析层，请 Agent 写、收稿、接受要宿主（面板层），
// 分析层不能往上引。所以件只留两个位置（工具条上的按钮、工具条下面的那块），由面板（品种详情、分析面板）把实现放进这个 context。
// 没放的地方（单测、组件工作台）件照旧，不出按钮。

export type FinAiProps = {
  symbol: string
  /** cn.financials 的行（件拿到的那一份）：生成前的覆盖说明按它算。 */
  rows: readonly DatasetRow[]
  /** 按哪天对齐（北京时间）。 */
  date: string | null
}

/** 开合由插口自己记（按品种，在稿件库的内存里）：面板换页签、重画以后回来还开着。Panel 合上时什么都不画。 */
export type FinAiSlot = {
  Button: ComponentType<FinAiProps>
  Panel: ComponentType<FinAiProps>
}

export const FinAiContext = createContext<FinAiSlot | null>(null)
