// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 这里的话是校验与取不到的原因，写给 Agent 和定义的作者看（跟 agent-guide.ts 的目录说明同一类）、不是界面文案，不随界面语言变 */
// Agent 写的 Vega 表达式的白名单检查（决策记录 0039）。纯函数、不依赖 vega：对话里的工具卡和定义检查都要用它，不能把 vega 拉进首屏。
// 这是第一道：词法上只放行白名单里的函数调用。第二道是 vega-interpreter 本身——它只认 Vega 的表达式文法（没有 eval、
// 成员调用报 Illegal callee type、未知名字报 Unrecognized signal name），实测见 expression.test.ts。
// 函数清单取自 Vega 表达式文档（https://vega.github.io/vega/docs/expressions/ ，2026-10-26 读取）里不碰数据、时钟、场景、事件的那部分：
// 排除 data、indata、scale、now、random、geoArea 一类，也排除 open、event 之类碰宿主的。

export const EXPRESSION_FUNCTIONS: ReadonlySet<string> = new Set([
  // 类型与转换
  'isArray',
  'isBoolean',
  'isDate',
  'isNaN',
  'isFinite',
  'isNumber',
  'isObject',
  'isString',
  'isValid',
  'toBoolean',
  'toDate',
  'toNumber',
  'toString',
  // 数学
  'abs',
  'acos',
  'asin',
  'atan',
  'atan2',
  'ceil',
  'clamp',
  'cos',
  'exp',
  'floor',
  'hypot',
  'log',
  'max',
  'min',
  'pow',
  'round',
  'sin',
  'sqrt',
  'tan',
  // 字符串与数组
  'length',
  'lower',
  'upper',
  'trim',
  'pad',
  'substring',
  'slice',
  'indexof',
  'lastindexof',
  'replace',
  'truncate',
  'join',
  'reverse',
  'sort',
  'span',
  'extent',
  // 日期
  'datetime',
  'date',
  'day',
  'dayofyear',
  'hours',
  'milliseconds',
  'minutes',
  'month',
  'quarter',
  'seconds',
  'time',
  'timezoneoffset',
  'week',
  'year',
  'utc',
  'utcdate',
  'utcday',
  'utcdayofyear',
  'utchours',
  'utcmilliseconds',
  'utcminutes',
  'utcmonth',
  'utcquarter',
  'utcseconds',
  'utcweek',
  'utcyear',
  // 格式
  'format',
  'timeFormat',
  'utcFormat',
  'timeParse',
  'utcParse',
  // 条件
  'if',
])

const STRING = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g
const CALL = /([A-Za-z_$][\w$]*)\s*\(/g

export type ExpressionProblem = string

/** 一条表达式里不在白名单的函数调用，每个名字报一次；空表示通过。 */
export function checkExpression(expression: string): ExpressionProblem[] {
  const code = expression.replace(STRING, '""')
  const problems: string[] = []
  const seen = new Set<string>()
  for (const match of code.matchAll(CALL)) {
    const name = match[1]
    if (seen.has(name)) continue
    seen.add(name)
    const before = code[(match.index ?? 0) - 1]
    if (before === '.') problems.push(`不能调用方法 .${name}()：表达式只能用函数 ${name}(…) 这种写法，且要在白名单里`)
    else if (!EXPRESSION_FUNCTIONS.has(name))
      problems.push(`表达式函数 ${name} 不在白名单里（只放行数学、字符串、日期、格式、if）`)
  }
  return problems
}
