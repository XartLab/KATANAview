// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'

// 指标脚本的定义（决策记录 0036）：一段 AssemblyScript 源码 + 一份声明。声明说画什么（叠主图还是副图、每个输出槽画成什么、什么颜色）
// 和有哪些参数（图层设置里调），代码读参数、往槽里写数。先校验声明，校验不过不编译。纯函数。

/** 指标脚本图层的 ref：定义文本存在图层的 script 上（图表面板与对话里的脚本卡共用）。 */
export const SCRIPT_REF = 'script'

export const OUTPUT_KINDS = ['line', 'step', 'histogram', 'columns', 'circles', 'marker'] as const
export type OutputKind = (typeof OUTPUT_KINDS)[number]

export type ScriptOutput = { title: string; kind: OutputKind; color: string }

export const INPUT_TYPES = ['int', 'float', 'bool', 'enum'] as const
export type InputType = (typeof INPUT_TYPES)[number]

/**
 * 参数（照 Pine 的 input.int / input.float / input.bool / input.string(options)）：图层设置里调，脚本里 `input(i)` 读第 i 个的值。
 * bool 读到 1 或 0，enum 读到选中的那项在 options 里的序号。int、float 没给 min、max 时不限（±1e9）。
 */
export type ScriptInput =
  | { key: string; title: string; type: 'int' | 'float'; default: number; min: number; max: number; step: number }
  | { key: string; title: string; type: 'bool'; default: boolean }
  | { key: string; title: string; type: 'enum'; default: string; options: string[] }

export type ScriptDefinition = {
  title: string
  /** 叠在主图上（价格坐标），否则开一格副图。 */
  overlay: boolean
  /** 第 i 个是 `out(i, 值)` 的那个槽。 */
  outputs: ScriptOutput[]
  inputs: ScriptInput[]
  source: string
}

export type ScriptCheck = { ok: true; definition: ScriptDefinition } | { ok: false; problems: string[] }

export const MAX_SCRIPT_CHARS = 32_000
export const MAX_OUTPUTS = 16
export const MAX_INPUTS = 16
const MAX_TITLE = 64
const UNBOUNDED = 1e9
const MAX_OPTIONS = 16
// 参数的键存进图层的参数表（键最长 32、字符串值最长 32，见 panels/kit/config.ts 的 isLayerParams）；color_ 开头的留给输出的颜色。
const KEY = /^[a-z][a-z0-9_]{0,23}$/i
const isOption = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 32

/** 第 index 个输出的颜色在图层参数表里的键（图层设置里改线的颜色，照 TradingView 的「样式」）。 */
export const outputColorKey = (index: number) => `color_${index}`
// 颜色只收 #rrggbb：图层设置里的取色器只认这一种（改线的颜色时从它开始）。
const COLOR = /^#[0-9a-f]{6}$/i

const isTitle = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_TITLE

// 词表：声明里每个字段一行（名字、适用于哪些 kind、读取与校验、一句给 Agent 的说明）。校验（checkScript）与给 Agent 的说明（agent-guide.ts）
// 都只从这两张表读，加一个词只在表里加一行（外加 ScriptOutput / ScriptDefinition 里的类型字段）。
// 校验的顺序就是表的顺序：要引用别的字段的词（顶层词读 record，输出词读 at.outputs），放在它引用的词后面；说明按词列出，取值、上限从上面的常量读，跟校验永远对得上。
export type WordRead<T> = { value?: T; problems: string[] }
type OutputAt = { index: number; outputs: unknown[] }
export type OutputWord = {
  name: string
  /** 适用于哪些 kind；'all' 是每种都能用。 */
  kinds: readonly OutputKind[] | 'all'
  note: string
  read: (raw: unknown, at: OutputAt) => WordRead<unknown>
}
export type DefinitionWord = {
  name: string
  note: string
  /** record 是整份原始定义对象（未校验的原始值），要引用别的字段的词用它。 */
  read: (raw: unknown, record: Record<string, unknown>) => WordRead<unknown>
}

/* oxlint-disable katana-i18n/no-cjk-literal -- note 是发给 Agent 的格式说明、不是界面文案（同 agent-guide.ts），不随界面语言变 */
export const OUTPUT_WORDS: readonly OutputWord[] = [
  {
    name: 'title',
    kinds: 'all',
    note: `名字，1 到 ${MAX_TITLE} 个字（图例、数据窗口和报错里用）`,
    read: (raw, { index }) =>
      isTitle(raw)
        ? { value: raw.trim(), problems: [] }
        : { problems: [t`输出 ${index} 的 title 要是 1 到 ${MAX_TITLE} 个字的名字`] },
  },
  {
    name: 'kind',
    kinds: 'all',
    note: `画法，${OUTPUT_KINDS.join('|')}（marker 在有值的那根上画一个点）`,
    read: (raw, { index }) =>
      OUTPUT_KINDS.includes(raw as OutputKind)
        ? { value: raw, problems: [] }
        : { problems: [t`输出 ${index} 的 kind 只能是 ${OUTPUT_KINDS.join(', ')}`] },
  },
  {
    name: 'color',
    kinds: 'all',
    note: '颜色，#rrggbb',
    read: (raw, { index }) =>
      typeof raw === 'string' && COLOR.test(raw)
        ? { value: raw, problems: [] }
        : { problems: [t`输出 ${index} 的 color 要是 #rrggbb 形式的颜色（如 #e85a12）`] },
  },
]

export const DEFINITION_WORDS: readonly DefinitionWord[] = [
  {
    name: 'title',
    note: `指标的名字，1 到 ${MAX_TITLE} 个字`,
    read: (raw) =>
      isTitle(raw) ? { value: raw.trim(), problems: [] } : { problems: [t`title 要是 1 到 ${MAX_TITLE} 个字的名字`] },
  },
  {
    name: 'overlay',
    note: 'true（默认）叠在主图上，用价格坐标；数值不是价格（如震荡指标）写 false，开一格副图',
    read: (raw) =>
      raw === undefined || typeof raw === 'boolean'
        ? { value: raw !== false, problems: [] }
        : { problems: [t`overlay 要是 true 或 false`] },
  },
  {
    name: 'source',
    note: '脚本的 AssemblyScript 源码（JSON 字符串，换行写 \\n）',
    read: (raw) =>
      typeof raw === 'string' && raw.trim() !== ''
        ? { value: raw, problems: [] }
        : { problems: [t`source 要是脚本的源码`] },
  },
  {
    name: 'outputs',
    note: `输出清单，1 到 ${MAX_OUTPUTS} 个，第 i 个对应 out(i, …)；每项的词见下`,
    read: (raw) => {
      if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_OUTPUTS)
        return { problems: [t`outputs 要有 1 到 ${MAX_OUTPUTS} 个输出`] }
      const problems: string[] = []
      const value = raw.map((output: unknown, index) => {
        const item = (typeof output === 'object' && output !== null ? output : {}) as Record<string, unknown>
        const read: Record<string, unknown> = {}
        for (const word of OUTPUT_WORDS) {
          const result = word.read(item[word.name], { index, outputs: raw })
          problems.push(...result.problems)
          if (result.value !== undefined) read[word.name] = result.value
        }
        return read
      })
      return { value, problems }
    },
  },
  {
    name: 'inputs',
    note:
      `参数清单（可不写），最多 ${MAX_INPUTS} 个，第 i 个用 input(i: i32): f64 读；每个 { "key"（英文名）, "title", "type", "default", … }，` +
      `type 是 ${INPUT_TYPES.join('|')}：int、float 可给 min、max、step；bool 读到 1 或 0；enum 给 options（字符串清单），读到选中项的序号。` +
      '周期、倍数、开关这类用户可能想调的数写成参数，不写死',
    read: (raw) => {
      const problems: string[] = []
      const value = checkInputs(raw, problems)
      return { value, problems }
    },
  },
]
/* oxlint-enable katana-i18n/no-cjk-literal */

/** 按表的顺序逐词读 record，返回读到的值与全部报错。 */
export function readWords(
  words: readonly DefinitionWord[],
  record: Record<string, unknown>,
): { read: Record<string, unknown>; problems: string[] } {
  const problems: string[] = []
  const read: Record<string, unknown> = {}
  for (const word of words) {
    const result = word.read(record[word.name], record)
    problems.push(...result.problems)
    read[word.name] = result.value
  }
  return { read, problems }
}

export function checkScript(value: unknown): ScriptCheck {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { ok: false, problems: [t`定义要是一个对象`] }
  const { read, problems } = readWords(DEFINITION_WORDS, value as Record<string, unknown>)
  if (problems.length > 0) return { ok: false, problems }
  return { ok: true, definition: read as ScriptDefinition }
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function checkInputs(value: unknown, problems: string[]): ScriptInput[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_INPUTS) {
    problems.push(t`inputs 要是最多 ${MAX_INPUTS} 个参数的清单`)
    return []
  }
  const seen = new Set<string>()
  return value.flatMap((input: unknown, index): ScriptInput[] => {
    const item = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
    const before = problems.length
    const key = item.key
    if (typeof key !== 'string' || !KEY.test(key) || key.startsWith('color_') || seen.has(key))
      problems.push(
        t`参数 ${index} 的 key 要是不重复的英文名（字母开头，最多 24 个字母、数字或下划线，不用 color_ 开头）`,
      )
    else seen.add(key)
    if (!isTitle(item.title)) problems.push(t`参数 ${index} 的 title 要是 1 到 ${MAX_TITLE} 个字的名字`)
    const type = item.type as InputType
    if (!INPUT_TYPES.includes(type)) {
      problems.push(t`参数 ${index} 的 type 只能是 ${INPUT_TYPES.join(', ')}`)
      return []
    }
    if (type === 'bool') {
      if (typeof item.default !== 'boolean') problems.push(t`参数 ${index} 的 default 要是 true 或 false`)
      return problems.length > before
        ? []
        : [{ key: key as string, title: (item.title as string).trim(), type, default: item.default as boolean }]
    }
    if (type === 'enum') {
      const options = item.options
      if (!Array.isArray(options) || options.length < 2 || options.length > MAX_OPTIONS || !options.every(isOption))
        problems.push(t`参数 ${index} 的 options 要有 2 到 ${MAX_OPTIONS} 项，每项 1 到 32 个字`)
      else if (typeof item.default !== 'string' || !options.includes(item.default))
        problems.push(t`参数 ${index} 的 default 要是 options 里的一项`)
      return problems.length > before
        ? []
        : [
            {
              key: key as string,
              title: (item.title as string).trim(),
              type,
              default: item.default as string,
              options: options as string[],
            },
          ]
    }
    const min = item.min === undefined ? -UNBOUNDED : item.min
    const max = item.max === undefined ? UNBOUNDED : item.max
    const step = item.step === undefined ? (type === 'int' ? 1 : 0.1) : item.step
    if (!isNumber(item.default)) problems.push(t`参数 ${index} 的 default 要是数`)
    else if (type === 'int' && !Number.isInteger(item.default)) problems.push(t`参数 ${index} 的 default 要是整数`)
    if (!isNumber(min) || !isNumber(max) || min > max || !isNumber(step) || step <= 0)
      problems.push(t`参数 ${index} 的 min、max、step 要是数，min 不大于 max，step 大于 0`)
    else if (isNumber(item.default) && (item.default < min || item.default > max))
      problems.push(t`参数 ${index} 的 default 要在 min 与 max 之间`)
    return problems.length > before
      ? []
      : [
          {
            key: key as string,
            title: (item.title as string).trim(),
            type,
            default: item.default as number,
            min: min as number,
            max: max as number,
            step: step as number,
          },
        ]
  })
}

/** 存在图层上的是 JSON 文本。 */
export function parseScript(text: string): ScriptCheck {
  if (text.length > MAX_SCRIPT_CHARS) return { ok: false, problems: [t`定义太长（最多 ${MAX_SCRIPT_CHARS} 个字）`] }
  try {
    return checkScript(JSON.parse(text))
  } catch (error) {
    return { ok: false, problems: [t`不是合法的 JSON：${error instanceof Error ? error.message : String(error)}`] }
  }
}
