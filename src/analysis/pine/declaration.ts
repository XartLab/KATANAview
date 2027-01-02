// SPDX-License-Identifier: AGPL-3.0-only

// 图表在建窗格时就要知道指标画在主图还是副图，而引擎要等 wasm 加载、编译后才交回声明。
// 这里先从源码里读 indicator() / strategy() 的 overlay 参数当初值（Pine 的默认是 false）；引擎交回后用它的为准。
// 只扫声明那一次调用的括号，跳过字符串里的括号；读不出的当副图。

type Range = { start: number; end: number }

/** 按引擎的词法跳过注释，把引号到配对引号视为一个词元。偏移保留原始 UTF-16 单位。 */
export function* tokens(source: string, { start, end }: Range): Generator<Range & { text: string }> {
  let at = start
  while (at < end) {
    const from = at
    const ch = source[at++]
    if (!ch.trim()) continue
    if (ch === '/' && source[at] === '/') {
      const newline = source.indexOf('\n', at)
      if (newline === -1) return
      at = newline + 1
      continue
    }
    if (ch === '"' || ch === "'") {
      while (at < end) {
        const next = source[at++]
        if (next === ch) break
        if (next === '\\' && at < end) at++
      }
    } else if (/[\w.]/.test(ch)) {
      while (at < end && /[\w.]/.test(source[at])) at++
    }
    yield { start: from, end: at, text: source.slice(from, at) }
  }
}

function* calls(source: string) {
  let previous = ''
  for (const { text, end } of tokens(source, { start: 0, end: source.length })) {
    if (text === '(') yield { name: previous, start: end }
    previous = text
  }
}

/** 声明调用的括号里从哪到哪（不含括号）；字符串和注释里出现的调用不算。 */
export function declarationRange(source: string) {
  for (const { name, start } of calls(source)) {
    if (name !== 'strategy' && name !== 'indicator') continue
    const range = callRange(source, start)
    return range && { ...range, name }
  }
  return null
}

function callRange(source: string, start: number): Range | null {
  let depth = 1
  for (const token of tokens(source, { start, end: source.length })) {
    if (token.text === '(') depth++
    else if (token.text === ')' && --depth === 0) return { start, end: token.start }
  }
  return null
}

/** 显式 qty 优先于默认仓位，改声明对这些单无效。跳过注释和字符串中的示例。 */
export function specifiesOrderSize(source: string): boolean {
  for (const { name, start } of calls(source)) {
    if (name !== 'strategy.entry' && name !== 'strategy.order') continue
    const range = callRange(source, start)
    if (!range) continue
    const args = topLevelArguments(source, range)
    if (args.some((arg, i) => (arg.name === 'qty' || (i === 2 && !arg.name)) && arg.value !== 'na')) return true
  }
  return false
}

/** 声明调用的括号里的文本（不含括号）；找不到声明是 null。 */
export function declarationArguments(source: string): string | null {
  const range = declarationRange(source)
  return range && source.slice(range.start, range.end)
}

/** 一个参数：按位置写的 name 是 null；start、end 是值在源码里的位置，不含两头的空白和注释。 */
export type Argument = Range & { name: string | null; value: string }

/** 括号里最外层的参数，按写的先后。 */
export function topLevelArguments(source: string, range: Range): Argument[] {
  const list: Argument[] = []
  let name: string | null = null
  let value: Range | null = null
  let depth = 0
  const close = () => {
    if (value) list.push({ ...value, name, value: source.slice(value.start, value.end) })
    name = null
    value = null
  }
  for (const { start, end, text } of tokens(source, range)) {
    if (depth === 0 && text === ',') {
      close()
      continue
    }
    if ('([{'.includes(text)) depth++
    else if (')]}'.includes(text)) depth--
    const before: string = value ? source.slice((value as Range).start, (value as Range).end) : ''
    if (depth === 0 && text === '=' && name === null && /^\w+$/.test(before)) {
      name = before
      value = null
    } else value = { start: (value as Range | null)?.start ?? start, end }
  }
  close()
  return list
}

/** 源码声明的是策略（写了 strategy()），不用等引擎编译。 */
export const declaresStrategy = (source: string): boolean => declarationRange(source)?.name === 'strategy'

export function guessOverlay(source: string): boolean {
  const args = declarationArguments(source)
  return (
    args !== null && /(?:^|[,\s])overlay\s*=\s*true\b/.test(args.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""'))
  )
}

/** 声明第一个参数（标题）的字面量，读不出是 null；引擎交回之前图例先用它。 */
export function guessTitle(source: string): string | null {
  const args = declarationArguments(source)
  const match = args && /^\s*(?:title\s*=\s*)?(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/.exec(args)
  return match ? (match[1] ?? match[2] ?? null) : null
}
