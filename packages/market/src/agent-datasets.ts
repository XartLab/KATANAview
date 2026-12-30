// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 返回给 Agent 的结果与说明，不是界面文案（同应用的 analysis/agent-guide.ts） */
import { wrapExternal } from './agent-external-text'
import { MAX_RESULT_CHARS, rowsThatFit } from './agent-result-limit'
import { cnRefOf } from './cn-code'
import { cnTradingDaysBehind, latestClosedCnTradingDay } from './cn-freshness'
import { shapeOfSpec, type DatasetRow, type DatasetShape, type DatasetSpec, type DatasetTable } from './wire/dataset'
import { servesBars, type SourceInfo } from './wire/protocol'

// Agent 的四个只读数据集工具（datasets.list / read / lookup / health）结果怎么成形：页面版（应用 src/agent/datasets.ts、dataset-lookup.ts）
// 与本机服务版（packages/service/src/tasks/service-tools.ts，无人值守运行里服务直接执行，决策记录 0064）共用这一份纯逻辑，不复制两份。
// 两边不同的只是「上下文」（AgentDatasetsContext）：服务报了哪些数据源、按「数据集来源」选的是哪一个、数据集可信不可信、形状能画成哪些组件、
// 显示时区、现在几点。取数（query）由上下文给；这里不碰存储、不碰界面、不碰 Node 与 DOM。
// 页面版与服务版的输出由 agent-datasets.golden.json 钉住：同一组数据集与夹具，两边逐字相同（应用与服务各有一条测试对它）。
//
// 读数据集（#713、#2378）：每个数据集带 trust：platform 的原样给行；external 的（新闻、经济日历、网页……）整张表写成文本、
// 用分隔包起来交出去（agent-external-text.ts），并且之后的改动一律先问（应用的 gate.ts）。每次返回都带数据集 id、来源、数据时刻
// （产品底线：Agent 输出是带来源的建议）；行太多时在这里按行截断并写明还有多少行（agent-result-limit.ts），不让工具表在 JSON 中间一刀切断。
//
// 按品种查遍数据集（lookup）与数据集的健康（health），#2773，TSP H02 / H07。
// 口径参考 TSP backend/app/custom/assistant/tools.py：按品种取 311–475（_get_stock_quote、_get_stock_analysis），
// 数据健康 1003–1290（_biz_days_behind、_check_data_coverage、_ext_table_freshness、_get_sync_status）；读取提交 ef7a9c9，MIT，按本仓库架构重写。
// 跟 TSP 不同：不一表一个工具（#2378 定了通用的 datasets.list / read），lookup 一个工具扫全部带代码列的表，新数据集进服务的清单就自动被扫；
// 新鲜度按 A 股交易日算（cn-freshness.ts，休市日不算落后）。取数一律走 read 的同一条路（上下文的 provider，按「数据集来源」里选的来源），
// 不另起一套状态：本机服务没有按数据集记的取数历史，「上一次取数」就是 health 这一次按默认参数取的那一次，取不到的原因原样交回。

export type DatasetTrustLevel = 'external' | 'platform'

/** 数据源 id 的前缀：页面把本机服务报的数据源记成 service:<id>（应用 connections/sources/service-sources.ts 的 SERVICE_PREFIX）。 */
export const SERVICE_SOURCE_PREFIX = 'service:'

export type AgentDataset = {
  id: string
  name: string
  trust: DatasetTrustLevel
  fields: DatasetSpec['fields']
  params: DatasetSpec['params']
  /** 刷新方式：推送、定时几秒、只取一次。 */
  refresh: DatasetSpec['refresh']
  /** 来源：提供方、是不是官方接口、一句说明。Agent 回答时引用它。 */
  origin: DatasetSpec['origin']
  /** 一行代表什么（决策记录 0058），没写的当 table。 */
  shape: DatasetShape
  /** 能画这种形状的组件：Agent 提工具时从这里挑，不为一个数据集要新组件。 */
  views: string[]
}

/** 一个数据集的一个候选来源：usable 是现在能不能取。 */
export type DatasetCandidate = { source: string; name: string; spec: DatasetSpec; usable: boolean }

export type DatasetQuery = (
  dataset: string,
  params: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<DatasetTable>

/** 提供一个数据集的连接：数据集的说明与按它取表的方法。 */
export type AgentDatasetProvider = {
  /** 数据源 id（service:<id>）。 */
  source: string
  /** 连接的显示名（「本机服务」这样的）。 */
  name?: string
  spec: DatasetSpec
  query: DatasetQuery
}

/** 每个数据集选定的来源：数据集 id → 数据源 id（service:<id>）；没选的是「自动」。 */
export type DatasetChoices = Readonly<Record<string, string>>

export type AgentDatasetsContext = {
  /** 服务报过的数据源，按服务的顺序。 */
  infos: readonly SourceInfo[]
  /** 这个数据集的候选来源（datasetCandidates 算的）。 */
  candidates(dataset: string): DatasetCandidate[]
  /** 现在由哪个连接提供这个数据集（pickDatasetCandidate 按选择挑的）；没有是 null。 */
  provider(dataset: string): AgentDatasetProvider | null
  /** 这个数据集可信吗（KATANA 自己定，不信数据源自报；没登记的按 external）。 */
  trust(dataset: string): DatasetTrustLevel
  /** 能画这种形状的组件，目录里的顺序。 */
  views(shape: DatasetShape): string[]
  /** 给 Agent 读回的时刻带的时区名（显示时区；「跟随本机」写成本机的时区名）。 */
  zone: string
  /** 现在（毫秒）：health 按它算落后几个交易日。 */
  now(): number
}

/**
 * 一个数据集的候选来源：服务报的数据源里声明了它的，按服务的顺序。usable：有行情的数据源（servesBars）与有连接行的自定义数据源（gated）
 * 要在连接窗里开着（open）才算；别的只提供表格的数据源服务报了就算；都要这一边真能取（queryable）。
 */
export function datasetCandidates(
  infos: readonly SourceInfo[],
  dataset: string,
  options: {
    open: readonly string[]
    gated: ReadonlySet<string>
    queryable(source: string): boolean
    nameOf(info: SourceInfo): string
  },
): DatasetCandidate[] {
  return infos.flatMap((info) => {
    const spec = info.datasets?.find((item) => item.id === dataset)
    if (!spec) return []
    const source = `${SERVICE_SOURCE_PREFIX}${info.id}`
    const needsConnection = servesBars(info) || options.gated.has(source)
    const usable = (!needsConnection || options.open.includes(source)) && options.queryable(source)
    return [{ source, name: options.nameOf(info), spec, usable }]
  })
}

/** 按选择挑来源：选定了来源的只用那一个（它不在、不能取就是 null，不悄悄换成别的）；没选（自动）用服务顺序里第一个能取的。 */
export function pickDatasetCandidate(
  candidates: readonly DatasetCandidate[],
  chosen: string | undefined,
): DatasetCandidate | null {
  if (!chosen && candidates[0]?.spec.id === 'news.feed') {
    const live = candidates.find((item) => item.usable && item.source !== 'service:sim')
    if (live) return live
  }
  const found = candidates.find((item) => (chosen ? item.source === chosen : item.usable))
  return found?.usable ? found : null
}

/** 服务报过的全部数据集（同一个编号由几个来源提供时只列一次）。 */
export function listAgentDatasets(context: Pick<AgentDatasetsContext, 'infos' | 'trust' | 'views'>): AgentDataset[] {
  const seen = new Map<string, AgentDataset>()
  for (const info of context.infos)
    for (const spec of info.datasets ?? [])
      if (!seen.has(spec.id))
        seen.set(spec.id, {
          id: spec.id,
          name: spec.name,
          trust: context.trust(spec.id),
          fields: spec.fields,
          params: spec.params,
          refresh: spec.refresh,
          origin: spec.origin,
          shape: shapeOfSpec(spec),
          views: context.views(shapeOfSpec(spec)),
        })
  return [...seen.values()]
}

// ---- 读一张表 ----

/**
 * 出处与数据时刻：asOf 是这份数据描述的那一刻、availableAt 是什么时候拿得到（毫秒时间戳），zone 是界面显示用的时区名
 * （给 Agent 读回的时刻保持时间戳另带时区）。rowCount 是这次交回的行数、totalRows 是表里一共多少行；放不下预算时 truncated 写明少了几行。
 */
type Meta = Pick<DatasetTable, 'dataset' | 'asOf' | 'availableAt' | 'source'> & {
  name: string
  origin: DatasetSpec['origin']
  zone: string
  rowCount: number
  totalRows: number
  truncated?: { omittedRows: number; note: string }
}
export type DatasetRead =
  | (Meta & { ok: true; trust: 'platform'; rows: DatasetRow[] })
  /** 外部内容：行不单给，整张表在 content 里，用分隔包着。 */
  | (Meta & { ok: true; trust: 'external'; content: string })
  | { ok: false; message: string }

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** 取一张表。没有连接提供、取不到时回 ok: false 和原因，不回空表冒充。 */
export async function readAgentDataset(
  context: AgentDatasetsContext,
  id: string,
  params: Record<string, unknown> = {},
): Promise<DatasetRead> {
  const provider = typeof id === 'string' ? context.provider(id) : null
  if (!provider) return { ok: false, message: `没有连接提供数据集 ${String(id)}` }
  let table: DatasetTable
  try {
    table = await provider.query(id, params, new AbortController().signal)
  } catch (error) {
    return { ok: false, message: reasonOf(error) }
  }
  const total = table.rows.length
  const trust = context.trust(id)
  const build = (kept: number): DatasetRead => {
    const rows = kept === total ? table.rows : table.rows.slice(0, kept)
    const omitted = total - kept
    const meta: Meta = {
      dataset: table.dataset,
      name: provider.spec.name,
      origin: provider.spec.origin,
      asOf: table.asOf,
      availableAt: table.availableAt,
      zone: context.zone,
      source: table.source,
      rowCount: kept,
      totalRows: total,
      ...(omitted > 0
        ? {
            truncated: {
              omittedRows: omitted,
              // 给模型看的字，英文（同工具说明）。不承诺「再读一次就能读到」：有的数据集没有更小的参数，剩下的行读不到。
              note: `Result too long: only the first ${kept} of ${total} rows are included, ${omitted} rows are left out. Answer from the rows given and say you only saw the first ${kept} rows; do not assume the rest can be read.`,
            },
          }
        : {}),
    }
    if (trust === 'platform') return { ok: true, trust: 'platform', ...meta, rows }
    // 外部内容整张表是一个字符串，按行拼好再用分隔包起来。
    const content = rows.map((row) => JSON.stringify(row)).join('\n')
    return { ok: true, trust: 'external', ...meta, content: wrapExternal(id, content) }
  }
  // 截在行与行之间，结束分隔不会被切掉。rowsThatFit 按每行自己的 JSON 字数估预算，是头一个估计；真正交出去的是整个结果的 JSON.stringify：
  // 外部内容拼成一个字符串后，引号与换行转义会变长，所以按序列化后的长度核对，超了就按比例再减，直到放得下
  // （工具表的 slice 是兜底，切到的话 content 最后的结束分隔会丢）。
  let kept = rowsThatFit(table.rows)
  let result = build(kept)
  for (let length = JSON.stringify(result).length; kept > 0 && length > MAX_RESULT_CHARS;) {
    kept = Math.min(kept - 1, Math.floor((kept * MAX_RESULT_CHARS) / length) - 1)
    kept = Math.max(kept, 0)
    result = build(kept)
    length = JSON.stringify(result).length
  }
  return result
}

// ---- 按品种查遍数据集 ----

/** 结果里一张表最多交回几行：一只票在一张表里通常一行（池、榜）；最多的是龙虎榜席位，每个上榜原因买卖各前五名共 10 行
 * （沪深交易所公开信息披露的口径），一天按 3 个原因算 30 行。3 个是常见上限，没有统计，待定（测量票 #2385 一起量）。
 * 分时这种一天 241 行的，交回最近的 30 行并写明截了几行。 */
export const LOOKUP_ROWS_PER_TABLE = 30

/** 同时取几张表：浏览器对同一个主机的 HTTP/1.1 并发连接是 6（Chrome 的默认），再多也只是排队；服务里取数同样按 6 个，
 * 两边一样，上游的压力不因执行方不同而变。起步值，待定（#2385）。 */
const CONCURRENCY = 6

type Skip = {
  dataset: string
  name: string
  /** no-code-column：字段里没有能当代码列的（文本、角色是键或类别）；external：外部内容，要读用 datasets_read（读过会让之后的改动先问）；
   * needs-params：要参数才能取（不是品种的那种），没法替人选；no-provider：没有开着的连接提供；failed：取数出错。 */
  why: 'no-code-column' | 'external' | 'needs-params' | 'no-provider' | 'failed'
  detail?: string
}

type Hit = Pick<DatasetTable, 'dataset' | 'asOf' | 'availableAt' | 'source'> & {
  name: string
  origin: DatasetSpec['origin']
  zone: string
  /** 这张表里这只票的行：交回几行、一共几行；截了的写明截了几行、截的哪头。 */
  rowCount: number
  totalRows: number
  truncated?: { omittedRows: number; note: string }
  rows: DatasetRow[]
}

export type SymbolLookup =
  | {
      ok: true
      /** 归一后的品种 id（600519.XSHG）与原样的输入。 */
      symbol: string
      input: string
      /** 有这只票的表。 */
      tables: Hit[]
      /** 扫过的表有几张（含没有这只票的）。 */
      scanned: number
      /** 没扫的表与原因：不悄悄跳过。 */
      skipped: Skip[]
    }
  | { ok: false; message: string }

/** 字段里能当代码列的：文本，角色是键或类别（字段角色见 wire/dataset.ts）。不按列名猜：值认不成 A 股代码的格子比对时自然不中。 */
const codeColumns = (spec: Pick<DatasetSpec, 'fields'>) =>
  spec.fields.filter((field) => field.type === 'text' && (field.role === 'key' || field.role === 'category'))

/** 参数的 JSON Schema 里必填的名字与全部的名字。 */
function paramsOf(spec: Pick<DatasetSpec, 'params'>): { required: string[]; names: string[] } {
  const required = Array.isArray(spec.params.required) ? spec.params.required.map(String) : []
  const properties = spec.params.properties
  const names = typeof properties === 'object' && properties !== null ? Object.keys(properties) : []
  return { required, names }
}

/** 一格里有没有这只票：类别列可能一格写几只（新闻的 symbols），按空白与逗号类分隔拆开逐个认。 */
function cellHas(cell: DatasetRow[string], ref: string): boolean {
  if (typeof cell !== 'string' || cell === '') return false
  return cell.split(/[\s,;，、|]+/).some((token) => token !== '' && cnRefOf(token) === ref)
}

/** 按顺序跑，最多 limit 个同时在跑；结果按输入的顺序。 */
async function mapLimit<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const out = Array.from<R>({ length: items.length })
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      out[index] = await run(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

/** 没有连接提供时说为什么：服务报了谁能提供、那个连接现在怎样（没开、没就绪），都没有就说服务没报。 */
function noProviderDetail(context: AgentDatasetsContext, id: string): string {
  const candidates = context.candidates(id)
  if (candidates.length === 0) return '本机服务没有报这个数据集'
  return candidates
    .map((candidate) => {
      const info = context.infos.find((item) => `${SERVICE_SOURCE_PREFIX}${item.id}` === candidate.source)
      const state = info && info.state !== 'ready' ? `数据源状态 ${info.state}` : '连接没开'
      return `${candidate.name}：${state}`
    })
    .join('；')
}

/**
 * 一张表交回 cap 行，截了写明：表格交前几行；序列与事件交最近几行。「最近」按时间角色的字段挑，不按数组次序猜
 * （上游的次序不一：分时是时间正序，东方财富的盘口异动是时间倒序，#2775 评审）；挑出来的行保持原来的次序。
 * 没有时间角色字段（以键当 x 的序列）或这一列全是空的，退回取尾部；没有时刻的行当最旧。cap 为 0 时交 0 行（不能写 slice(-0)，那是全部）。
 */
function capRows(rows: DatasetRow[], dataset: Pick<AgentDataset, 'shape' | 'fields'>, cap: number) {
  if (rows.length <= cap) return { rows, truncated: undefined }
  const omitted = rows.length - cap
  const latest = dataset.shape === 'series' || dataset.shape === 'event'
  let kept: DatasetRow[]
  if (cap <= 0) kept = []
  else if (!latest) kept = rows.slice(0, cap)
  else {
    const time = dataset.fields.find((field) => field.role === 'time')?.name
    if (time === undefined || !rows.some((row) => typeof row[time] === 'number')) kept = rows.slice(rows.length - cap)
    else {
      const at = (row: DatasetRow) => (typeof row[time] === 'number' ? (row[time] as number) : -Infinity)
      // 按时刻从新到旧排序号，取前 cap 个；同一时刻的按原来的次序。
      const chosen = new Set(
        rows
          .map((row, index) => ({ index, at: at(row) }))
          .sort((x, y) => y.at - x.at || x.index - y.index)
          .slice(0, cap)
          .map((item) => item.index),
      )
      kept = rows.filter((_, index) => chosen.has(index))
    }
  }
  return {
    rows: kept,
    truncated: {
      omittedRows: omitted,
      // 给模型看的字，英文（同读表的截断说明）。
      note: `Only ${cap} of ${rows.length} rows for this symbol are included (${latest ? 'the latest ones; earlier' : 'the first ones; later'} ${omitted} rows are left out). Say so when you answer; read the full table with datasets_read if needed.`,
    },
  }
}

/** 按品种查遍全部带代码列的数据集：每张有这只票的表交回它的行，带数据集编号、来源、数据时刻；没扫的表列出原因。 */
export async function lookupAgentSymbol(context: AgentDatasetsContext, symbol: string): Promise<SymbolLookup> {
  const ref = typeof symbol === 'string' ? cnRefOf(symbol) : null
  if (!ref)
    return {
      ok: false,
      message: `认不出 A 股代码：${String(symbol)}。写 600519、sh600519、600519.SH 或 600519.XSHG 这类；北交所 920xxx、8xxxxx、4xxxxx。`,
    }
  const skipped: Skip[] = []
  const jobs: { dataset: AgentDataset; provider: AgentDatasetProvider; params: Record<string, unknown> }[] = []
  for (const dataset of listAgentDatasets(context)) {
    const skip = (why: Skip['why'], detail?: string) =>
      skipped.push({ dataset: dataset.id, name: dataset.name, why, ...(detail ? { detail } : {}) })
    if (dataset.trust === 'external') {
      skip('external')
      continue
    }
    if (codeColumns(dataset).length === 0) {
      skip('no-code-column')
      continue
    }
    const { required, names } = paramsOf(dataset)
    const missing = required.filter((name) => name !== 'symbol')
    if (missing.length > 0) {
      skip('needs-params', missing.join(', '))
      continue
    }
    const provider = context.provider(dataset.id)
    if (!provider) {
      skip('no-provider', noProviderDetail(context, dataset.id))
      continue
    }
    // 参数里有品种的（分时、龙虎榜席位）按这只票取，取回来的整张表都是它的。
    jobs.push({ dataset, provider, params: names.includes('symbol') ? { symbol: ref } : {} })
  }
  const read = await mapLimit(jobs, CONCURRENCY, async ({ dataset, provider, params }) => {
    try {
      return { dataset, table: await provider.query(dataset.id, params, new AbortController().signal) }
    } catch (error) {
      return { dataset, error: reasonOf(error) }
    }
  })
  const found: { dataset: AgentDataset; table: DatasetTable; rows: DatasetRow[] }[] = []
  for (const item of read) {
    if ('error' in item) {
      skipped.push({ dataset: item.dataset.id, name: item.dataset.name, why: 'failed', detail: item.error ?? '' })
      continue
    }
    const columns = codeColumns(item.dataset).map((field) => field.name)
    const rows = item.table.rows.filter((row) => columns.some((column) => cellHas(row[column], ref)))
    if (rows.length > 0) found.push({ dataset: item.dataset, table: item.table, rows })
  }
  const build = (cap: number): SymbolLookup => ({
    ok: true,
    symbol: ref,
    input: symbol,
    tables: found.map(({ dataset, table, rows }) => {
      const kept = capRows(rows, dataset, cap)
      return {
        dataset: table.dataset,
        name: dataset.name,
        origin: dataset.origin,
        source: table.source,
        asOf: table.asOf,
        availableAt: table.availableAt,
        zone: context.zone,
        rowCount: kept.rows.length,
        totalRows: rows.length,
        ...(kept.truncated ? { truncated: kept.truncated } : {}),
        rows: kept.rows,
      }
    }),
    scanned: read.length - skipped.filter((item) => item.why === 'failed').length,
    skipped,
  })
  // 整个结果也要在一次工具结果的预算里（agent-result-limit.ts）：放不下就把每表的行数减半再试，截断照样写在每张表上。
  let cap = LOOKUP_ROWS_PER_TABLE
  let result = build(cap)
  while (cap > 0 && JSON.stringify(result).length > MAX_RESULT_CHARS) {
    cap = Math.floor(cap / 2)
    result = build(cap)
  }
  return result
}

// ---- 数据集的健康 ----

type Health = {
  dataset: string
  name: string
  origin: DatasetSpec['origin']
  refresh: DatasetSpec['refresh']
} & (
  | {
      ok: true
      /** 实际给数的上游（主源或备源）；连接是哪一个。 */
      source: DatasetTable['source']
      connection: string
      asOf: number
      availableAt: number
      zone: string
      rows: number
      /** 落后几个 A 股交易日（休市日不算）；不是 A 股数据集的是 null，note 写为什么。 */
      behindTradingDays: number | null
      note?: string
    }
  | {
      ok: false
      why: 'needs-params' | 'no-provider' | 'failed'
      /** 取不到的原因：取数出错的原样交回；要参数的写参数名；没有连接的写服务报的候选与它们的现状。 */
      reason: string
    }
)

export type DatasetHealth = {
  /** 这一刻（毫秒）与它对应的、最近一个已收盘的 A 股交易日（北京时间）。 */
  now: number
  zone: string
  latestClosedTradingDay: string
  datasets: Health[]
}

/** A 股标准数据集的编号在 cn. 下（wire/cn/）：只有它们按 A 股交易日算落后几天。 */
const isCnDataset = (id: string) => id.startsWith('cn.')

/**
 * 每个数据集的健康：按默认参数取一次（同 read 的路），报数据时刻、落后几个 A 股交易日、行数、来源；
 * 取不到的报原因。要参数才能取的不替人选参数，只报出处与刷新方式。出问题的排前面：取不到的、落后多的在前。
 */
export async function agentDatasetHealth(context: AgentDatasetsContext): Promise<DatasetHealth> {
  const at = context.now()
  const datasets = await mapLimit(listAgentDatasets(context), CONCURRENCY, async (dataset): Promise<Health> => {
    const base = { dataset: dataset.id, name: dataset.name, origin: dataset.origin, refresh: dataset.refresh }
    const { required } = paramsOf(dataset)
    if (required.length > 0)
      return { ...base, ok: false, why: 'needs-params', reason: `要参数 ${required.join(', ')} 才能取，没有替你选` }
    const provider = context.provider(dataset.id)
    if (!provider) return { ...base, ok: false, why: 'no-provider', reason: noProviderDetail(context, dataset.id) }
    try {
      const table = await provider.query(dataset.id, {}, new AbortController().signal)
      const cn = isCnDataset(dataset.id)
      return {
        ...base,
        ok: true,
        source: table.source,
        connection: provider.name ?? provider.source,
        asOf: table.asOf,
        availableAt: table.availableAt,
        zone: context.zone,
        rows: table.rows.length,
        behindTradingDays: cn ? cnTradingDaysBehind(table.asOf, at) : null,
        ...(cn
          ? {}
          : { note: 'Not an A-share dataset: trading-day lag is not computed; compare asOf with now yourself.' }),
      }
    } catch (error) {
      return { ...base, ok: false, why: 'failed', reason: reasonOf(error) }
    }
  })
  const rank = (item: Health) => (item.ok ? -(item.behindTradingDays ?? 0) : item.why === 'failed' ? -1e9 : 1)
  return {
    now: at,
    zone: context.zone,
    latestClosedTradingDay: latestClosedCnTradingDay(at),
    // mapLimit 给的是新数组，就地排（tsconfig 的 lib 还没到 ES2023，没有 toSorted）。
    datasets: datasets.sort((a, b) => rank(a) - rank(b)),
  }
}

// ---- 工具调用：名字 → 结果 ----

/** 四个只读数据集工具在工具表里的名字（应用 builtin-tools.ts 把 ops.ts 的路径用下划线连：datasets.read → datasets_read）。 */
export const DATASET_TOOL_NAMES = ['datasets_list', 'datasets_read', 'datasets_lookup', 'datasets_health'] as const
export type DatasetToolName = (typeof DATASET_TOOL_NAMES)[number]
export const isDatasetTool = (name: string): name is DatasetToolName =>
  (DATASET_TOOL_NAMES as readonly string[]).includes(name)

/** 按工具名执行（参数是位置参数，同 ops.ts 的 datasets.*）：服务版用它；页面版经 ops.ts 的 guard 调同样的四个函数。 */
export function runDatasetTool(
  context: AgentDatasetsContext,
  name: DatasetToolName,
  args: readonly unknown[],
): Promise<unknown> {
  switch (name) {
    case 'datasets_list':
      return Promise.resolve(listAgentDatasets(context))
    case 'datasets_read':
      return readAgentDataset(context, args[0] as string, args[1] as Record<string, unknown> | undefined)
    case 'datasets_lookup':
      return lookupAgentSymbol(context, args[0] as string)
    case 'datasets_health':
      return agentDatasetHealth(context)
  }
}

/** 工具结果写成交给模型的字：JSON，超过一次工具结果的上限就截（同应用 builtin-tools.ts 的 run，读工具的结果不算出错）。 */
export function toolResultText(result: unknown): string {
  const text = JSON.stringify(result ?? null)
  return text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}…[truncated]` : text
}
