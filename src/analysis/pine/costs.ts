// SPDX-License-Identifier: AGPL-3.0-only
import type { PineResult } from '@katanaview/pine-wasm'
import { declarationRange, specifiesOrderSize, topLevelArguments, type Argument } from './declaration'

// strategy() 里的手续费和滑点（#1105）：读出脚本写了多少，或换成别的数再交给引擎。引擎只认声明里的参数，没有另外的入口，所以改源码；
// 只动这一次调用的括号里、不加行，报错的行号不变。

/** strategy() 里这几个参数按位置写时排第几（Pine v5、v6 参考手册的参数顺序，从 0 数）。 */
const POSITION = {
  initial_capital: 13,
  default_qty_type: 11,
  default_qty_value: 12,
  slippage: 15,
  commission_type: 16,
  commission_value: 17,
} as const
type Name = keyof typeof POSITION

const PERCENT = 'strategy.commission.percent'

function strategyArguments(source: string) {
  const range = declarationRange(source)
  const list = range ? topLevelArguments(source, range) : []
  const find = (name: Name): Argument | undefined =>
    list.find((item) => item.name === name) ?? (list[POSITION[name]]?.name === null ? list[POSITION[name]] : undefined)
  return { range, list, find }
}

/** 脚本写了多少；没写是 null，写成变量、或按张按笔收的是 'own'。 */
export function pineCosts(source: string): { commission: number | 'own' | null; slippage: number | 'own' | null } {
  const { find } = strategyArguments(source)
  const read = (item: Argument | undefined) => {
    if (!item) return null
    return /^\d*\.?\d+$/.test(item.value) ? Number(item.value) : 'own'
  }
  const type = find('commission_type')
  const commission = read(find('commission_value'))
  return {
    commission: commission !== null && type && type.value !== PERCENT ? 'own' : commission,
    slippage: read(find('slippage')),
  }
}

/** 脚本自己写死的每张、每单佣金；按比例收、没写或写成变量是 null。 */
export function pineFixedFee(source: string): { mode: 'cash_per_order' | 'cash_per_contract'; amount: number } | null {
  const mode = /^strategy\.commission\.(cash_per_order|cash_per_contract)$/.exec(
    strategyArguments(source).find('commission_type')?.value ?? '',
  )?.[1] as 'cash_per_order' | 'cash_per_contract' | undefined
  const amount = Number(strategyArguments(source).find('commission_value')?.value)
  return mode && Number.isFinite(amount) ? { mode, amount } : null
}

/** 换成这几个数；没给的照脚本写的。 */
export function withPineCosts(
  source: string,
  costs: { capital?: number; mode?: 'cash_per_order' | 'cash_per_contract'; commission?: number; slippage?: number },
): string {
  return rewriteStrategy(source, [
    ...(costs.capital === undefined ? [] : ([['initial_capital', String(costs.capital)]] as [Name, string][])),
    ...(costs.commission === undefined
      ? []
      : ([
          ['commission_type', costs.mode ? `strategy.commission.${costs.mode}` : PERCENT],
          ['commission_value', String(costs.commission)],
        ] as [Name, string][])),
    ...(costs.slippage === undefined ? [] : ([['slippage', String(costs.slippage)]] as [Name, string][])),
  ])
}

const sizing = 'default_qty_type = strategy.percent_of_equity, default_qty_value = 50'

/** 只在策略未指定仓位时补默认值。比例取自 BTCUSDT 永续回测的对照脚本（2026-12-27）。 */
export function withEquitySizing(source: string): string | null {
  const args = strategyArguments(source)
  if (
    args.range?.name !== 'strategy' ||
    args.find('default_qty_type') ||
    args.find('default_qty_value') ||
    specifiesOrderSize(source)
  )
    return null
  const at = args.range.end
  const separator = needsComma(source, args.list, at) ? ', ' : ''
  return source.slice(0, at) + separator + sizing + source.slice(at)
}

function needsComma(source: string, list: Argument[], end: number) {
  const last = list.at(-1)
  return (
    last &&
    !source
      .slice(last.end, end)
      .replace(/\/\/.*/g, '')
      .includes(',')
  )
}

/** wasm 不导出声明括号的位置。只在临时副本插入未知参数，用编译器的参数名范围核实插入点。 */
export async function verifyEquitySizing(source: string, next: string, check: (code: string) => Promise<PineResult>) {
  const range = declarationRange(source)
  if (range?.name !== 'strategy') return false
  const at = range.end
  const added = next.slice(at, at + next.length - source.length)
  if (added !== sizing && added !== ', ' + sizing) return false
  if (next.slice(0, at) + next.slice(at + added.length) !== source) return false
  const start = at + added.length - sizing.length
  const marker = 'verify_qty_type'
  const probe = await check(next.slice(0, start) + marker + next.slice(start + 'default_qty_type'.length))
  if (
    probe.ok ||
    !probe.diagnostics?.some(
      ({ code, range }) =>
        code === 'PINE9001' && range.start.offset === start && range.end.offset === start + marker.length,
    )
  )
    return false
  const result = await check(next)
  return result.ok && result.declaration.kind === 'strategy'
}

function rewriteStrategy(source: string, wanted: [Name, string][], { range, list, find } = strategyArguments(source)) {
  if (range?.name !== 'strategy') return source
  const edits: { start: number; end: number; text: string }[] = []
  const added: string[] = []
  for (const [name, text] of wanted) {
    const item = find(name)
    // pine-wasm 只解析具名设置。未命名的位置参数原样保留，在末尾补具名覆盖。
    if (item?.name) edits.push({ start: item.start, end: item.end, text })
    else added.push(`${name} = ${text}`)
  }
  if (added.length > 0) {
    const comma = needsComma(source, list, range.end)
    edits.push({
      start: range.end,
      end: range.end,
      text: `${comma ? ', ' : ''}${added.join(', ')}`,
    })
  }
  return edits
    .sort((a, b) => b.start - a.start)
    .reduce((text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end), source)
}
