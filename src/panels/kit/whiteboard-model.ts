// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 失败原因是给 Agent 的回话（协议文字），不随界面语言变 */

// 研究白板的存档模型与规则（纯函数；界面、Agent、存档校验共用，不引 Excalidraw）。
// 场景是 Excalidraw 的元素 JSON（照库的官方做法，元素外形由库定义，这里只查外形与大小）。
// 两层：elements 是已接受的正式元素；proposals 是 Agent 提的建议，没人接受之前不进 elements（产品底线：模型输出只能作为带来源的建议，
// 人工接受后才生效）。接受、拒绝、直接改画布只给人：Agent 经 exec 交的 whiteboard 动作只认 propose（见 store.ts 的 panelAction）。

export type BoardElement = { id: string; type: string; [key: string]: unknown }

/** 一条建议：mermaid 文本和元素骨架（Excalidraw 的 ExcalidrawElementSkeleton）任给一种或两种；remove 是建议删掉的正式元素 id。 */
export type Proposal = {
  id: string
  /** 谁提的：Agent 的授权键（kind:name）；人从界面提的写「人」。 */
  by: string
  at: string
  title?: string
  mermaid?: string
  elements?: BoardElement[]
  remove?: string[]
}

export type Board = { elements: BoardElement[]; proposals: Proposal[] }

export type WhiteboardOp =
  /** 画布上改了：整份正式元素换成这些（只给人；画布的 onChange 发）。 */
  | { op: 'set'; elements: BoardElement[] }
  /** 在正式元素后面追加（面板的「贴品种便签」用；读存档里最新的内容，不会盖掉别处刚写的）。只给人。 */
  | { op: 'append'; elements: BoardElement[] }
  | { op: 'propose'; title?: string; mermaid?: string; elements?: BoardElement[]; remove?: string[] }
  /** 接受：elements 是界面把这条建议转成完整元素（mermaid 与骨架要在浏览器里转）的结果；只有 remove 的建议不用给。只给人。 */
  | { op: 'accept'; id: string; elements?: BoardElement[] }
  | { op: 'reject'; id: string }

export const EMPTY_BOARD: Board = { elements: [], proposals: [] }

// 上限没有实测依据：照 MAX_DRAWINGS_BYTES 的出处，localStorage 整个约 5 MB，整份工作区都在里面，白板取 1 MB 留余地；
// 元素与建议个数按「一张研究图几十到几百个元素」取整。下面所有数（含 MAX_PROPOSAL_ELEMENTS、MAX_MERMAID_CHARS、MAX_TEXT_CHARS 与数值范围）都待定：测量票 #2002，用真实白板量出再调。
export const MAX_BOARD_BYTES = 1_000_000
export const MAX_BOARD_ELEMENTS = 3000
export const MAX_PROPOSALS = 20
export const MAX_PROPOSAL_ELEMENTS = 300
export const MAX_MERMAID_CHARS = 8000
const MAX_TEXT_CHARS = 4000
// 数值范围：坐标、宽高取 ±1e6 场景单位（无限画布平移不到那么远；一屏约 1e3），字号 ≤ 1000，线宽 ≤ 100，一条线的点 ≤ 20000。
// 都没有实测依据（审查实测过 fontSize 1e7 的文字能存进去，元素高 1.15e7，导出与定位会被拖住），只为挡住不合理的值；待定：测量票 #2002。
const MAX_COORD = 1_000_000
const MAX_FONT_SIZE = 1000
const MAX_STROKE_WIDTH = 100
const MAX_POINTS = 20_000
const MAX_ANGLE = 4 * Math.PI // 库里角度在 0..2π，留一圈余地；待定（#2002）
const MAX_OPACITY = 100
const MAX_SCALE = 100

// —— 白板节点（#2402）：Excalidraw 的 embeddable 元素，link 是保留域名下的地址（.invalid 永远解析不到，画布只认这个前缀、不出 iframe），
// 内容在 customData.katana。卡片节点放一份分析定义，打开时按白板的联动组现算；结论节点放一句结论、依据（kref:）、出处与谁定的。
export const NODE_ORIGIN = 'https://katana.invalid'
/** 结论的依据最多几条：一句结论引十几个出处已经读不过来，20 是挡写错的上限（待定，#2002）。 */
export const MAX_NODE_SOURCES = 20
/** 卡片节点的定义最多多少字：同分析组件的 MAX_DEFINITION_CHARS（analysis/definition.ts，64000）。这里不引 analysis，写同一个数。 */
const MAX_NODE_DEFINITION = 64_000

export type CardNode = { kind: 'card'; definition: string; title?: string }
export type ConclusionNode = {
  kind: 'conclusion'
  text: string
  /** 依据：kref: 地址（0043），点了打开原处。 */
  sources: string[]
  /** 出自哪段对话：Agent 的授权键与会话。 */
  from?: { agent: string; session?: string }
  /** 谁定的（人接受时写「人」，Agent 提的写它的授权键）与时刻（ISO）。 */
  by: string
  at: string
}
export type BoardNode = CardNode | ConclusionNode

const shortString = (value: unknown, max: number) =>
  typeof value === 'string' && value.length >= 1 && value.length <= max

function isNodeContent(value: unknown): value is BoardNode {
  if (!isRecord(value)) return false
  if (value.kind === 'card')
    return (
      shortString(value.definition, MAX_NODE_DEFINITION) &&
      (value.title === undefined || shortString(value.title, 200)) &&
      Object.keys(value).every((key) => ['kind', 'definition', 'title'].includes(key))
    )
  if (value.kind === 'conclusion')
    return (
      shortString(value.text, MAX_TEXT_CHARS) &&
      Array.isArray(value.sources) &&
      value.sources.length <= MAX_NODE_SOURCES &&
      value.sources.every((source) => shortString(source, 500) && (source as string).startsWith('kref:')) &&
      (value.from === undefined ||
        (isRecord(value.from) &&
          shortString(value.from.agent, 200) &&
          (value.from.session === undefined || shortString(value.from.session, 200)))) &&
      shortString(value.by, 200) &&
      shortString(value.at, 40) &&
      Object.keys(value).every((key) => ['kind', 'text', 'sources', 'from', 'by', 'at'].includes(key))
    )
  return false
}

/** 节点的地址：只按 kind 分（不带元素 id：建议态与接受时元素会换 id）。 */
export const nodeLink = (kind: BoardNode['kind']) => `${NODE_ORIGIN}/${kind}`
/** 画布用：这个链接是不是白板节点（只认本域名、两种 kind）。 */
export const isNodeLink = (link: unknown) =>
  typeof link === 'string' && /^https:\/\/katana\.invalid\/(card|conclusion)$/.test(link)

/**
 * 元素上的节点内容；不是节点（不是 embeddable、内容外形不对、链接不是这个 kind 的地址）给 null。
 * 链接可以缺（Agent 交的骨架不用写，clean 时补上）；写了就必须对得上。
 */
export function nodeOf(element: BoardElement): BoardNode | null {
  if (element.type !== 'embeddable') return null
  const katana = isRecord(element.customData) ? element.customData.katana : undefined
  if (!isNodeContent(katana)) return null
  const link = element.link
  return link === undefined || link === null || link === nodeLink(katana.kind) ? katana : null
}

// 正式元素的类型：不收图片（文件表不存档）、内嵌网页（外部内容）。建议只收下面 PROPOSAL_TYPES 这几种。
const BOARD_TYPES = new Set([
  'rectangle',
  'diamond',
  'ellipse',
  'arrow',
  'line',
  'freedraw',
  'text',
  'frame',
  'magicframe',
  // 只收白板节点（下面的 isNode）：别的内嵌网页仍不收。
  'embeddable',
])
const PROPOSAL_TYPES = new Set(['rectangle', 'diamond', 'ellipse', 'arrow', 'line', 'text', 'embeddable'])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const inRange = (value: unknown, max: number) =>
  value === undefined || (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= max)

const isPoints = (value: unknown) =>
  value === undefined ||
  (Array.isArray(value) &&
    value.length <= MAX_POINTS &&
    value.every(
      (point) =>
        Array.isArray(point) && point.length >= 2 && inRange(point[0], MAX_COORD) && inRange(point[1], MAX_COORD),
    ))

// 骨架里嵌套的 start / end / label（库转换时才展开）：必须是对象，label 的文字同样限长。
const hasValidNumbers = (value: Record<string, unknown>) =>
  inRange(value.x, MAX_COORD) &&
  inRange(value.y, MAX_COORD) &&
  inRange(value.width, MAX_COORD) &&
  inRange(value.height, MAX_COORD) &&
  inRange(value.fontSize, MAX_FONT_SIZE) &&
  inRange(value.strokeWidth, MAX_STROKE_WIDTH) &&
  inRange(value.angle, MAX_ANGLE) &&
  inRange(value.opacity, MAX_OPACITY) &&
  (value.scale === undefined ||
    (Array.isArray(value.scale) && value.scale.length === 2 && value.scale.every((n) => inRange(n, MAX_SCALE)))) &&
  isPoints(value.points)

const isNested = (value: unknown) =>
  value === undefined ||
  (isRecord(value) &&
    (value.text === undefined || (typeof value.text === 'string' && value.text.length <= MAX_TEXT_CHARS)) &&
    hasValidNumbers(value))

const isElement = (value: unknown, types: ReadonlySet<string>): value is BoardElement =>
  isRecord(value) &&
  (value.type !== 'embeddable' || nodeOf(value as BoardElement) !== null) &&
  typeof value.id === 'string' &&
  value.id.length >= 1 &&
  value.id.length <= 120 &&
  typeof value.type === 'string' &&
  types.has(value.type) &&
  (value.text === undefined || (typeof value.text === 'string' && value.text.length <= MAX_TEXT_CHARS)) &&
  hasValidNumbers(value) &&
  isNested(value.label) &&
  isNested(value.start) &&
  isNested(value.end)

const isIdList = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= MAX_BOARD_ELEMENTS &&
  value.every((id) => typeof id === 'string' && id.length >= 1 && id.length <= 120)

const bytes = (value: unknown) => JSON.stringify(value).length

function isProposal(value: unknown): value is Proposal {
  if (!isRecord(value)) return false
  return (
    typeof value.id === 'string' &&
    value.id.length >= 1 &&
    value.id.length <= 64 &&
    typeof value.by === 'string' &&
    value.by.length <= 200 &&
    typeof value.at === 'string' &&
    value.at.length <= 40 &&
    (value.title === undefined || (typeof value.title === 'string' && value.title.length <= 200)) &&
    (value.mermaid === undefined || (typeof value.mermaid === 'string' && value.mermaid.length <= MAX_MERMAID_CHARS)) &&
    (value.elements === undefined ||
      (Array.isArray(value.elements) &&
        value.elements.length <= MAX_PROPOSAL_ELEMENTS &&
        value.elements.every((element) => isElement(element, PROPOSAL_TYPES)))) &&
    (value.remove === undefined || isIdList(value.remove)) &&
    (value.mermaid !== undefined || value.elements !== undefined || value.remove !== undefined)
  )
}

/** 存档里的白板：只查外形与大小（工作区读档用）。 */
export function isBoard(value: unknown): value is Board {
  if (!isRecord(value)) return false
  const ids = new Set<string>()
  return (
    Array.isArray(value.elements) &&
    value.elements.length <= MAX_BOARD_ELEMENTS &&
    value.elements.every((element) => {
      if (!isElement(element, BOARD_TYPES) || ids.has(element.id)) return false
      ids.add(element.id)
      return true
    }) &&
    Array.isArray(value.proposals) &&
    value.proposals.length <= MAX_PROPOSALS &&
    value.proposals.every(isProposal) &&
    bytes(value) <= MAX_BOARD_BYTES
  )
}

/** 去掉元素上不该进来的东西：外链（Agent 的文字是外部内容，不让它在画布上放可点的链接）与自带的 customData。 */
function clean(element: BoardElement): BoardElement {
  const { link: _link, customData: _customData, ...rest } = element
  // 白板节点（#2402）：链接与 customData.katana 是节点本身，校验过的留下；customData 里别的键照样丢掉。
  const node = nodeOf(element)
  return node
    ? ({ ...rest, link: nodeLink(node.kind), customData: { katana: node } } as BoardElement)
    : (rest as BoardElement)
}

function stampConclusion(element: BoardElement, context: { by: string; at: string }): BoardElement {
  const katana = isRecord(element?.customData) ? element.customData.katana : undefined
  return element?.type === 'embeddable' && isRecord(katana) && katana.kind === 'conclusion'
    ? { ...element, customData: { katana: { ...katana, by: context.by, at: context.at } } }
    : element
}

export type BoardResult = { ok: true; board: Board; id?: string } | { ok: false; message: string }
const fail = (message: string): BoardResult => ({ ok: false, message })

/**
 * 白板动作的规则。by 是提建议的人（授权键或「人」）；at、newId 由调用方给（纯函数不取时间和随机数）。
 * 谁能调哪个动作不在这里管：Agent 只能 propose，由 store.ts 的 panelAction 在入口拦。
 */
export function applyWhiteboard(
  board: Board | undefined,
  action: WhiteboardOp,
  context: { by: string; at: string; newId: () => string },
): BoardResult {
  const current = board ?? EMPTY_BOARD
  switch (action.op) {
    case 'set': {
      if (!Array.isArray(action.elements)) return fail('elements 要是数组')
      const elements = action.elements.filter((element) => element?.isDeleted !== true)
      const next = { ...current, elements }
      return isBoard(next) ? { ok: true, board: next } : fail('白板太大，或元素的外形不对，存不下')
    }
    case 'append': {
      if (!Array.isArray(action.elements)) return fail('elements 要是数组')
      const next = { ...current, elements: [...current.elements, ...action.elements.map(clean)] }
      return isBoard(next) ? { ok: true, board: next } : fail('白板太大，或元素的外形不对，存不下')
    }
    case 'propose': {
      if (current.proposals.length >= MAX_PROPOSALS)
        return fail(`待处理的建议已有 ${MAX_PROPOSALS} 条，先接受或拒绝一些`)
      const { mermaid, remove } = action
      // 结论节点的「谁、什么时候」由这里写，不信 Agent 自己填的。
      const elements = action.elements?.map((element) => clean(stampConclusion(element, context)))
      if (mermaid === undefined && elements === undefined && remove === undefined)
        return fail('建议要带 mermaid、elements、remove 之一')
      const known = new Set(current.elements.map((element) => element.id))
      if (remove?.some((id) => !known.has(id))) return fail('remove 里有不在白板上的元素')
      const proposal: Proposal = {
        id: context.newId(),
        by: context.by,
        at: context.at,
        ...(action.title ? { title: action.title.slice(0, 200) } : {}),
        ...(mermaid === undefined ? {} : { mermaid }),
        ...(elements === undefined ? {} : { elements }),
        ...(remove === undefined ? {} : { remove }),
      }
      if (!isProposal(proposal))
        return fail(
          '建议的外形不对：元素只收 rectangle、diamond、ellipse、arrow、line、text 与白板节点（embeddable），mermaid 不超过 8000 字',
        )
      const next = { ...current, proposals: [...current.proposals, proposal] }
      return bytes(next) > MAX_BOARD_BYTES
        ? fail('白板太大，存不下这条建议')
        : { ok: true, board: next, id: proposal.id }
    }
    case 'accept': {
      const proposal = current.proposals.find((item) => item.id === action.id)
      if (!proposal) return fail('没有这条建议（可能已被处理）')
      const needsElements = proposal.mermaid !== undefined || proposal.elements !== undefined
      if (needsElements && !Array.isArray(action.elements)) return fail('接受带内容的建议要交转好的元素')
      const added = (action.elements ?? []).map(clean)
      const removed = new Set(proposal.remove ?? [])
      const kept = current.elements.filter((element) => !removed.has(element.id))
      const next: Board = {
        elements: [...kept, ...added],
        proposals: current.proposals.filter((item) => item.id !== proposal.id),
      }
      return isBoard(next) ? { ok: true, board: next } : fail('白板太大，或元素的外形不对，存不下')
    }
    case 'reject': {
      if (!current.proposals.some((item) => item.id === action.id)) return fail('没有这条建议（可能已被处理）')
      return { ok: true, board: { ...current, proposals: current.proposals.filter((item) => item.id !== action.id) } }
    }
    default:
      return fail('白板动作只有 set、append、propose、accept、reject')
  }
}

const round = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : undefined)

/**
 * 给模型看的精简内容：元素类型、文字、位置、连线关系；画在形状里的文字并进那个形状。建议单独列出，写明是谁提的、还没接受。
 * 模型读到的是画布上人写的字（外部内容，网关按 trust 记）。
 */
function nodeSummary(element: BoardElement) {
  const node = nodeOf(element)
  if (!node) return {}
  return node.kind === 'conclusion'
    ? { node: 'conclusion' as const, text: node.text, sources: node.sources, decidedBy: node.by, decidedAt: node.at }
    : { node: 'card' as const, ...(node.title ? { text: node.title } : {}) }
}

export function summarizeBoard(board: Board | undefined) {
  const current = board ?? EMPTY_BOARD
  const labels = new Map<string, string>()
  for (const element of current.elements)
    if (element.type === 'text' && typeof element.containerId === 'string' && typeof element.text === 'string')
      labels.set(element.containerId, element.text)
  const elements = current.elements
    .filter((element) => !(element.type === 'text' && typeof element.containerId === 'string'))
    .map((element) => {
      const start = isRecord(element.startBinding) ? element.startBinding.elementId : undefined
      const end = isRecord(element.endBinding) ? element.endBinding.elementId : undefined
      const text = element.type === 'text' ? element.text : labels.get(element.id)
      return {
        id: element.id,
        type: element.type,
        ...(typeof text === 'string' ? { text } : {}),
        x: round(element.x),
        y: round(element.y),
        width: round(element.width),
        height: round(element.height),
        ...(typeof start === 'string' ? { from: start } : {}),
        ...(typeof end === 'string' ? { to: end } : {}),
        // 白板节点：结论给原文与依据，卡片给标题（定义太长，不给模型看全文）。
        ...nodeSummary(element),
      }
    })
  const proposals = current.proposals.map((proposal) => ({
    id: proposal.id,
    by: proposal.by,
    at: proposal.at,
    accepted: false as const,
    ...(proposal.title ? { title: proposal.title } : {}),
    ...(proposal.mermaid === undefined ? {} : { mermaid: proposal.mermaid }),
    ...(proposal.elements === undefined ? {} : { elements: proposal.elements }),
    ...(proposal.remove === undefined ? {} : { remove: proposal.remove }),
  }))
  return { elements, proposals }
}

/** 节点的默认大小（场景单位）：卡片放得下一张小表或一张图，结论放得下三四行字。视觉取值，待定（#2002）。 */
export const NODE_SIZE = { card: { width: 480, height: 320 }, conclusion: { width: 360, height: 160 } } as const
/** 新节点放在现有内容右边，隔这么远。 */
const NODE_GAP = 40

/** 新节点的落点：现有正式元素外框的右边、顶边对齐；空白板落在原点。 */
export function nextSlot(board: Board | undefined): { x: number; y: number } {
  let maxX: number | null = null
  let minY: number | null = null
  for (const element of (board ?? EMPTY_BOARD).elements) {
    const { x, y, width } = element as { x?: unknown; y?: unknown; width?: unknown }
    if (typeof x !== 'number' || typeof y !== 'number') continue
    const right = x + (typeof width === 'number' ? width : 0)
    maxX = maxX === null ? right : Math.max(maxX, right)
    minY = minY === null ? y : Math.min(minY, y)
  }
  return maxX === null ? { x: 0, y: 0 } : { x: maxX + NODE_GAP, y: minY ?? 0 }
}

/**
 * 一个白板节点的完整元素（Excalidraw 的 embeddable 外形；字段照库的 newEmbeddableElement 默认值，2026-11-27 读 0.18.1 的 dist）。
 * id 由调用方给（纯函数不取随机数）；at 是左上角。
 */
export function nodeElement(node: BoardNode, id: string, at: { x: number; y: number }): BoardElement {
  const size = NODE_SIZE[node.kind]
  return {
    id,
    type: 'embeddable',
    x: at.x,
    y: at.y,
    width: size.width,
    height: size.height,
    angle: 0,
    strokeColor: '#6e6e6e',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 1,
    strokeStyle: 'solid',
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: 1,
    version: 1,
    versionNonce: 1,
    isDeleted: false,
    boundElements: null,
    updated: 1,
    locked: false,
    link: nodeLink(node.kind),
    customData: { katana: node },
  }
}
