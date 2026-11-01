// SPDX-License-Identifier: AGPL-3.0-only

// 文案的三类和三个翻译开关（#1506，规格 #1460 实现决定 7；照 Blender 偏好设置 Interface › Translation 的 Tooltips / Interface / New Data）。
// 关掉某一类 = 那一类文案显示源文（zh-CN），其余照当前语言（catalogs.ts 合并时处理）。
//
// 怎么分类（选了 Lingui 的 message context，显式 id 前缀只给已经用显式 id 的文案）：
// - 提示（tooltip）：悬停提示、说明文字。写 `t({ message: '…', context: 'tooltip' })`；显式 id 的，最后一段是 description / tip / tooltip / hint。
// - 新建数据的名字（newdata）：创建时不写死、显示时再翻的默认名。写 `context: 'newdata'`；显式 id 的，以 `newdata.` 开头。
// - 界面（interface）：其余全部（菜单、按钮、标签……）。不用标，没标的就是它。
// 为什么用 context 而不用 id 前缀：批量搬迁（规格第 7 条）时，源文当 id 的写法不变，只在需要的地方多写一个 context，不用给每条文案想 id；
// context 也进 id 的哈希，同一句中文在「按钮」和「提示」里可以有不同的英文。代价是 Lingui 编译后的目录没有上下文，
// 所以构建时由 scripts/message-classes-plugin.ts 从所有源语言目录（zh-CN.po）里抽出带这两种上下文的 id（虚拟模块 virtual:message-classes）。

export const MESSAGE_CLASSES = ['interface', 'tooltip', 'newdata'] as const
export type MessageClass = (typeof MESSAGE_CLASSES)[number]

/** 三个翻译开关：true 是照当前语言翻，false 是这一类显示源文。 */
export type TranslateFlags = Readonly<Record<MessageClass, boolean>>
export const ALL_TRANSLATED: TranslateFlags = { interface: true, tooltip: true, newdata: true }

/** 存档里读出来的值 → 开关；缺的或不是布尔的项取默认（开）。 */
export function decodeTranslateFlags(value: unknown): TranslateFlags {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ALL_TRANSLATED
  const raw = value as Record<string, unknown>
  const flag = (name: MessageClass) => raw[name] !== false
  return { interface: flag('interface'), tooltip: flag('tooltip'), newdata: flag('newdata') }
}

export const sameTranslateFlags = (a: TranslateFlags, b: TranslateFlags): boolean =>
  MESSAGE_CLASSES.every((name) => a[name] === b[name])

export interface ClassIndex {
  readonly tooltip: ReadonlySet<string>
  readonly newdata: ReadonlySet<string>
}
export const EMPTY_CLASS_INDEX: ClassIndex = { tooltip: new Set(), newdata: new Set() }

/** 构建时生成的 id 是 6 个 base64url 字符；显式 id 按约定带点，分不混。 */
const TOOLTIP_TAIL = new Set(['description', 'tip', 'tooltip', 'hint'])

/** 一条文案（按最终 id）属于哪一类。 */
export function classOf(id: string, index: ClassIndex): MessageClass {
  if (index.tooltip.has(id)) return 'tooltip'
  if (index.newdata.has(id)) return 'newdata'
  if (!id.includes('.')) return 'interface'
  if (id.startsWith('newdata.')) return 'newdata'
  return TOOLTIP_TAIL.has(id.slice(id.lastIndexOf('.') + 1)) ? 'tooltip' : 'interface'
}
