// SPDX-License-Identifier: AGPL-3.0-only

// 图表在建窗格时就要知道指标画在主图还是副图，而引擎要等 wasm 加载、编译后才交回声明。
// 这里先从源码里读 indicator() / strategy() 的 overlay 参数当初值（Pine 的默认是 false）；引擎交回后用它的为准。
// 只扫声明那一次调用的括号，跳过字符串里的括号；读不出的当副图。

/** 声明调用的括号里的文本（不含括号）；找不到声明是 null。 */
export function declarationArguments(source: string): string | null {
  const match = /^[ \t]*(?:indicator|strategy)[ \t]*\(/m.exec(source)
  if (!match) return null
  let depth = 1
  let quote: string | null = null
  const start = match.index + match[0].length
  for (let index = start; index < source.length; index++) {
    const char = source[index]
    if (quote) {
      if (char === '\\') index++
      else if (char === quote) quote = null
    } else if (char === '"' || char === "'") quote = char
    else if (char === '(') depth++
    else if (char === ')' && --depth === 0) return source.slice(start, index)
  }
  return null
}

/** 源码声明的是策略（写了 strategy()），不用等引擎编译。 */
export const declaresStrategy = (source: string): boolean => /^[ \t]*strategy[ \t]*\(/m.test(source)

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
