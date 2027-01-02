// SPDX-License-Identifier: AGPL-3.0-only
import { backtestSpec } from '../backtest/spec'
import { paramMapSpec } from '../backtest/map/spec'
import { scriptScreenerSpec } from '../script-screener/spec'
import { panelPack } from './define'

// scriptScreener 同时引了 AssemblyScript 与 Pine 两个运行时，暂放 scripting（0056「五」待核对项，第 6 步再看主要用哪个）。
export const scripting = panelPack('scripting', [backtestSpec, paramMapSpec, scriptScreenerSpec])
