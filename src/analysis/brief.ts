// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { DatasetCell, DatasetTable } from '@katanaview/market/wire'

// 稿件（#2165，设计 #1802）：Agent 在回复或报告里交一个 katana-brief 代码块，句子里的数一律经「槽位」由平台从数据集里取，
// 没有引用、引用解析不到、句式里手写了数字、带网址的句子不显示并写明原因；显示出来的句子带它引的那几行，连同数据时点冻结。
// 这一刀只有稿的解析、取数、冻结与 Markdown 导出；格子里的接受 / 改 / 退回、明日验证见 #2165 的其余部分。
// 已知漏洞（#1802 已写明）：汉字数字（「三连板」）查不出。

export type BriefCite = { dataset: string; params?: Record<string, unknown>; key?: string }
export type BriefSlot =
  | { cite: string; column: string; format?: 'percent' | 'price' | 'number' | 'compact' | 'text' }
  | { cite: string; count: true }
export type BriefSentence = { text: string; slots?: Record<string, BriefSlot>; cites?: string[] }
export type BriefDoc = {
  module: 'morning' | 'recap' | 'nextDay'
  tradeDate: string
  sections: { title: string; sentences: BriefSentence[] }[]
  cites: Record<string, BriefCite>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 代码块正文 → 稿；格式不对回原因。大小上限同分析工具定义（64,000 字符）。 */
export function parseBrief(text: string): { ok: true; doc: BriefDoc } | { ok: false; error: string } {
  if (text.length > 64_000) return { ok: false, error: t`稿太长（超过 64000 字符）` }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: t`不是合法的 JSON` }
  }
  if (!isRecord(raw)) return { ok: false, error: t`顶层要是一个对象` }
  if (raw.module !== 'morning' && raw.module !== 'recap' && raw.module !== 'nextDay')
    return { ok: false, error: t`module 要是 morning、recap 或 nextDay` }
  if (typeof raw.tradeDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.tradeDate))
    return { ok: false, error: t`tradeDate 要写成 YYYY-MM-DD` }
  if (!Array.isArray(raw.sections)) return { ok: false, error: t`sections 要是数组` }
  const cites = isRecord(raw.cites) ? raw.cites : {}
  const sections: BriefDoc['sections'] = []
  for (const section of raw.sections) {
    if (!isRecord(section) || typeof section.title !== 'string' || !Array.isArray(section.sentences))
      return { ok: false, error: t`每一节要有 title 和 sentences` }
    const sentences: BriefSentence[] = []
    for (const sentence of section.sentences) {
      if (!isRecord(sentence) || typeof sentence.text !== 'string') return { ok: false, error: t`每一句要有 text` }
      sentences.push({
        text: sentence.text,
        ...(isRecord(sentence.slots) ? { slots: sentence.slots as Record<string, BriefSlot> } : {}),
        ...(Array.isArray(sentence.cites) ? { cites: sentence.cites.filter((c) => typeof c === 'string') } : {}),
      })
    }
    sections.push({ title: section.title, sentences })
  }
  const parsedCites: Record<string, BriefCite> = {}
  for (const [name, cite] of Object.entries(cites)) {
    if (!isRecord(cite) || typeof cite.dataset !== 'string') return { ok: false, error: t`引用 ${name} 要有 dataset` }
    parsedCites[name] = {
      dataset: cite.dataset,
      ...(isRecord(cite.params) ? { params: cite.params } : {}),
      ...(typeof cite.key === 'string' ? { key: cite.key } : {}),
    }
  }
  return { ok: true, doc: { module: raw.module, tradeDate: raw.tradeDate, sections, cites: parsedCites } }
}

/** 冻结进稿里的引用：只留被引的那几行，连同表描述的时点与来源。 */
export type FrozenCite = {
  dataset: string
  params: Record<string, unknown>
  asOf: number
  availableAt: number
  provider: string
  rows: Record<string, DatasetCell>[]
}

export type ShownSentence = { text: string; cites: string[] }
export type HiddenSentence = { text: string; reason: string }
export type ResolvedBrief = {
  module: BriefDoc['module']
  tradeDate: string
  sections: { title: string; sentences: ShownSentence[] }[]
  hidden: HiddenSentence[]
  frozen: Record<string, FrozenCite>
}

export type BriefLoader = {
  /** 取一张表；取不到抛错（原因进「没显示」）。 */
  load(dataset: string, params: Record<string, unknown>): Promise<DatasetTable>
  /** 数据集里 role 为 key 的那一列；不知道回 undefined。 */
  keyColumn(dataset: string): string | undefined
}

const PLACEHOLDER = /\{([A-Za-z_][\w]*)\}/g
const DIGIT = /[0-9０-９%％]/
const URL = /https?:\/\/|www\./i

const compact = (value: number): string => {
  const abs = Math.abs(value)
  if (abs >= 1e8) return t`${(value / 1e8).toFixed(2)}亿`
  if (abs >= 1e4) return t`${(value / 1e4).toFixed(2)}万`
  return String(value)
}

function format(value: DatasetCell, how: NonNullable<Extract<BriefSlot, { column: string }>['format']> | undefined) {
  if (how === 'text' || typeof value !== 'number') return String(value)
  if (how === 'percent') return `${value.toFixed(2)}%`
  if (how === 'price') return value.toFixed(2)
  if (how === 'compact') return compact(value)
  return Number.isInteger(value) ? String(value) : value.toFixed(2)
}

/** 数据集里的百分比列是「3.66 表示 3.66%」，percent 槽位原样加 % 号，不再换算。 */
export async function resolveBrief(doc: BriefDoc, loader: BriefLoader): Promise<ResolvedBrief> {
  const tables = new Map<string, Promise<DatasetTable>>()
  const tableOf = (name: string) => {
    const cite = doc.cites[name]!
    const id = JSON.stringify([cite.dataset, cite.params ?? {}])
    if (!tables.has(id)) tables.set(id, loader.load(cite.dataset, cite.params ?? {}))
    return tables.get(id)!
  }
  const frozen: ResolvedBrief['frozen'] = {}
  const rowsOf = async (name: string) => {
    const cite = doc.cites[name]
    if (!cite) throw new Error(t`引用 ${name} 在 cites 里没有`)
    const table = await tableOf(name).catch((error: unknown) => {
      throw new Error(t`${cite.dataset} 取不到：${error instanceof Error ? error.message : String(error)}`)
    })
    let rows = table.rows
    if (cite.key !== undefined) {
      const column = loader.keyColumn(cite.dataset)
      if (!column) throw new Error(t`${cite.dataset} 不知道哪一列是键`)
      rows = rows.filter((row) => String(row[column]) === cite.key)
      if (rows.length === 0) throw new Error(t`${cite.dataset} 里没有键为 ${cite.key} 的那一行`)
    }
    return { table, rows, cite }
  }
  const freeze = (name: string, table: DatasetTable, cite: BriefCite, rows: DatasetTable['rows']) => {
    const kept = frozen[name]?.rows ?? []
    frozen[name] = {
      dataset: cite.dataset,
      params: cite.params ?? {},
      asOf: table.asOf,
      availableAt: table.availableAt,
      provider: table.source.provider,
      rows: [...kept, ...rows.filter((row) => !kept.includes(row))],
    }
  }

  const hidden: HiddenSentence[] = []
  const sections: ResolvedBrief['sections'] = []
  for (const section of doc.sections) {
    const shown: ShownSentence[] = []
    for (const sentence of section.sentences) {
      const reject = (reason: string) => hidden.push({ text: sentence.text, reason })
      const slots = sentence.slots ?? {}
      if (Object.keys(slots).length === 0 && (sentence.cites ?? []).length === 0) {
        reject(t`没有引用`)
        continue
      }
      if (DIGIT.test(sentence.text.replace(PLACEHOLDER, ''))) {
        reject(t`句式里写了数字：数只能经槽位由平台填`)
        continue
      }
      if (URL.test(sentence.text)) {
        reject(t`句式里带网址`)
        continue
      }
      try {
        const used = new Set<string>(sentence.cites ?? [])
        const values: Record<string, string> = {}
        const pending: [string, DatasetTable, BriefCite, DatasetTable['rows']][] = []
        for (const [name, slot] of Object.entries(slots)) {
          const { table, rows, cite } = await rowsOf(slot.cite)
          used.add(slot.cite)
          pending.push([slot.cite, table, cite, rows])
          if ('count' in slot) values[name] = String(rows.length)
          else {
            const row = rows[0]
            if (!row || !(slot.column in row)) throw new Error(t`${cite.dataset} 里没有 ${slot.column} 这一列或这一行`)
            const value = row[slot.column]!
            if (value === null) throw new Error(t`${cite.dataset} 的 ${slot.column} 是空的`)
            values[name] = format(value, slot.format)
          }
        }
        for (const name of sentence.cites ?? []) {
          const { table, rows, cite } = await rowsOf(name)
          pending.push([name, table, cite, rows])
        }
        const missing = [...sentence.text.matchAll(PLACEHOLDER)].find((match) => !(match[1]! in values))
        const holder = missing ? `{${missing[1]}}` : ''
        if (missing) throw new Error(t`占位 ${holder} 没有对应的槽位`)
        for (const [name, table, cite, rows] of pending) freeze(name, table, cite, rows)
        shown.push({ text: sentence.text.replace(PLACEHOLDER, (_, name: string) => values[name]!), cites: [...used] })
      } catch (error) {
        reject(error instanceof Error ? error.message : String(error))
      }
    }
    if (shown.length > 0) sections.push({ title: section.title, sentences: shown })
  }
  return { module: doc.module, tradeDate: doc.tradeDate, sections, hidden, frozen }
}

/** 导出 Markdown：标题、节、句子，句末 [^n] 脚注写数据集、参数、数据时点与来源（冻结的那一份）。 */
export function briefMarkdown(brief: ResolvedBrief, title: string): string {
  const order: string[] = []
  const lines = [`# ${title}`, '']
  for (const section of brief.sections) {
    lines.push(`## ${section.title}`, '')
    for (const sentence of section.sentences) {
      const marks = sentence.cites.map((name) => {
        if (!order.includes(name)) order.push(name)
        return `[^${order.indexOf(name) + 1}]`
      })
      lines.push(`${sentence.text}${marks.join('')}`, '')
    }
  }
  order.forEach((name, index) => {
    const cite = brief.frozen[name]!
    lines.push(
      t`[^${index + 1}]: ${cite.dataset} ${JSON.stringify(cite.params)} · 数据时点 ${new Date(cite.asOf).toISOString()} · 来源 ${cite.provider}`,
    )
  })
  if (brief.hidden.length > 0) lines.push('', t`${brief.hidden.length} 句没显示。`)
  return `${lines.join('\n')}\n`
}
