// SPDX-License-Identifier: AGPL-3.0-only
import type { BacktestTrade } from '../../connections/sources/research'

export type PineOrderKind = 'entry' | 'order' | 'close' | 'close_all' | 'exit'

export type PineOrderCall = {
  kind: PineOrderKind
  line: number
  id: string | null
  direction: 'long' | 'short' | null
  fromEntry: string | null
  comments: readonly string[]
}

export type TradeOrigin = {
  entryLines: readonly number[]
  exitLines: readonly number[]
  entryExact: boolean
  exitExact: boolean
  entryAmbiguous: boolean
  exitAmbiguous: boolean
  systemExit: 'margin-call' | 'ruined' | null
}

const ORDER_KINDS = new Set<PineOrderKind>(['entry', 'order', 'close', 'close_all', 'exit'])

function isIdentChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_.]/.test(ch)
}

function unquotePineString(raw: string): string | null {
  const trimmed = raw.trim()
  if (trimmed.length < 2) return null
  const quote = trimmed[0]
  if ((quote !== '"' && quote !== "'") || trimmed.at(-1) !== quote) return null
  let out = ''
  for (let i = 1; i < trimmed.length - 1; i++) {
    const ch = trimmed[i]!
    if (ch === '\\' && i + 1 < trimmed.length - 1) {
      const next = trimmed[++i]!
      if (next === 'n') out += '\n'
      else if (next === 't') out += '\t'
      else if (next === 'r') out += '\r'
      else out += next
      continue
    }
    if (ch === quote) return null
    out += ch
  }
  return out
}

function splitTopLevelArgs(body: string): string[] {
  const args: string[] = []
  let start = 0
  let depth = 0
  let quote: '"' | "'" | null = null
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!
    if (quote) {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === quote) quote = null
      continue
    }
    if (ch === '/' && body[i + 1] === '/') {
      while (i < body.length && body[i] !== '\n') i++
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++
      continue
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      depth = Math.max(0, depth - 1)
      continue
    }
    if (ch === ',' && depth === 0) {
      args.push(body.slice(start, i))
      start = i + 1
    }
  }
  const tail = body.slice(start)
  if (tail.trim()) args.push(tail)
  return args
}

function stripInlineComments(arg: string): string {
  let out = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < arg.length; i++) {
    const ch = arg[i]!
    if (quote) {
      out += ch
      if (ch === '\\' && i + 1 < arg.length) out += arg[++i]!
      else if (ch === quote) quote = null
      continue
    }
    if (ch === '/' && arg[i + 1] === '/') {
      while (i < arg.length && arg[i] !== '\n') i++
      out += ' '
      continue
    }
    if (ch === '"' || ch === "'") quote = ch
    out += ch
  }
  return out.trim()
}

function parseDirection(expr: string): 'long' | 'short' | null {
  const clean = expr.trim()
  if (/\bstrategy\.long\b/.test(clean) && !/\bstrategy\.short\b/.test(clean)) return 'long'
  if (/\bstrategy\.short\b/.test(clean) && !/\bstrategy\.long\b/.test(clean)) return 'short'
  return null
}

function parseCallArgs(kind: PineOrderKind, body: string, line: number): PineOrderCall {
  const positional: string[] = []
  const named = new Map<string, string>()
  for (const rawArg of splitTopLevelArgs(body)) {
    const clean = stripInlineComments(rawArg)
    if (!clean) continue
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)\s*([\s\S]+)$/.exec(clean)
    if (match) named.set(match[1]!, match[2]!.trim())
    else positional.push(clean)
  }

  let id: string | null = null
  let direction: 'long' | 'short' | null = null
  let fromEntry: string | null = null
  const comments: string[] = []

  const addComment = (expr: string | undefined) => {
    if (!expr) return
    const text = unquotePineString(expr)
    if (text) comments.push(text)
  }

  if (kind === 'entry' || kind === 'order') {
    const idExpr = named.get('id') ?? positional[0]
    id = idExpr ? unquotePineString(idExpr) : null
    const dirExpr = named.get('direction') ?? positional[1]
    direction = dirExpr ? parseDirection(dirExpr) : null
    addComment(named.get('comment'))
  } else if (kind === 'close') {
    const idExpr = named.get('id') ?? positional[0]
    id = idExpr ? unquotePineString(idExpr) : null
    addComment(named.get('comment') ?? positional[1])
  } else if (kind === 'close_all') {
    addComment(named.get('comment') ?? positional[0])
  } else if (kind === 'exit') {
    const idExpr = named.get('id') ?? positional[0]
    id = idExpr ? unquotePineString(idExpr) : null
    const fromExpr = named.get('from_entry') ?? positional[1]
    fromEntry = fromExpr ? unquotePineString(fromExpr) : null
    addComment(named.get('comment'))
    addComment(named.get('comment_profit'))
    addComment(named.get('comment_loss'))
    addComment(named.get('comment_trailing'))
  }

  return { kind, line, id, direction, fromEntry, comments }
}

/** 扫描 Pine 源码里所有 strategy.entry / order / close / close_all / exit 调用及其 1-based 行号。 */
export function scanPineOrderCalls(source: string): PineOrderCall[] {
  const text = source.replace(/\r\n?/g, '\n')
  const calls: PineOrderCall[] = []
  let line = 1
  let quote: '"' | "'" | null = null

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (ch === '\n') {
      line++
      continue
    }
    if (quote) {
      if (ch === '\\' && i + 1 < text.length) {
        if (text[i + 1] === '\n') line++
        i++
        continue
      }
      if (ch === quote) quote = null
      continue
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      if (text[i] === '\n') line++
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === 's' && text.startsWith('strategy.', i) && !isIdentChar(text[i - 1])) {
      const afterDot = i + 'strategy.'.length
      const nameMatch = /^([a-z_]+)\s*\(/.exec(text.slice(afterDot))
      if (!nameMatch) continue
      const kind = nameMatch[1] as PineOrderKind
      if (!ORDER_KINDS.has(kind)) continue
      const openIdx = afterDot + nameMatch[0].length - 1
      const callLine = line
      let depth = 1
      let innerQuote: '"' | "'" | null = null
      let j = openIdx + 1
      while (j < text.length && depth > 0) {
        const c = text[j]!
        if (innerQuote) {
          if (c === '\\') {
            j += 2
            continue
          }
          if (c === innerQuote) innerQuote = null
          j++
          continue
        }
        if (c === '/' && text[j + 1] === '/') {
          while (j < text.length && text[j] !== '\n') j++
          continue
        }
        if (c === '"' || c === "'") {
          innerQuote = c
          j++
          continue
        }
        if (c === '(') depth++
        else if (c === ')') depth--
        j++
      }
      if (depth === 0) {
        const body = text.slice(openIdx + 1, j - 1)
        calls.push(parseCallArgs(kind, body, callLine))
      }
    }
  }
  return calls
}

const uniqueLines = (items: readonly PineOrderCall[]): number[] =>
  [...new Set(items.map((item) => item.line))].sort((a, b) => a - b)

const hasComment = (call: PineOrderCall, comment: string | null) => comment !== null && call.comments.includes(comment)

const matchesSide = (call: PineOrderCall, side: 'long' | 'short') => call.direction === null || call.direction === side

function matchEntry(
  calls: readonly PineOrderCall[],
  entryId: string | null,
  entryComment: string | null,
  side: 'long' | 'short',
): { lines: number[]; exact: boolean } {
  const pool = calls.filter((c) => c.kind === 'entry' || c.kind === 'order')
  if (pool.length === 0) return { lines: [], exact: false }

  if (entryId !== null) {
    if (entryComment !== null) {
      const exactAll = pool.filter((c) => c.id === entryId && hasComment(c, entryComment) && matchesSide(c, side))
      if (exactAll.length > 0) return { lines: uniqueLines(exactAll), exact: true }
    }
    const idAndSide = pool.filter((c) => c.id === entryId && matchesSide(c, side))
    if (idAndSide.length > 0) return { lines: uniqueLines(idAndSide), exact: true }

    const idOnly = pool.filter((c) => c.id === entryId)
    if (idOnly.length > 0) return { lines: uniqueLines(idOnly), exact: true }
  }

  if (entryComment !== null) {
    const commentAndSide = pool.filter((c) => hasComment(c, entryComment) && matchesSide(c, side))
    if (commentAndSide.length > 0) return { lines: uniqueLines(commentAndSide), exact: true }
  }

  const dynamicSide = pool.filter((c) => c.id === null && c.direction === side)
  if (dynamicSide.length > 0) return { lines: uniqueLines(dynamicSide), exact: false }

  return { lines: [], exact: false }
}

function matchExit(
  calls: readonly PineOrderCall[],
  entryId: string | null,
  exitId: string | null,
  exitComment: string | null,
  side: 'long' | 'short',
): { lines: number[]; exact: boolean } {
  const closePool = calls.filter((c) => c.kind === 'close' || c.kind === 'exit' || c.kind === 'close_all')
  const oppositeSide = side === 'long' ? 'short' : 'long'
  const reversalPool = calls.filter((c) => (c.kind === 'entry' || c.kind === 'order') && matchesSide(c, oppositeSide))

  if (exitId === null) {
    const closeAlls = closePool.filter((c) => c.kind === 'close_all')
    if (exitComment !== null) {
      const byComment = closeAlls.filter((c) => hasComment(c, exitComment))
      if (byComment.length > 0) return { lines: uniqueLines(byComment), exact: true }
    }
    if (closeAlls.length > 0) return { lines: uniqueLines(closeAlls), exact: true }

    if (exitComment !== null) {
      const revByComment = reversalPool.filter((c) => hasComment(c, exitComment))
      if (revByComment.length > 0) return { lines: uniqueLines(revByComment), exact: true }
    }
    return { lines: [], exact: false }
  }

  // 1. 显式 strategy.close / strategy.exit 精确匹配 exitId（优先同时命中 comment）
  const explicitById = closePool.filter((c) => (c.kind === 'close' || c.kind === 'exit') && c.id === exitId)
  if (explicitById.length > 0) {
    if (exitComment !== null) {
      const withComment = explicitById.filter((c) => hasComment(c, exitComment))
      if (withComment.length > 0) return { lines: uniqueLines(withComment), exact: true }
    }
    return { lines: uniqueLines(explicitById), exact: true }
  }

  // 2. 反手单（如均线交叉用相反方向的 strategy.entry 平仓）
  const reversalById = reversalPool.filter((c) => c.id === exitId)
  if (reversalById.length > 0) {
    if (exitComment !== null) {
      const withComment = reversalById.filter((c) => hasComment(c, exitComment))
      if (withComment.length > 0) return { lines: uniqueLines(withComment), exact: true }
    }
    return { lines: uniqueLines(reversalById), exact: true }
  }

  // 3. strategy.exit 按 from_entry + comment 或纯 comment 匹配
  if (entryId !== null) {
    const exitFrom = closePool.filter((c) => c.kind === 'exit' && c.fromEntry === entryId)
    if (exitFrom.length > 0) {
      if (exitComment !== null) {
        const withComment = exitFrom.filter((c) => hasComment(c, exitComment))
        if (withComment.length > 0) return { lines: uniqueLines(withComment), exact: true }
      }
      return { lines: uniqueLines(exitFrom), exact: false }
    }
  }

  if (exitComment !== null) {
    const anyComment = [...closePool, ...reversalPool].filter((c) => hasComment(c, exitComment))
    if (anyComment.length > 0) return { lines: uniqueLines(anyComment), exact: true }
  }

  return { lines: [], exact: false }
}

/** 根据回测交易记录和信号名表，定位 Pine 脚本里的进场与出场下单代码行。 */
export function findTradeOrigin(
  source: string,
  trade: Pick<BacktestTrade, 'side' | 'signal' | 'entryComment' | 'exitSignal' | 'exitComment' | 'open' | 'exitReason'>,
  signals: readonly string[],
): TradeOrigin {
  const calls = scanPineOrderCalls(source)
  const entryId = signals[trade.signal] ?? null
  const entryComment = trade.entryComment?.trim() || null
  const exitId = trade.exitSignal !== null ? (signals[trade.exitSignal] ?? null) : null
  const exitComment = trade.exitComment?.trim() || null
  const systemExit = trade.exitReason === 'margin-call' || trade.exitReason === 'ruined' ? trade.exitReason : null

  const entry = matchEntry(calls, entryId, entryComment, trade.side)
  const exit =
    trade.open || systemExit !== null
      ? { lines: [], exact: false }
      : matchExit(calls, entryId, exitId, exitComment, trade.side)

  return {
    entryLines: entry.lines,
    exitLines: exit.lines,
    entryExact: entry.exact,
    exitExact: exit.exact,
    entryAmbiguous: entry.lines.length > 1,
    exitAmbiguous: exit.lines.length > 1,
    systemExit,
  }
}
