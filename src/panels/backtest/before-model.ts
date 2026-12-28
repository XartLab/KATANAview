// SPDX-License-Identifier: AGPL-3.0-only
import { resolveInputs, type StudyDef } from '@katanaview/chart'
import { pineStudy } from '../../analysis/pine/study'
import { parseScript, SCRIPT_REF } from '../../analysis/script/definition'
import { scriptStudy } from '../../analysis/script/study'
import { textOf } from '../../i18n/text'
import type { BacktestResult } from '../../connections/sources/research'
import type { Layer, LayerVersion } from '../kit/types'

// 改脚本、改参数以后跟上一次比（两次在同一段行情、同一套成本上跑）：结果差多少，改了哪些参数、哪些行。

export type RunFigures = { net: number; drawdown: number; trades: number }

/** 期末净盈亏（含浮动）、最大回撤额（≤ 0，从本金起算）、已平仓笔数，跟报告上的同一口径。 */
export function runFigures({ equity, trades }: Pick<BacktestResult, 'equity' | 'trades'>, capital: number): RunFigures {
  let peak = capital
  let drawdown = 0
  for (const value of equity) {
    peak = Math.max(peak, value)
    drawdown = Math.min(drawdown, value - peak)
  }
  return {
    net: (equity.at(-1) ?? capital) - capital,
    drawdown,
    trades: trades.filter((trade) => trade.exitBar !== null).length,
  }
}

export type ParamChange = { key: string; title: string; before: string | null; after: string | null }

const study = (ref: string, script: string): StudyDef | null =>
  ref === SCRIPT_REF ? scriptStudy(script) : pineStudy(script)

function valuesOf(ref: string, { script = '', params }: LayerVersion): Map<string, { title: string; value: string }> {
  const def = study(ref, script)
  if (!def) return new Map()
  const values = resolveInputs(def, params)
  return new Map(
    def.inputs.map(({ key, label }) => [key, { title: textOf(label), value: String(values[key] ?? '') }] as const),
  )
}

/** 现在用的每个参数：名字和值。颜色不影响结果，不列。 */
export function paramValues({ ref, script = '', params }: Pick<Layer, 'ref' | 'script' | 'params'>) {
  const def = study(ref, script)
  if (!def) return []
  const values = resolveInputs(def, params)
  return def.inputs.flatMap(({ key, label, type }) =>
    type === 'color' ? [] : [{ title: textOf(label), value: String(values[key] ?? '') }],
  )
}

/** 值不一样的、多出来的（before 是 null）和去掉的（after 是 null）参数。 */
export function paramChanges(layer: Pick<Layer, 'ref' | 'script' | 'params'>, before: LayerVersion): ParamChange[] {
  const old = valuesOf(layer.ref, before)
  const now = valuesOf(layer.ref, layer)
  return [...new Set([...now.keys(), ...old.keys()])].flatMap((key) => {
    const [was, is] = [old.get(key), now.get(key)]
    return was?.value === is?.value
      ? []
      : [{ key, title: (is ?? was)!.title, before: was?.value ?? null, after: is?.value ?? null }]
  })
}

/** 给人看的源码：自研脚本存的是「声明 + 源码」的 JSON，比的是整份声明，展开成多行；Pine 就是原文。 */
export function sourceText(ref: string, script = ''): string {
  if (ref !== SCRIPT_REF) return script
  const check = parseScript(script)
  if (!check.ok) return script
  const { source, ...declaration } = JSON.parse(script) as { source: string }
  return `${JSON.stringify(declaration, null, 2)}\n\n${source}`
}
