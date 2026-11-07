// SPDX-License-Identifier: AGPL-3.0-only
import type { I18n, MessageDescriptor } from '@lingui/core'
import { intlLocale } from './intl-locale'

// 分析组件的校验与取不到的原因：给人看的话存成 Lingui 描述符（msg 宏写的，带 id 与源文），显示时按当前语言翻（renderProblem）。
// 一句里套一句时（值是另一条原因），值也用描述符，用 sub() 包一下让类型过得去；
// 来由：界面语言切换不该改 Agent 收到的文字（docs/contributing/i18n.md「三类文案」）。
export type Problem = MessageDescriptor

/** 列表值（描述符的 values 里用）：显示时按当前语言用 Intl.ListFormat 连起来（英文 "a, b, c"，中文 "a、b、c"），给 Agent 时按中文。 */
export type ListValue = { list: readonly string[]; type: 'conjunction' | 'disjunction' }
/** 类型上是占位文字（Lingui 的占位只收文字与数），运行时是列表值（renderProblem 认得）。 */
export const listOf = (list: readonly string[], type: ListValue['type'] = 'conjunction'): string =>
  ({ list, type }) as unknown as string
const isListValue = (value: unknown): value is ListValue =>
  typeof value === 'object' && value !== null && Array.isArray((value as ListValue).list) && 'type' in value

const formatList = ({ list, type }: ListValue, locale: string) =>
  new Intl.ListFormat(locale, { style: 'narrow', type }).format(list)

// 认 id：正式构建里 msg 宏会去掉 message 字段（Lingui 生产模式只留 id，译文从目录取），只认 message 的话嵌套的原因在打包产物里会显示成 [object Object]（#1678 跑 e2e 打包产物时发现）。
const isProblem = (value: unknown): value is Problem =>
  typeof value === 'object' && value !== null && typeof (value as Problem).id === 'string'

/** 服务说的原因（纯文字，不在目录里）：id 就是原文，没有译文时 Lingui 原样返回它。 */
export const serverProblem = (text: string): Problem => ({ id: text, message: text })

/** 嵌进另一条原因的占位值：类型上是文字，运行时是描述符（renderProblem 认得）。 */
export const sub = (problem: Problem): string => problem as unknown as string

/** 显示用：按当前语言翻（调用处在渲染里，语言切了重画就跟着变）。 */
export function renderProblem(problem: Problem, i18n: I18n): string {
  const values = problem.values
    ? Object.fromEntries(
        Object.entries(problem.values).map(([key, value]) => [
          key,
          isProblem(value) ? renderProblem(value, i18n) : isListValue(value) ? formatList(value, intlLocale()) : value,
        ]),
      )
    : undefined
  return i18n._({ ...problem, values })
}

/** 给 Agent 用的列表（源文，中文连接）：不随界面语言变。 */
export const sourceList = (items: readonly string[]) => formatList({ list: items, type: 'conjunction' }, 'zh-CN')
