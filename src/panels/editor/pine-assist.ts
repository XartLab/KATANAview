// SPDX-License-Identifier: AGPL-3.0-only
import {
  acceptCompletion,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  closeCompletion,
  completionKeymap,
  completionStatus,
  insertBracket,
  selectedCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import { EditorState, Prec, StateEffect, StateField, type Extension } from '@codemirror/state'
import { EditorView, hoverTooltip, keymap, showTooltip, tooltips, type Tooltip } from '@codemirror/view'
import { t } from '@lingui/core/macro'
import { callAt, declaredNames, insideLiteral, PINE_KEYWORDS, wordAt } from './pine-context'
import { PINE_REFERENCE, pineEntry, type PineEntry } from './pine-reference'

// 补全、函数说明、参数提示（照 TradingView 的 Pine 编辑器：打字出名单、悬停出说明、括号里标着正在填的参数）。

/** 一张说明卡：写法、一句话、例子。active 是正在填的参数。 */
function card(entry: PineEntry, active = -1): HTMLElement {
  const dom = document.createElement('div')
  dom.className = 'kc-pine-card'
  const head = dom.appendChild(document.createElement('code'))
  head.append(Object.assign(document.createElement('b'), { textContent: entry.name + entry.types }))
  if (entry.parameters) {
    head.append('(')
    entry.parameters.forEach((p, i) => {
      if (i) head.append(', ')
      const part = head.appendChild(document.createElement('span'))
      part.textContent = p.name
      if (p.optional) part.dataset.optional = ''
      if (i === active) part.dataset.active = ''
    })
    head.append(')')
  }
  if (entry.text) dom.appendChild(document.createElement('p')).textContent = entry.text
  if (entry.example && active < 0) {
    const example = dom.appendChild(document.createElement('pre'))
    example.textContent = entry.example
  }
  return dom
}

function apply(entry: PineEntry): Completion['apply'] {
  if (!entry.parameters) return entry.name
  const name = entry.name + entry.types
  const empty = entry.parameters.length === 0
  return (view: EditorView, _completion: Completion, from: number, to: number) => {
    const called = /^\s*\(/.test(view.state.sliceDoc(to, to + 4))
    const insert = called ? entry.name : empty ? `${name}()` : name
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
      userEvent: 'input.complete',
    })
    if (called || empty) return
    // 括号走自动配对那一套：自己再打右括号时会跳过去，不会多出一个。
    const bracket = insertBracket(view.state, '(')
    if (bracket) view.dispatch(bracket)
  }
}

const option = (entry: PineEntry, boost: number): Completion => ({
  label: entry.name,
  type: entry.parameters ? 'function' : entry.name.includes('.') ? 'constant' : 'variable',
  detail: entry.text || undefined,
  info: entry.text ? () => card(entry) : undefined,
  apply: apply(entry),
  boost,
})
const builtins = PINE_REFERENCE.map((entry) => option(entry, entry.name.includes('.') ? 0 : 1))
const keywords = PINE_KEYWORDS.map((label): Completion => ({ label, type: 'keyword', boost: -1 }))

export function completePine(context: CompletionContext): CompletionResult | null {
  const line = context.state.doc.lineAt(context.pos)
  if (insideLiteral(line.text.slice(0, context.pos - line.from))) return null
  const word = context.matchBefore(/[A-Za-z_][\w.]*/)
  if (!word && !context.explicit) return null
  // 数字后面的字母、刚打完一个字母都不弹；打到第二个字母或一个点才弹。
  if (word && !context.explicit && word.text.length < 2) return null
  const source = context.state.doc.toString()
  const from = word?.from ?? context.pos
  // 正在打的这个名字自己不算。
  const own = declaredNames(source.slice(0, from) + source.slice(context.pos)).map((entry) => option(entry, 3))
  const call = callAt(source, from)
  const named = (call?.entry.parameters ?? [])
    .filter(() => /[(,]\s*$/.test(source.slice(0, from)))
    .map((p): Completion => ({ label: `${p.name}=`, type: 'property', detail: t`参数`, boost: 2 }))
  // 打了 `ta.` 以后只列 ta 里的，不让别处凑得上字母的混进来。
  const space = word && /^.*\./.exec(word.text)?.[0]
  const options = space
    ? [...own, ...builtins].filter((o) => o.label.startsWith(space))
    : [...named, ...own, ...builtins, ...keywords]
  return { from, options, validFor: space ? new RegExp(`^${space.replaceAll('.', '\\.')}\\w*$`) : /^\w*$/ }
}

function helpAt(state: EditorState): Tooltip | null {
  const { main } = state.selection
  if (!main.empty) return null
  const line = state.doc.lineAt(main.head)
  // 参数只在附近找，长脚本里不从头扫。
  const start = state.doc.line(Math.max(1, line.number - 20)).from
  const call = callAt(state.sliceDoc(start, main.head), main.head - start)
  if (!call || call.entry.parameters?.length === 0) return null
  return {
    pos: start + call.open,
    above: true,
    create: () => {
      const dom = card(call.entry, call.active)
      dom.classList.add('kc-pine-help')
      return { dom }
    },
  }
}

const hideHelp = StateEffect.define<null>()
const parameterHelp = StateField.define<{ tooltip: Tooltip | null; shown: boolean }>({
  create: () => ({ tooltip: null, shown: false }),
  update(value, transaction) {
    if (transaction.effects.some((effect) => effect.is(hideHelp))) return { tooltip: null, shown: false }
    if (!transaction.docChanged && !transaction.selection) return value
    // 打字打进括号才出来；光是点到别处不弹，已经出来的跟着光标走。
    const shown = value.shown || transaction.isUserEvent('input.type') || transaction.isUserEvent('input.complete')
    const tooltip = shown ? helpAt(transaction.state) : null
    return { tooltip, shown: tooltip !== null }
  },
  provide: (field) => showTooltip.from(field, (value) => value.tooltip),
})

const hover = hoverTooltip((view, pos) => {
  const line = view.state.doc.lineAt(pos)
  const word = wordAt(line.text, pos - line.from)
  const entry = word && pineEntry(word.name, word.call)
  if (!entry) return null
  return { pos: line.from + word.from, end: line.from + word.to, above: true, create: () => ({ dom: card(entry) }) }
})

/** 两个名字差几个字（相邻两个字对调算一处）；比 limit 大就不用算完。 */
export function distance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, i) => i)]
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i]
    for (let j = 1; j <= b.length; j += 1) {
      let best = Math.min(rows[i - 1][j] + 1, row[j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        best = Math.min(best, rows[i - 2][j - 2] + 1)
      row.push(best)
    }
    rows.push(row)
  }
  return rows[a.length][b.length]
}

/** 名字写错时猜他想写哪个；猜不准给 null。老版本脚本常漏掉 `ta.`、`math.` 前缀。 */
export function suggestName(name: string, call: boolean, source: string): string | null {
  const known = [...declaredNames(source), ...PINE_REFERENCE].filter((e) => (e.parameters !== null) === call)
  const prefixed = known.filter((e) => e.name !== name && e.name.split('.').at(-1) === name)
  if (prefixed.length > 0)
    return (prefixed.find((e) => /^(?:ta|math|str|request|color)\./.test(e.name)) ?? prefixed[0]).name
  const limit = name.length < 5 ? 1 : 2
  let best: string | null = null
  let score = limit + 1
  for (const entry of known) {
    if (entry.name === name) continue
    const found = distance(name.toLowerCase(), entry.name.toLowerCase(), limit)
    if (found < score) [best, score] = [entry.name, found]
  }
  return best
}

/** 引擎认不出的名字（3050 变量、3051 和 3053 函数）能猜到就给出该写的那个。 */
export function nameFix(code: string | undefined, source: string, from: number, to: number): string | null {
  if (code !== 'PINE3050' && code !== 'PINE3051' && code !== 'PINE3053') return null
  return suggestName(source.slice(from, to), code !== 'PINE3050', source)
}

/** typing：打字时自己弹补全；关了按 Ctrl+空格才弹。 */
export const pineAssist = (typing: boolean): Extension => [
  autocompletion({
    activateOnTyping: typing,
    override: [completePine],
    icons: false,
    maxRenderedOptions: 60,
    interactionDelay: 0,
    defaultKeymap: false,
  }),
  closeBrackets(),
  parameterHelp,
  // 离开编辑器、按 Esc 就收起；卡片不越过代码区的上下边，免得盖住顶上的按钮。
  EditorView.focusChangeEffect.of((_state, focusing) => (focusing ? null : hideHelp.of(null))),
  tooltips({
    tooltipSpace: (view) => {
      const { top, bottom } = view.dom.getBoundingClientRect()
      return { top, bottom, left: 0, right: view.dom.ownerDocument.documentElement.clientWidth }
    },
  }),
  hover,
  Prec.highest(
    keymap.of([
      { key: 'Tab', run: acceptCompletion },
      {
        // 名字已经打全了：回车就是换行，不让补全吞掉这一下。
        key: 'Enter',
        run: (view) => {
          const label = selectedCompletion(view.state)?.label
          const { head } = view.state.selection.main
          const before = view.state.sliceDoc(view.state.doc.lineAt(head).from, head)
          if (label && /[\w.]*$/.exec(before)![0] === label) closeCompletion(view)
          return false
        },
      },
    ]),
  ),
  Prec.high(
    keymap.of([
      {
        // 名单开着先关名单（走下面补全自己那一条），没开就收起参数提示。
        key: 'Escape',
        run: (view) => {
          if (completionStatus(view.state) === 'active' || !view.state.field(parameterHelp).tooltip) return false
          closeCompletion(view)
          view.dispatch({ effects: hideHelp.of(null) })
          return true
        },
      },
      ...closeBracketsKeymap,
      ...completionKeymap,
    ]),
  ),
]
