// SPDX-License-Identifier: AGPL-3.0-only
import { parameterList, pineEntry, type PineEntry } from './pine-reference'

export const PINE_KEYWORDS = [
  'if',
  'else',
  'for',
  'to',
  'by',
  'in',
  'while',
  'switch',
  'var',
  'varip',
  'true',
  'false',
  'and',
  'or',
  'not',
  'int',
  'float',
  'bool',
  'string',
  'type',
  'enum',
  'import',
  'export',
  'method',
  'break',
  'continue',
] as const

/** 一行里的字符串和注释换成空格，长度不变：后面按位置找括号和名字就不会认错。 */
export function blankLiterals(text: string): string {
  return text.replace(/\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?/g, (found) => ' '.repeat(found.length))
}

/** 光标在字符串或注释里：不补全、不提示。`before` 是这一行光标前的字。 */
export function insideLiteral(before: string): boolean {
  let quote = ''
  for (let i = 0; i < before.length; i += 1) {
    const char = before[i]
    if (quote) {
      if (char === '\\') i += 1
      else if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '/' && before[i + 1] === '/') return true
  }
  return quote !== ''
}

/** 脚本里自己起的名字：变量、函数（连参数）。 */
export function declaredNames(source: string): PineEntry[] {
  const text = blankLiterals(source)
  const found = new Map<string, PineEntry>()
  const add = (name: string, parameters: PineEntry['parameters']) => {
    if (!found.has(name)) found.set(name, { name, parameters, types: '', text: '' })
  }
  for (const m of text.matchAll(/^[ \t]*(?:export[ \t]+)?(?:method[ \t]+)?(\w+)\(([^()\n]*)\)[ \t]*=>/gm))
    add(
      m[1],
      parameterList(m[2]).map((p) => {
        const [declaration, fallback] = p.name.split('=')
        return { name: declaration.trim().split(/\s+/).at(-1)!, optional: fallback !== undefined }
      }),
    )
  for (const m of text.matchAll(
    /^[ \t]*(?:varip[ \t]+|var[ \t]+)?(?:[\w.<>,[\]]+[ \t]+)?([A-Za-z_]\w*)[ \t]*:?=(?!=|>)/gm,
  ))
    add(m[1], null)
  for (const m of text.matchAll(/^[ \t]*\[([\w, \t]+)\][ \t]*=(?!=)/gm))
    for (const name of m[1].split(',')) if (name.trim()) add(name.trim(), null)
  return [...found.values()]
}

export type PineCall = { entry: PineEntry; open: number; active: number }

/** 光标所在的那次函数调用，和正在填第几个参数；写成 `名字=` 的按名字找。不在括号里给 null。 */
export function callAt(source: string, offset: number): PineCall | null {
  const text = blankLiterals(source.slice(0, offset))
  let depth = 0
  let commas = 0
  let argument = -1
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const char = text[i]
    if (char === ')' || char === ']') depth += 1
    else if (char === '[') {
      if (depth > 0) depth -= 1
    } else if (char === '(') {
      if (depth > 0) {
        depth -= 1
        continue
      }
      const name = /([\w.]+)(?:<[^<>\n]*>)?[ \t]*$/.exec(text.slice(0, i))?.[1]
      const entry = name && (pineEntry(name, true) ?? declaredNames(source).find((e) => e.name === name))
      if (!entry || !entry.parameters) return null
      const named = /^\s*(\w+)\s*=(?!=)/.exec(text.slice(argument < 0 ? i + 1 : argument))?.[1]
      const index = named ? entry.parameters.findIndex((p) => p.name === named) : commas
      return { entry, open: i, active: index }
    } else if (char === ',' && depth === 0) {
      if (commas === 0) argument = i + 1
      commas += 1
    }
  }
  return null
}

/** 光标下的整个名字（`ta.ema`）；后面跟着括号就是函数。 */
export function wordAt(
  source: string,
  offset: number,
): { from: number; to: number; name: string; call: boolean } | null {
  const text = blankLiterals(source)
  let from = offset
  let to = offset
  while (from > 0 && /[\w.]/.test(text[from - 1])) from -= 1
  while (to < text.length && /[\w.]/.test(text[to])) to += 1
  if (from === to) return null
  return { from, to, name: text.slice(from, to), call: /^(?:<[^<>\n]*>)?[ \t]*\(/.test(text.slice(to)) }
}
