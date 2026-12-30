// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { SIM_INSTRUMENTS, simBars } from '@katanaview/market/sim'
import { describeDataset, type DatasetRow, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { loadNewsTape } from './fake-newsnow.ts'

// 对齐 example-packs/news/runner 的 feedParams、FIELDS 和一分钟刷新间隔。
const filters = z.strictObject({
  limit: z.number().int().min(1).max(200).optional(),
  cursor: z.string().regex(/^\d+$/).optional(),
  from: z.number().int().nonnegative().optional(),
  to: z.number().int().nonnegative().optional(),
  market: z.enum(['cn', 'us', 'crypto']).optional(),
  tradeDate: z.string().optional(),
  tradeDateFrom: z.string().optional(),
  tradeDateTo: z.string().optional(),
  source: z.string().optional(),
  category: z.string().optional(),
  symbol: z.string().optional(),
  impact: z.string().optional(),
  direction: z.string().optional(),
  theme: z.string().optional(),
  q: z.string().optional(),
})

export const simNewsSpec = describeDataset(
  {
    id: 'news.feed',
    name: 'Simulated news feed',
    shape: 'event',
    params: filters,
    fields: [
      { name: 'time', label: 'Time', type: 'time', role: 'time' },
      { name: 'firstSeenAt', label: 'First seen', type: 'time', role: 'time' },
      { name: 'source', label: 'Source', type: 'text', role: 'category' },
      { name: 'sourceId', label: 'Source id', type: 'text', role: 'category' },
      { name: 'title', label: 'Title', type: 'text', role: 'label' },
      { name: 'url', label: 'Link', type: 'text', role: 'label' },
      { name: 'timeBasis', label: 'Time basis', type: 'text', role: 'category' },
      { name: 'seq', label: 'Sequence', type: 'number', role: 'label' },
      { name: 'groupId', label: 'Group', type: 'number', role: 'label' },
      { name: 'sourcesCount', label: 'Sources in group', type: 'number', role: 'label' },
      { name: 'category', label: 'Category', type: 'text', role: 'category' },
      { name: 'symbols', label: 'Symbols', type: 'text', role: 'label' },
      { name: 'memberSources', label: 'Also reported by', type: 'text', role: 'label' },
      { name: 'tagged', label: 'Tagged', type: 'boolean', role: 'category' },
      { name: 'impact', label: 'Impact type', type: 'text', role: 'category' },
      { name: 'direction', label: 'Direction', type: 'text', role: 'category' },
      { name: 'gist', label: 'Gist', type: 'text', role: 'label' },
      { name: 'themes', label: 'Themes', type: 'text', role: 'label' },
      { name: 'market', label: 'Market', type: 'text', role: 'category' },
      { name: 'tradeDate', label: 'Trade date', type: 'text', role: 'category' },
      { name: 'session', label: 'Session', type: 'text', role: 'category' },
      { name: 'nextCursor', label: 'Next cursor', type: 'text', role: 'label' },
      { name: 'key', label: 'Key', type: 'text', role: 'key' },
      { name: 'reactionPercent', label: '1m reaction', type: 'number', unit: '%', role: 'percent' },
    ],
  },
  {
    refresh: { kind: 'interval', seconds: 60 },
    origin: { provider: 'sim', official: false, note: 'Recorded headlines on a simulated timeline and market' },
  },
)

const article = z.object({
  seq: z.number(),
  sourceName: z.string(),
  sourceId: z.string(),
  category: z.string(),
  cleanTitle: z.string(),
  url: z.string().nullable(),
  tags: z
    .object({ impact: z.string(), direction: z.string(), gist: z.string(), themes: z.array(z.string()) })
    .nullable(),
})

// 录制页里的 seq，按北京时间从晚到早。只在仿真中将宏观、算力等题材关联到这些品种。
const [sim1, sim2, sim3, sim4] = SIM_INSTRUMENTS
const schedule = [
  { hour: 21, seq: 12, instrument: sim4 },
  { hour: 18, seq: 53, instrument: sim1 }, // 比特币与以太坊行情
  { hour: 15, seq: 10, instrument: sim2 }, // 算力订单
  { hour: 12, seq: 27, instrument: sim3 }, // 词元服务
  { hour: 9, seq: 11, instrument: sim1 }, // 央行逆回购
  { hour: 6, seq: 14, instrument: sim2 }, // 量子计算
  { hour: 3, seq: 35, instrument: sim4 }, // 黄金价格
  { hour: 0, seq: 65, instrument: sim3 }, // 市场信心
]

function loadSchedule() {
  const page = loadNewsTape('before').entries.find(
    (entry) => entry.path === '/api/feed' && entry.query.category && !entry.query.impact,
  )
  const { items } = z.object({ items: z.array(z.looseObject({ seq: z.number() })) }).parse(page?.response)
  return schedule.map(({ hour, seq, instrument }) => ({
    hour,
    instrument,
    item: article.parse(items.find((item) => item.seq === seq)),
  }))
}

type ScheduledArticle = { hour: number; instrument: (typeof SIM_INSTRUMENTS)[number]; item: z.infer<typeof article> }
let recorded: ScheduledArticle[] | undefined
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const BEIJING = 8 * HOUR

function matches(list: string | undefined, value: string | undefined) {
  if (!list) return true
  return list.split(',').some((part) => {
    const token = part.trim()
    return token.endsWith('*') ? value?.startsWith(token.slice(0, -1)) : value === token
  })
}

export async function querySimNews(now: number, params: Record<string, unknown>): Promise<DatasetTable> {
  const parsed = filters.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', parsed.error.message)
  const p = parsed.data
  const tradeDate = new Date(now + BEIJING).toISOString().slice(0, 10)
  const midnight = Date.parse(`${tradeDate}T00:00:00+08:00`)
  const rows: DatasetRow[] = []
  const table: DatasetTable = {
    dataset: simNewsSpec.id,
    asOf: now,
    availableAt: now,
    source: { provider: 'sim', fallback: false },
    rows,
  }
  if (
    (p.market && p.market !== 'crypto') ||
    (p.tradeDate && p.tradeDate !== tradeDate) ||
    (p.tradeDateFrom && tradeDate < p.tradeDateFrom) ||
    (p.tradeDateTo && tradeDate > p.tradeDateTo)
  )
    return table

  const words = p.q?.toLowerCase().split(/\s+/)
  const end = Math.min(p.to ?? now, p.cursor ? Number(p.cursor) : now)
  recorded ??= loadSchedule()
  for (const { hour, instrument, item } of recorded) {
    const time = midnight + hour * HOUR
    if (time + MINUTE > now || time < (p.from ?? 0) || time >= end) continue
    const { tags } = item
    if (
      !matches(p.symbol, instrument.ref) ||
      !matches(p.source, item.sourceId) ||
      !matches(p.category, item.category) ||
      !matches(p.impact, tags?.impact) ||
      !matches(p.direction, tags?.direction) ||
      (p.theme && !tags?.themes.some((theme) => matches(p.theme, theme))) ||
      words?.some((word) => !item.cleanTitle.toLowerCase().includes(word))
    )
      continue
    const [bar] = simBars(instrument, 'M1', { start: time, end: time, limit: 1, now })
    if (!bar) continue
    if (rows.length === p.limit) {
      const last = rows[rows.length - 1]
      last.nextCursor = String(last.time)
      break
    }
    rows.push({
      time,
      firstSeenAt: time,
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 来源名是仿真新闻数据
      source: `仿真 · ${item.sourceName}`,
      sourceId: item.sourceId,
      title: item.cleanTitle,
      url: item.url,
      timeBasis: 'published',
      seq: time,
      groupId: time,
      sourcesCount: 1,
      category: item.category,
      symbols: instrument.ref,
      memberSources: '',
      tagged: tags !== null,
      impact: tags?.impact ?? null,
      direction: tags?.direction ?? null,
      gist: tags?.gist ?? null,
      themes: tags?.themes.join(',') ?? null,
      market: 'crypto',
      tradeDate,
      session: null,
      nextCursor: null,
      key: `sim-${time}`,
      reactionPercent: ((bar.close - bar.open) / bar.open) * 100,
    })
  }
  return table
}
