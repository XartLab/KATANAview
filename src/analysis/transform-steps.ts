// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { checkExpression } from './expression'
import { listOf, sub, type Problem } from '../i18n/problem'

// transform 步骤的白名单检查（决策记录 0039）：Vega-Lite 的 transform 子集，纯函数、不依赖 vega。
// 步骤放行 filter、calculate、aggregate、window、bin、timeUnit、fold、pivot；每种步骤的键也是白名单，写错的键报出来，不悄悄忽略。
// 报错带路径（JSON Pointer，从 base 起算）、原因与改法，给 Agent 看。

export const TRANSFORM_STEPS = [
  'filter',
  'calculate',
  'aggregate',
  'window',
  'bin',
  'timeUnit',
  'fold',
  'pivot',
] as const
export const MAX_STEPS = 20
export const MAX_EXPRESSION_CHARS = 500

/** 每种步骤放行的键（含主键）。 */
const KEYS: Readonly<Record<(typeof TRANSFORM_STEPS)[number], readonly string[]>> = {
  filter: ['filter'],
  calculate: ['calculate', 'as'],
  aggregate: ['aggregate', 'groupby'],
  window: ['window', 'groupby', 'sort', 'frame', 'ignorePeers'],
  bin: ['bin', 'field', 'as'],
  timeUnit: ['timeUnit', 'field', 'as'],
  fold: ['fold', 'as'],
  pivot: ['pivot', 'value', 'groupby', 'limit', 'op'],
}
const REQUIRED: Readonly<Record<(typeof TRANSFORM_STEPS)[number], readonly string[]>> = {
  filter: [],
  calculate: ['as'],
  aggregate: [],
  window: [],
  bin: ['field', 'as'],
  timeUnit: ['field', 'as'],
  fold: [],
  pivot: ['value'],
}

/** filter 的对象写法（谓词）里不许出现的键：param 读选择，是交互；其余键让 vega-lite 自己挑错。 */
const PREDICATE_FORBIDDEN = ['param']

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function checkExpressionText(value: unknown, path: string): Problem[] {
  if (typeof value !== 'string') return [msg`${path}：要是一条表达式（文字）`]
  if (value.length > MAX_EXPRESSION_CHARS) return [msg`${path}：表达式太长（超过 ${MAX_EXPRESSION_CHARS} 个字符）`]
  return checkExpression(value).map((problem) => msg`${path}：${sub(problem)}`)
}

function checkPredicate(value: unknown, path: string): Problem[] {
  if (!isObject(value))
    return [
      msg`${path}：筛选要写成表达式文字，或一个对象：有 field，再有 equal、lt、lte、gt、gte、range、oneOf、valid 中的一个`,
    ]
  const problems: Problem[] = []
  for (const key of Object.keys(value)) {
    if (PREDICATE_FORBIDDEN.includes(key))
      problems.push(msg`${path}/${key}：筛选不能读选择（交互），改用表达式或 field 谓词`)
    else if (key === 'and' || key === 'or')
      for (const [i, item] of (Array.isArray(value[key]) ? value[key] : []).entries())
        problems.push(...checkPredicateOrExpression(item, `${path}/${key}/${i}`))
    else if (key === 'not') problems.push(...checkPredicateOrExpression(value[key], `${path}/not`))
  }
  return problems
}

const checkPredicateOrExpression = (value: unknown, path: string): Problem[] =>
  typeof value === 'string' ? checkExpressionText(value, path) : checkPredicate(value, path)

/** 检查一串 transform 步骤；base 是这串步骤在整份定义里的 JSON Pointer。 */
export function checkSteps(steps: unknown, base: string): Problem[] {
  if (!Array.isArray(steps))
    return [msg`${base}：steps 要是一个数组，每个元素是一个步骤，如 { "calculate": "datum.a * 2", "as": "b" }`]
  const problems: Problem[] = []
  if (steps.length > MAX_STEPS) problems.push(msg`${base}：步骤太多（超过 ${MAX_STEPS} 个）`)
  for (const [i, step] of steps.entries()) {
    const path = `${base}/${i}`
    if (!isObject(step)) {
      problems.push(msg`${path}：步骤要是一个对象`)
      continue
    }
    const kinds = TRANSFORM_STEPS.filter((kind) => kind in step)
    if (kinds.length !== 1) {
      const names = Object.keys(step)
      problems.push(
        kinds.length === 0
          ? msg`${path}：步骤 ${names.length ? listOf(names) : '空对象'} 不在白名单里，可用的步骤：${listOf(TRANSFORM_STEPS)}`
          : msg`${path}：一个对象只写一个步骤，这里同时有 ${listOf(kinds)}`,
      )
      continue
    }
    const kind = kinds[0]
    for (const key of Object.keys(step))
      if (!KEYS[kind].includes(key))
        problems.push(msg`${path}/${key}：${kind} 步骤没有这个键，可用的键：${listOf(KEYS[kind])}`)
    for (const key of REQUIRED[kind]) if (!(key in step)) problems.push(msg`${path}：${kind} 步骤缺 ${key}`)
    if (kind === 'filter') problems.push(...checkPredicateOrExpression(step.filter, `${path}/filter`))
    else if (kind === 'calculate') {
      problems.push(...checkExpressionText(step.calculate, `${path}/calculate`))
      if ('as' in step && typeof step.as !== 'string') problems.push(msg`${path}/as：要是新列的名字（文字）`)
    } else if (kind === 'aggregate' || kind === 'window') {
      const ops = step[kind]
      if (!Array.isArray(ops) || ops.length === 0 || !ops.every(isObject))
        problems.push(msg`${path}/${kind}：要是一个数组，元素如 { "op": "mean", "field": "x", "as": "avg" }`)
      else
        for (const [j, op] of ops.entries())
          if (typeof op.op !== 'string' || typeof op.as !== 'string')
            problems.push(msg`${path}/${kind}/${j}：要写 op 和 as（新列的名字）`)
    } else if (kind === 'fold' && !(Array.isArray(step.fold) && step.fold.every((item) => typeof item === 'string')))
      problems.push(msg`${path}/fold：要是列名的数组`)
  }
  return problems
}
