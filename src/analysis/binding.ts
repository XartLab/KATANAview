// SPDX-License-Identifier: AGPL-3.0-only
// 定义里的绑定怎么写、怎么认（#2470）：A2UI 0.15 的 v1.0 目录里，数据路径写 { "@path": "/x" }，函数调用写 { "@call": "名字", "args": … }。
// 旧写法 { "path": … } / { "call": … }（0.12 的 v1.0 目录还认）绑定器不再解析，组件会拿到原样的对象，所以我们不认、也不翻译它，
// 交进来的旧写法由 checkDefinition 挡住（用户 2026-11-30 定：整层换新写法，不写兼容、不写迁移）。
// 出处：node_modules/@a2ui/web_core 的 CHANGELOG 0.13（「Support reserved protocol key prefix」）、0.15，data-context.js 的 atLeastV10 分支，2026-11-30 读。
// 所有读定义的地方都经这里判断「这是不是绑定」，不各写一遍键名。

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 函数调用：{ "@call": "名字", "args": { … } }。 */
export type CallValue = { '@call': string; args?: Record<string, unknown> }

/** 函数调用的名字；不是函数调用是 undefined。 */
export const callName = (value: unknown): string | undefined =>
  isRecord(value) && typeof value['@call'] === 'string' ? value['@call'] : undefined

/** 数据路径绑定的路径（对象里只有 @path 一个键）；不是路径绑定是 undefined。 */
export const pathOf = (value: unknown): string | undefined =>
  isRecord(value) && typeof value['@path'] === 'string' && Object.keys(value).length === 1 ? value['@path'] : undefined

export const isCall = (value: unknown): value is CallValue => callName(value) !== undefined

// 派生函数也必须能追到行情或数据集，不能在 transform / field 外包一层调用就混入手填数据。
export function platformData(value: unknown): boolean {
  if (!isCall(value)) return false
  const args = value.args
  switch (value['@call']) {
    case 'query':
    case 'quote':
    case 'stats':
    case 'closes':
    case 'sessionStats':
    case 'technicalRating':
      return true
    case 'field':
      return platformData(args?.table)
    case 'transform':
      return platformData(args?.input)
    case 'correlation':
      return platformData(args?.a) && platformData(args?.b)
    case 'last':
    case 'change':
    case 'returns':
    case 'volatility':
    case 'maxDrawdown':
      return platformData(args?.values)
    default:
      return false
  }
}

/** 函数调用对象里 v1.0 认的键（0.15 的校验拒绝别的键）。 */
const CALL_KEYS = new Set(['@call', 'args', 'returnType', 'catalogId'])

/**
 * 旧写法的绑定：只有一个 path 键的对象，或带 call 名字、其余键都是函数调用的键（args、returnType、catalogId）的对象。
 * 返回它是哪一种；不是旧写法的绑定是 undefined。
 */
export function legacyBinding(value: unknown): 'path' | 'call' | undefined {
  if (!isRecord(value)) return undefined
  const keys = Object.keys(value)
  if (keys.length === 1 && keys[0] === 'path' && typeof value.path === 'string') return 'path'
  if (typeof value.call === 'string' && keys.every((key) => key === 'call' || CALL_KEYS.has(key))) return 'call'
  return undefined
}
