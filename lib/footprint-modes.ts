// Footprint 模式模型 —— schema 先行，实现可后置（issue #10 P0.5 §5）
// 参照 docs/ux/atas-capture/footprint.md「A. 足迹类型」「E. Bid/Ask Imbalance」。
// P0/P1 实现范围：bidAsk（现有 footprint.tsx 的 Bid×Ask 双列渲染）+ delta（Δ统计条已实现）。
// volume/trades 两种模式类型先声明，实现可后置——不留死路，供 #12/#13 直接扩展。
//
// 铁律：本文件不涉及任何颜色语义——涨跌色恒由 --term-up/--term-down 主题变量决定；
// imbalance 高亮的强度阈值走 interactionTokens.colorIntensity，不在此处重复定义数值。

import { INTERACTION_TOKENS } from './interactionTokens'

/** 足迹簇的数据内容类型——对齐 ATAS footprintContent 四大类（volume/trades 暂只声明类型） */
export type FootprintMode = 'volume' | 'trades' | 'bidAsk' | 'delta'

/** P0/P1 已实现的模式子集：bidAsk（footprint.tsx 现有 Bid×Ask 双列）+ delta（Δ统计条） */
export const IMPLEMENTED_FOOTPRINT_MODES: readonly FootprintMode[] = ['bidAsk', 'delta']

/** volume/trades 是否已实现的判定；未实现的模式在设置面板只可作为禁用占位项出现 */
export function isFootprintModeImplemented(mode: FootprintMode): boolean {
  return (IMPLEMENTED_FOOTPRINT_MODES as string[]).includes(mode)
}

export type FootprintSettings = {
  mode: FootprintMode
  /** 价格步进（tick），与 orderflow-data.ts inferTick 推导值对齐 */
  tickSize: number
  /** 价格分组档数：1 = 不分组，N = 每 N 个 tick 合并一档（P0 仅声明字段，渲染逻辑后置） */
  priceGrouping: number
  /** 是否高亮 POC（最大成交量价位），对齐 footprint.md「pocHighlight」默认开启 */
  showPoc: boolean
  /** 是否启用失衡高亮 */
  showImbalance: boolean
  /** 失衡判定比例阈值——默认取 interactionTokens.colorIntensity.imbalanceRatio，
   *  ATAS 官方默认 150%（即 1.5 倍），本仓 token 默认 3.0（更保守，减少噪音高亮，
   *  用户裁定后应更新 docs/ux/UX_DECISION_LEDGER.md 并同步改这里的默认值） */
  imbalanceRatio: number
  /** 连续失衡叠加所需的最小连续档数 */
  stackedImbalanceMinCount: number
}

/** 出厂默认 FootprintSettings：mode 默认 bidAsk（已实现），阈值取自 interactionTokens */
export function defaultFootprintSettings(tickSize: number): FootprintSettings {
  return {
    mode: 'bidAsk',
    tickSize,
    priceGrouping: 1,
    showPoc: true,
    showImbalance: true,
    imbalanceRatio: INTERACTION_TOKENS.colorIntensity.imbalanceRatio,
    stackedImbalanceMinCount: INTERACTION_TOKENS.colorIntensity.stackedImbalanceMinCount,
  }
}
