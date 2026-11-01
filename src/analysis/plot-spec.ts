// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { checkExpressionText, checkSteps } from './transform-steps'
import { listOf, sub, type Problem } from '../i18n/problem'

// Plot 规格的白名单检查（决策记录 0039）：Vega-Lite 的子集，纯函数、不依赖 vega（对话里的工具卡也要用）。
// 数据只能经平台函数进来：规格里的 data 只许是 { name }，名字在 Plot 的 data 属性里映射到函数的输出；
// 写死的数据（values、url、sequence、datasets）、image 标记、href、usermeta、外部加载器、config 一律拒绝，
// 颜色体系由主题给；交互（选择、绑定到页面控件）留给 #1021，这里拒绝。
// $schema 放行：Agent 写 Vega-Lite 几乎都带这一行，它只是声明版本的文字，vega-lite 不据它加载任何东西（运行时的加载器也全拒）。报错带路径（JSON Pointer）、原因与改法。

export const PLOT_MARKS = [
  'point',
  'line',
  'area',
  'bar',
  'rect',
  'rule',
  'tick',
  'text',
  'arc',
  'boxplot',
  'errorband',
  'errorbar',
] as const
export const MAX_LAYERS = 8
const MAX_DEPTH = 12
const MAX_SIZE = 4000

/** 一律拒绝的键 → 原因与改法。 */
const REJECTED_KEYS: Readonly<Record<string, Problem>> = {
  datasets: msg`不能在规格里写数据集：数据只从平台函数进，用 Plot 的 data 属性把 data.name 映射到函数`,
  href: msg`不能写 href：规格里不放链接`,
  url: msg`不能写 url：规格里不放链接、也不加载外部资源`,
  usermeta: msg`不能写 usermeta`,
  config: msg`不能写 config：外观由主题给`,
  background: msg`不能写 background：背景由主题给`,
  selection: msg`不支持 selection（交互，#1021 才做）`,
  projection: msg`不支持 projection（地图）`,
  loader: msg`不能写加载器`,
}
/** 键里放表达式的：值是文字，按白名单查函数。 */
const EXPRESSION_KEYS = new Set(['expr', 'test', 'labelExpr'])
const DATA_REJECTED: Readonly<Record<string, Problem>> = {
  values: msg`不能写死数据（data.values）：数据只从平台函数进，写 { "name": "…" } 并在 Plot 的 data 属性里映射到函数`,
  url: msg`不能写 data.url：不加载外部数据，数据只从平台函数进`,
  sequence: msg`不能用 data.sequence 生成数据：数据只从平台函数进`,
  sphere: msg`不能用 data.sphere 生成数据`,
  graticule: msg`不能用 data.graticule 生成数据`,
  format: msg`不能写 data.format`,
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export type PlotCheck = {
  problems: Problem[]
  /** 规格里用到的 data.name。 */
  dataNames: Set<string>
}

/** 检查一份 Plot 规格；base 是它在整份定义里的 JSON Pointer。 */
export function checkPlotSpec(spec: unknown, base: string): PlotCheck {
  const problems: Problem[] = []
  const dataNames = new Set<string>()
  let layers = 0
  if (!isObject(spec)) return { problems: [msg`${base}：spec 要是一个 Vega-Lite 规格对象`], dataNames }

  const mark = (value: unknown, path: string) => {
    const type = isObject(value) ? value.type : value
    if (type === 'image') problems.push(msg`${path}：不能用 image 标记：规格里不放图片`)
    else if (typeof type !== 'string' || !(PLOT_MARKS as readonly string[]).includes(type))
      problems.push(msg`${path}：标记 ${String(type)} 不在白名单里，可用的标记：${listOf(PLOT_MARKS)}`)
  }

  const walk = (node: unknown, path: string, depth: number) => {
    if (depth > MAX_DEPTH) {
      problems.push(msg`${path}：规格嵌套太深（超过 ${MAX_DEPTH} 层）`)
      return
    }
    if (Array.isArray(node)) {
      for (const [i, item] of node.entries()) walk(item, `${path}/${i}`, depth + 1)
      return
    }
    if (!isObject(node)) return
    for (const [key, value] of Object.entries(node)) {
      const at = `${path}/${key}`
      if (key in REJECTED_KEYS) {
        problems.push(msg`${at}：${sub(REJECTED_KEYS[key])}`)
        continue
      }
      if (key === 'data') {
        if (!isObject(value)) problems.push(msg`${at}：data 要写成 { "name": "…" }`)
        else {
          for (const extra of Object.keys(value))
            if (extra !== 'name')
              problems.push(msg`${at}/${extra}：${sub(DATA_REJECTED[extra] ?? msg`data 只许写 name`)}`)
          if (typeof value.name === 'string' && value.name) dataNames.add(value.name)
          else if (Object.keys(value).length === 0 || 'name' in value)
            problems.push(msg`${at}：data 要写成 { "name": "…" }`)
        }
        continue
      }
      if (key === 'mark') mark(value, at)
      else if (key === 'transform') {
        problems.push(...checkSteps(value, at))
        continue
      } else if (key === 'params') {
        if (!Array.isArray(value)) problems.push(msg`${at}：params 要是数组`)
        else
          for (const [i, param] of value.entries()) {
            if (!isObject(param) || typeof param.name !== 'string') problems.push(msg`${at}/${i}：参数要写 name`)
            else
              for (const extra of Object.keys(param))
                if (!['name', 'value', 'expr'].includes(extra))
                  problems.push(
                    msg`${at}/${i}/${extra}：参数只许 name、value、expr（不支持 ${sub(extra === 'bind' ? msg`bind 绑到页面控件，用输入控件组件` : extra === 'select' ? msg`select 选择，#1021 才做` : msg`${extra}`)}）`,
                  )
          }
        // params 里的 expr 仍要查：继续往下走。
      } else if (key === 'layer' && Array.isArray(value)) layers += value.length
      else if (key === 'width' || key === 'height') {
        if (!(value === 'container' || (typeof value === 'number' && value > 0 && value <= MAX_SIZE)))
          problems.push(msg`${at}：要是 1 到 ${MAX_SIZE} 的数，或 "container"`)
      }
      if (EXPRESSION_KEYS.has(key) && typeof value === 'string') problems.push(...checkExpressionText(value, at))
      else walk(value, at, depth + 1)
    }
  }

  walk(spec, base, 0)
  if (layers > MAX_LAYERS) problems.push(msg`${base}：图层太多（超过 ${MAX_LAYERS} 层）`)
  if (dataNames.size === 0 && problems.length === 0) problems.push(msg`${base}：规格里没有 data.name，图没有数据可画`)
  return { problems, dataNames }
}
