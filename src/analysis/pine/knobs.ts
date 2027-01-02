// SPDX-License-Identifier: AGPL-3.0-only
import type { PineInput } from '@katanaview/pine-wasm'
import { declarationRange, tokens } from './declaration'

// 一份 Pine 策略里能拧的数：脚本声明的 input.int / input.float，和直接写在 ta. 函数里、跟在大于小于号后面的数。
// 从别处贴来的脚本常把长度写死，不改写成 input 也能拿来试。

export type Knob = { id: string; name: string; value: number; whole: boolean; min: number; max: number } & (
  | { kind: 'input' }
  /** nth：源码里第几个能拧的数，改成本、改数值都不影响这个次序。 */
  | { kind: 'number'; nth: number }
)

export type PineInputs = Record<string, number | boolean | string>

type Found = { start: number; end: number; text: string; name: string }

const NUMBER = /^\d+(\.\d+)?$/
const LIMIT = 24

function* numbers(source: string): Generator<Found> {
  const declared = declarationRange(source)
  const list = [...tokens(source, { start: 0, end: source.length })]
  const names = new Map<number, string>()
  const calls: string[] = []
  let line = -1
  let name = ''
  list.forEach((token, index) => {
    const from = source.lastIndexOf('\n', token.start)
    if (from !== line) {
      line = from
      // 「f = ta.ema(close, 9)」里的 9 就叫 f。
      let at = index
      while (/^(var|varip|int|float|series|simple)$/.test(list[at]?.text ?? '')) at++
      const next = list[at + 1]?.text
      const assigned = (next === '=' && list[at + 2]?.text !== '=') || (next === ':' && list[at + 2]?.text === '=')
      name = assigned ? list[at]!.text : ''
    }
    names.set(token.start, name)
  })
  for (let index = 0; index < list.length; index++) {
    const token = list[index]!
    const before = list[index - 1]?.text ?? ''
    if (token.text === '(') calls.push(before)
    else if (token.text === ')') calls.pop()
    if (!NUMBER.test(token.text) || Number(token.text) <= 0) continue
    if (declared && token.start >= declared.start && token.end <= declared.end) continue
    const inside = calls.at(-1) ?? ''
    const compared = before === '<' || before === '>' || (before === '=' && /[<>]/.test(list[index - 2]?.text ?? ''))
    if (!(inside.startsWith('ta.') && (before === '(' || before === ',')) && !compared) continue
    yield { ...token, name: names.get(token.start) || (inside.startsWith('ta.') ? inside.slice(3) : '') }
  }
}
const literals = (source: string) => [...numbers(source)].slice(0, LIMIT)

export function findKnobs(source: string, schema: readonly PineInput[], inputs: PineInputs): Knob[] {
  const knobs: Knob[] = []
  for (const input of schema) {
    if ((input.kind !== 'int' && input.kind !== 'float') || typeof input.default !== 'number') continue
    if (input.options?.length) continue
    knobs.push({
      kind: 'input',
      id: input.id,
      name: input.title ?? input.id,
      value: Number(inputs[input.id] ?? input.default),
      whole: input.kind === 'int',
      min: input.min ?? -1e9,
      max: input.max ?? 1e9,
    })
  }
  literals(source).forEach(({ text, name }, nth) => {
    const whole = !text.includes('.')
    knobs.push({
      kind: 'number',
      nth,
      id: `#${nth}`,
      name: name || text,
      value: Number(text),
      whole,
      min: whole ? 1 : 0.01,
      max: 1e9,
    })
  })
  return knobs
}

/** 把几个数换进脚本和参数。源码里的从后往前换，前面的位置不会挪。 */
export function turnKnobs(source: string, inputs: PineInputs, turns: readonly (readonly [Knob, number])[]) {
  const found = literals(source)
  const edits = turns
    .flatMap(([knob, value]) => (knob.kind === 'number' && found[knob.nth] ? [{ ...found[knob.nth]!, value }] : []))
    .sort((a, b) => b.start - a.start)
  let text = source
  for (const edit of edits) {
    const written = edit.text.includes('.') && Number.isInteger(edit.value) ? edit.value.toFixed(1) : String(edit.value)
    text = text.slice(0, edit.start) + written + text.slice(edit.end)
  }
  const next = { ...inputs }
  for (const [knob, value] of turns) if (knob.kind === 'input') next[knob.id] = value
  return { source: text, inputs: next }
}

/** 这几个数在源码里写在哪。参数找它声明的默认值；对不上的交 null，不乱标。 */
export function spotsOf(source: string, schema: readonly PineInput[], knobs: readonly Knob[]) {
  const found = literals(source)
  const list = [...tokens(source, { start: 0, end: source.length })]
  const declared = list.flatMap((token, index) => {
    if (token.text !== 'input' && !/^input\.(int|float)$/.test(token.text)) return []
    let at = index + 1
    if (list[at]?.text === '.') {
      if (!/^(int|float)$/.test(list[at + 1]?.text ?? '')) return []
      at += 2
    }
    if (list[at]?.text !== '(') return []
    at++
    if (list[at]?.text === 'defval' && list[at + 1]?.text === '=') at += 2
    const number = list[at]
    if (!number || !NUMBER.test(number.text)) return []
    // input.int(60 * 24)：只换得掉 60，写回就成了另一个数，不给点。
    const whole = /^[,)]$/.test(list[at + 1]?.text ?? '')
    return [whole ? { start: number.start, end: number.end, value: Number(number.text) } : null]
  })
  const inputs = schema.filter(({ kind }) => kind === 'int' || kind === 'float')
  return knobs.map((knob) => {
    if (knob.kind === 'number') return found[knob.nth] ?? null
    if (declared.length !== inputs.length) return null
    const index = inputs.findIndex(({ id }) => id === knob.id)
    const spot = declared[index]
    return spot && spot.value === inputs[index]!.default ? { start: spot.start, end: spot.end } : null
  })
}
