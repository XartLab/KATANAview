// SPDX-License-Identifier: AGPL-3.0-only
// 给模型的话里两条固定的规矩（#2378，TSP H07、H08），自带对话（engine.ts）与无人值守任务（tasks/runs.ts）共用一份，免得两边写岔。
// 给模型看的，不给用户看，所以不进翻译。会话面板底部那一行固定提示是界面的事（页面里 src/panels/alice-session/），不靠模型自己写。

/**
 * 不给买卖指令：只描述状态与依据。问到买卖时转成状态、关键价位、风险与条件情景（TSP H08 的口径：README.md 344 行；
 * 个股分析稿 #2770 照同一条写，请求里也写一遍，src/analysis/brief/stock.ts）。
 */
export const STATE_NOT_ORDERS =
  'Only describe the state of things and the data it rests on. Never tell the person to buy, sell, hold or add, never give a price or size to trade at, and never rank securities as picks; if asked what to buy or sell, say you do not give trading instructions and describe instead the current state, the key price levels, the risks and conditional scenarios ("if this happens, then that"), each with its basis.'

/** 出处：说话要带数据集编号、来源与数据时刻。 */
export const CITE_DATASETS =
  'When you state data that came from a dataset, name the dataset id, its source (provider) and the data time (asOf) it carries, and say so when the rows were truncated. A figure that is not in a tool result is not yours to state.'
