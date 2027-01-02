// SPDX-License-Identifier: AGPL-3.0-only
import source from './pine-reference.txt?raw'

/** 编辑器里的函数说明：一行一个「写法｜一句话｜例子」，问号是可以不填的参数。测试拿引擎逐个核对名字。 */
export type PineParameter = { name: string; optional: boolean }
export type PineEntry = {
  name: string
  /** 变量和常量没有参数表。 */
  parameters: PineParameter[] | null
  /** `map.new<string, float>` 里尖括号那一段。 */
  types: string
  text: string
  example?: string
}

export function parameterList(text: string): PineParameter[] {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => ({ name: part.replace(/\?$/, ''), optional: part.endsWith('?') }))
}

export function parseReference(text: string): PineEntry[] {
  return text
    .split('\n')
    .filter((line) => line.trim() && !line.startsWith('#'))
    .map((line) => {
      const [head, summary, example] = line.split('|')
      const call = /^([\w.]+)(<[^>]*>)?\((.*)\)$/.exec(head)
      const entry: PineEntry = {
        name: call ? call[1] : head,
        parameters: call ? parameterList(call[3]) : null,
        types: call?.[2] ?? '',
        text: summary ?? '',
      }
      if (example) entry.example = example.trim()
      return entry
    })
}

export const PINE_REFERENCE: readonly PineEntry[] = parseReference(source)

const functions = new Map(PINE_REFERENCE.filter((e) => e.parameters).map((e) => [e.name, e]))
const values = new Map(PINE_REFERENCE.filter((e) => !e.parameters).map((e) => [e.name, e]))

/** `time` 既是变量又是函数：后面跟着括号时按函数查。 */
export const pineEntry = (name: string, call: boolean): PineEntry | undefined =>
  call ? (functions.get(name) ?? values.get(name)) : (values.get(name) ?? functions.get(name))
