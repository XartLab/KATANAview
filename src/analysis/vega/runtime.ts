// SPDX-License-Identifier: AGPL-3.0-only
import { parse, View, type Loader, type TooltipHandler } from 'vega'
import { compile, type TopLevelSpec } from 'vega-lite'
import { expressionInterpreter } from 'vega-interpreter'

// Vega 运行时的唯一入口（决策记录 0039）：transform 与 Plot 都从这里建 View。
// - 表达式只经 vega-interpreter（parse 要 ast: true），不用 eval / new Function。
// - 加载器全部拒绝：规格里不该有任何要取的外部资源（校验已挡 data.url、image、href），这是第二道。
// - 日志降到只剩错误：vega-lite 对「没用到的参数」之类会 console.warn，浏览器测试要求控制台干净。
// 本文件与它的使用者按需加载（动态 import），不进首屏。

const refuse = () => Promise.reject(new Error('分析组件不加载外部资源'))
const loader = { load: refuse, sanitize: refuse, http: refuse, file: refuse } as unknown as Loader

const silent = {
  level() {
    return this
  },
  warn() {
    return this
  },
  info() {
    return this
  },
  debug() {
    return this
  },
  error(...args: unknown[]) {
    throw new Error(args.map(String).join(' '))
  },
}

/** 编译 Vega-Lite 规格，返回 Vega 规格。主题配置写在规格的 config 里（校验不许 Agent 写 config，这里是我们加的）。 */
export const compileSpec = (spec: unknown) => compile(spec as TopLevelSpec, { logger: silent }).spec

/** 建 View：renderer 'none' 只跑数据流（transform、测试），'canvas' 画图。 */
export function createView(
  vega: ReturnType<typeof compileSpec>,
  renderer: 'none' | 'canvas',
  options: { config?: object; tooltip?: TooltipHandler } = {},
): View {
  return new View(parse(vega, options.config, { ast: true }), {
    expr: expressionInterpreter,
    renderer,
    loader,
    logLevel: 1,
    tooltip: options.tooltip,
  })
}
