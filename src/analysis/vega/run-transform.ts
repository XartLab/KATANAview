// SPDX-License-Identifier: AGPL-3.0-only
import { changeset } from 'vega'
import { tableOf, type Row, type Table } from '../tables'
import { compileSpec, createView } from './runtime'

// transform 的执行（决策记录 0039）：把 Vega-Lite 的 transform 子集编译成 Vega 数据流，跑一遍，读最后一个数据集。
// 选 Vega-Lite 而不是直接写 Vega 的数据流：Agent 熟的是 Vega-Lite 的 transform 写法（filter 表达式、aggregate 的 op/field/as、
// bin 的 maxbins），直接写 Vega 的要我们再翻译一遍。mark 是占位（point）：只读编译后数据集的结果，不画。
// 2026-10-26 尖刺：占位 mark 没有 encoding 时，vega-lite 不会裁掉没用到的列。

const NAME = /^[A-Za-z_$][\w$]*$/
const scalar = (value: unknown) => typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean'
/**
 * 可以当 Vega 信号名的参数：名字是标识符、值是数、文字或布尔（输入控件产出的三种），或这三种的数组
 * （#2461：面板的自选列表 /watchlist 是品种 id 的数组，筛选里写 indexof(watchlist, datum.symbol) >= 0）。别的不认。
 */
const paramDefs = (params: unknown) =>
  Object.entries(typeof params === 'object' && params !== null ? params : {})
    .filter(([name, value]) => NAME.test(name) && (scalar(value) || (Array.isArray(value) && value.every(scalar))))
    .map(([name, value]) => ({ name, value }))

/** 去掉 Vega 加在行上的内部标记（symbol 键）；时间单位算出来的日期换成毫秒数，跟数据集里的时间列一致。 */
const plain = (row: Row): Row =>
  Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value instanceof Date ? value.getTime() : value]))

export async function runTransform(rows: readonly Row[], steps: readonly unknown[], params?: unknown): Promise<Table> {
  const vega = compileSpec({
    data: { name: 'input' },
    params: paramDefs(params),
    transform: steps,
    mark: 'point',
  })
  const output = vega.data?.at(-1)?.name ?? 'input'
  const view = createView(vega, 'none')
  try {
    await view.change('input', changeset().insert(rows.map(plain))).runAsync()
    return tableOf(view.data(output).map(plain))
  } finally {
    view.finalize()
  }
}
