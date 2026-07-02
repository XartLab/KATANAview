// panel-sdk —— 面板契约。所有 Desk 面板向注册表声明自身能力，
// 由 DeskDockSurface 统一实例化到 dockview。未来 Lab 对象也复用此契约。

import type { FunctionComponent } from 'react'

export type PanelCategory =
  | 'market' // 行情
  | 'depth' // 深度/盘口
  | 'chart' // 图表
  | 'research' // 研究
  | 'risk' // 风控
  | 'ops' // 运行/审计
  | 'news' // 资讯

/** dockview 传入面板的 params（可含标的等上下文） */
export interface PanelParams {
  symbol?: string
  timeframe?: string
  [key: string]: unknown
}

/** 面板组件收到的 props（对 dockview IDockviewPanelProps 的收敛封装） */
export interface PanelComponentProps {
  params: PanelParams
  /** 更新自身 params（写回 dockview，参与布局序列化） */
  setParams: (patch: PanelParams) => void
  /** 面板标题设置 */
  setTitle: (title: string) => void
  /** 当前面板 id（dockview 实例 id） */
  panelId: string
}

export interface PanelDefinition {
  /** 类型键（唯一），如 'watchlist'、'orderbook' */
  type: string
  /** 默认标题 */
  title: string
  /** Material Symbols 图标名 */
  icon: string
  category: PanelCategory
  description: string
  component: FunctionComponent<PanelComponentProps>
  /** 是否随当前标的联动（GO Bar 切换时刷新 params.symbol） */
  followsSymbol?: boolean
  defaultParams?: PanelParams
  /** 默认建议尺寸（dockview 相对尺寸提示） */
  initialWidth?: number
  initialHeight?: number
}
