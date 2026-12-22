// SPDX-License-Identifier: AGPL-3.0-only
import { cnFormulaScreen, parseCnFormulaSettings, type CnFormulaStock } from '../cn-formula-screen'
import { boardOf, flagsOf, isTradingDay, limitPrices, rulesFor } from '../rules'
import { CN_FORMULA_DATASETS, cnFormulaParamsSchema } from '../wire/cn/formulas'
import { describeDataset, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'
import { dayReference } from './ashare'
import { simTradeDate } from './cn-pools'
import type { SimClock } from './sim-feed'
import type { SimInstrument } from './minute'
import { SIM_INSTRUMENTS, simBars } from './sim-market'

// 模拟 A 股的选股公式库（cn.formulaHits、cn.formulaCounts，#2733）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 跟真实源走同一份算法（cn-formula-screen.ts → cn-formulas.ts），只是日线是造的：
// - 六只模拟 A 股用模拟行情自己的日 K（simBars 的日线、dayReference 的昨收与涨跌停），点一行联动过去，图上的日 K 就是公式看到的那几根；
// - 另外造一批「样本股」（不在模拟品种目录里，联动过去没有 K 线，同 RPS 的 RPS_EXTRA）：确定性的随机游走，约 4% 的日子封涨停、一成多的日子放量，
//   让 18 条公式在大多数日子里都有命中可看。日线从固定的 SIM_START 起逐日递推，同一天在哪个回放日看都一样（PIT）。
// 故意放进去的最坏情况（break-ui）：带 *ST 的超长简称、北交所、20cm 与 5% 的票、一只上市头几天不设涨跌幅的次新、一只长期停牌（没有行情）的票，样本股一共 1200 只（表要上千行）。

const PROVIDER = 'sim'
const DAY = 86_400_000
/** 模拟日线从哪天起。依据：配置——2026 年第一个交易日，比浏览器测试常用的 2026-09-30 早约 180 个交易日，60 日的公式都判得了。 */
const SIM_START = '2026-01-05'
/** 样本股只数。依据：break-ui 的「上千行」：命中表要有上千行时的样子（多条公式命中的票合起来约一千只）。 */
const SAMPLE_STOCKS = 1200
/** 样本股封涨停的概率。依据：配置——2026 年真实市场约 1%–2% 的票每天涨停，模拟调高到 4% 让涨停类公式（回马枪、首阴反包、断板反包）有命中可看。 */
const LIMIT_RATE = 0.04

export const simCnFormulaSpecs = (): DatasetSpec[] =>
  CN_FORMULA_DATASETS.map((definition) =>
    describeDataset(definition, {
      refresh: { kind: 'interval', seconds: 60 },
      origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
    }),
  )

export const isSimCnFormula = (dataset: string): boolean =>
  CN_FORMULA_DATASETS.some((definition) => definition.id === dataset)

/** SIM_START 到 end 的交易日（从早到晚）。 */
function calendarTo(end: string): string[] {
  const out: string[] = []
  for (let at = Date.parse(`${SIM_START}T00:00:00Z`); at <= Date.parse(`${end}T00:00:00Z`); at += DAY) {
    const date = new Date(at).toISOString().slice(0, 10)
    if (isTradingDay(date, 'cn')) out.push(date)
  }
  return out
}

/** 确定性的伪随机：同一个种子出同一串数。 */
function lcg(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}
const round2 = (value: number) => Math.round(value * 100) / 100

/* oxlint-disable katana-i18n/no-cjk-literal -- 品种名是行情数据（模拟源写中文简称，同模拟品种名），不是界面文案 */
const NAME_PARTS = ['华', '中', '东', '新', '恒', '金', '海', '天', '远', '科', '信', '达', '鑫', '盛', '安', '泰']
const NAME_TAILS = ['科技', '股份', '电子', '材料', '医药', '智能', '能源', '精工', '控股', '传媒']
/** 最坏形状的几只：带 *ST 的超长简称、ST、一个字的简称、北交所、20cm、科创板。 */
const SPECIAL_NAMES = ['*ST模拟超长简称退市整理股份', 'ST模拟', '模', '模拟北证样本', '模拟创业样本', '模拟科创样本']
/* oxlint-enable katana-i18n/no-cjk-literal */

type Sample = { ref: string; name: string; venue: 'XSHG' | 'XSHE' | 'BJSE'; code: string; seed: number }

function samples(): Sample[] {
  const out: Sample[] = []
  for (let n = 0; n < SAMPLE_STOCKS; n++) {
    // 代码段：沪主板 6001xx–6005xx、深主板 0021xx、创业板 3001xx、科创板 6881xx、北交所 920001 起；不跟六只模拟品种撞号（920999 是模拟北交所）。
    const kind = n % 10
    const [venue, code] =
      kind < 5
        ? (['XSHG', String(600100 + n)] as const)
        : kind < 7
          ? (['XSHE', String(2100 + n).padStart(6, '0')] as const)
          : kind < 9
            ? (['XSHE', String(300100 + n)] as const)
            : n % 20 === 9
              ? (['XSHG', String(688100 + n)] as const)
              : (['BJSE', String(920001 + Math.floor(n / 20))] as const)
    const special = n < SPECIAL_NAMES.length ? SPECIAL_NAMES[n] : null
    const name =
      special ?? `${NAME_PARTS[n % 16]}${NAME_PARTS[(n * 7 + 3) % 16]}${NAME_TAILS[(n * 3 + 1) % NAME_TAILS.length]}`
    out.push({ ref: `${code}.${venue}`, name, venue, code, seed: 0x51f0 + n * 7919 })
  }
  return out
}

/** 一只样本股的规则（板块、ST、上市日）当成品种问规则表，涨跌幅、新股不设涨跌幅都照规则表。 */
function instrumentOf(sample: Sample, listedOn: string | undefined) {
  const board = boardOf(sample.venue, sample.code)
  return {
    ref: sample.ref,
    code: sample.code,
    symbol: sample.code,
    venue: sample.venue,
    category: 'stocks' as const,
    product: 'spot' as const,
    base: sample.code,
    quote: 'CNY',
    precision: 2,
    tickSize: 0.01,
    name: sample.name,
    ...(board ? { board } : {}),
    ...(flagsOf(sample.name).length > 0 ? { flags: flagsOf(sample.name) } : {}),
    ...(listedOn ? { listedOn } : {}),
  }
}

type Column = 'open' | 'high' | 'low' | 'close' | 'prev' | 'volume'
type Columns = Omit<CnFormulaStock, 'limitsOf' | Column> &
  Record<Column, Float64Array> & { limits: ({ up: number; down: number } | null)[] }

function blankColumns(ref: string, name: string, board: string | null, size: number): Columns {
  const blank = () => new Float64Array(size).fill(Number.NaN)
  return {
    ref,
    name,
    board,
    open: blank(),
    high: blank(),
    low: blank(),
    close: blank(),
    prev: blank(),
    volume: blank(),
    limits: Array.from({ length: size }, () => null),
  }
}

type RulesOn = (instrument: ReturnType<typeof instrumentOf>, date: string) => ReturnType<typeof rulesFor>

/**
 * 规则表按「品种的规则身份 + 日子」记一份：rulesFor 只看交易所、板块、标记、类别、上市日与日子（rules.ts 的 matches 与新股那段），
 * 1200 只样本股只有十来种身份。依据：实测（2026-12-06，本机）——rulesFor 一次约 5 微秒，样本股逐只逐日问是 1200 × 约 180 天 ≈ 21.6 万次、约 1 秒，
 * 是模拟数据造一遍的大头（CI 上把 sim/cn-formulas.test.ts 的第一条测试拖过了 5 秒）。
 */
function rulesMemo(): RulesOn {
  const memo = new Map<string, ReturnType<typeof rulesFor>>()
  return (instrument, date) => {
    const key = `${instrument.venue}|${instrument.board ?? ''}|${instrument.flags?.join(',') ?? ''}|${instrument.listedOn ?? ''}|${date}`
    if (!memo.has(key)) memo.set(key, rulesFor(instrument, Date.parse(`${date}T07:00:00Z`)))
    return memo.get(key)!
  }
}

/** 一只样本股从 SIM_START 起的日线。第 13 只是次新（上市在日历中段，头几天不设涨跌幅），第 17 只停牌到最后十天。 */
function sampleColumns(sample: Sample, index: number, calendar: readonly string[], rulesOn: RulesOn): Columns {
  const out = blankColumns(sample.ref, sample.name, boardOf(sample.venue, sample.code), calendar.length)
  const random = lcg(sample.seed)
  const listedAt = index === 12 ? Math.max(0, calendar.length - 70) : 0
  const listedOn = index === 12 ? calendar[listedAt] : undefined
  const instrument = instrumentOf(sample, listedOn)
  let close = 3 + (sample.seed % 60)
  const base = 500_000 + (sample.seed % 97) * 50_000
  for (let at = 0; at < calendar.length; at++) {
    // 每天的随机数个数固定（不管停没停牌），后面的日子不受前面的分支影响。
    const roll = random()
    // 每 7 只里有一只隔一阵子连跌两周（每 40 个交易日里有 12 天偏跌），给超卖类公式（RSI 超卖回升、超跌反弹）造场景。
    const slump = index % 7 === 3 && (at + sample.seed) % 40 < 12 ? -0.03 : 0
    // 最坏形状的头三只（*ST 超长名、ST、一个字的简称）稳步上行：趋势类公式天天有它们，「全部」范围里一眼看得到长名字怎么摆。
    const climb = index < 3 ? 0.012 : 0
    const drift = (random() - 0.49) * 0.06 + slump + climb
    const openMove = (random() - 0.5) * 0.02
    const wickUp = random() * 0.015
    const wickDown = random() * 0.015
    const surge = random() < 0.13 ? 2.6 : 1
    const size = 0.6 + random()
    if (at < listedAt) continue
    if (index === 16 && at < calendar.length - 10 && at > 20) continue
    const prev = close
    const rules = rulesOn(instrument, calendar[at])
    const limits = rules ? limitPrices(rules, prev, 0.01) : null
    let next = limits
      ? roll < LIMIT_RATE
        ? limits.up
        : Math.min(limits.up, Math.max(limits.down, round2(prev * (1 + drift))))
      : round2(prev * (1 + (at === listedAt ? 0.4 : drift * 2)))
    next = Math.max(0.01, next)
    const fit = (price: number) => (limits ? Math.min(limits.up, Math.max(limits.down, price)) : Math.max(0.01, price))
    const open = fit(round2(prev * (1 + openMove)))
    out.open[at] = open
    out.close[at] = next
    out.high[at] = fit(Math.max(open, next, round2(Math.max(open, next) * (1 + wickUp))))
    out.low[at] = fit(Math.min(open, next, round2(Math.min(open, next) * (1 - wickDown))))
    out.prev[at] = prev
    out.volume[at] = Math.floor(base * size * (limits && next >= limits.up ? 3 : surge))
    out.limits[at] = limits
    close = next
  }
  return out
}

/** 一只模拟 A 股的日线：模拟行情的日 K，昨收与涨跌停取 dayReference（同图上画的）。 */
function instrumentColumns(instrument: SimInstrument, calendar: readonly string[], now: number): Columns {
  const out = blankColumns(
    instrument.ref,
    instrument.name ?? instrument.code,
    instrument.board ?? null,
    calendar.length,
  )
  const index = new Map(calendar.map((date, at) => [date, at]))
  const start = Date.parse(`${calendar[0]}T00:00:00Z`)
  const end = Date.parse(`${calendar[calendar.length - 1]}T00:00:00Z`) + DAY - 1
  for (const bar of simBars(instrument, 'D', { start, end, limit: calendar.length + 10, now })) {
    const dayStart = Math.floor(bar.time / DAY) * DAY
    const at = index.get(new Date(dayStart).toISOString().slice(0, 10))
    const reference = dayReference(instrument, dayStart)
    if (at === undefined || !reference) continue
    out.open[at] = bar.open
    out.high[at] = bar.high
    out.low[at] = bar.low
    out.close[at] = bar.close
    out.prev[at] = reference.prevClose
    out.volume[at] = bar.volume
    out.limits[at] = reference.limits
  }
  return out
}

/** 一个回放日（当天盘中按分钟）的日线只造一份：换范围、改阈值都用同一份，不再从头造 1200 只样本股。 */
const archives = new Map<string, { calendar: string[]; stocks: CnFormulaStock[] }>()
const cache = new Map<string, ReturnType<typeof cnFormulaScreen>>()
/** 缓存几份结果（换范围、改阈值、回放日各一份）。依据：配置——一份约几 MB，8 份够来回切；日线存档同样留 8 份。 */
const CACHE_LIMIT = 8

function remember<T>(map: Map<string, T>, key: string, value: T): T {
  if (map.size >= CACHE_LIMIT) map.delete(map.keys().next().value!)
  map.set(key, value)
  return value
}

function archiveOf(date: string, now: number, dayKey: string) {
  const known = archives.get(dayKey)
  if (known) return known
  const calendar = calendarTo(date)
  if (calendar.length === 0)
    throw new WireError('source_error', `${date} 早于模拟日线的起点`, {
      code: 'not_ready',
      text: `${date} 没有模拟日线`,
    })
  const rulesOn = rulesMemo()
  const stocks: CnFormulaStock[] = [
    ...SIM_INSTRUMENTS.filter((instrument) => instrument.quote === 'CNY' && instrument.board).map((instrument) =>
      instrumentColumns(instrument, calendar, now),
    ),
    ...samples().map((sample, index) => sampleColumns(sample, index, calendar, rulesOn)),
  ].map(({ limits, ...columns }) => ({
    ...columns,
    // 模拟源没有成交额：收盘 × 量 估一个（只给卡片上的「成交额」有数可看）。
    amount: Float64Array.from(columns.close, (close, at) => close * columns.volume[at]),
    limitsOf: (at: number) => limits[at] ?? null,
  }))
  return remember(archives, dayKey, { calendar, stocks })
}

function screen(date: string, now: number, scope: 'filtered' | 'all', settingsText: string) {
  // 当天盘中的日 K 还在走：按分钟换一份；往日的一天一份。
  const live = date === new Date(now + 8 * 3_600_000).toISOString().slice(0, 10)
  const dayKey = `${date}|${live ? Math.floor(now / 60_000) : ''}`
  const key = `${dayKey}|${scope}|${settingsText}`
  const cached = cache.get(key)
  if (cached) return cached
  const settings = parseCnFormulaSettings(settingsText)
  if (settings === null)
    throw new WireError('invalid_request', '参数不对：settings 不是 { 公式: { 阈值名: 数 } } 的 JSON')
  const { calendar, stocks } = archiveOf(date, now, dayKey)
  const started = performance.now()
  const computed = cnFormulaScreen(
    { calendar, stored: calendar.map(() => true), stocks },
    { end: calendar.length - 1, scope, settings },
  )
  const elapsedMs = Math.round(performance.now() - started)
  return remember(cache, key, { ...computed, counts: computed.counts.map((row) => ({ ...row, elapsedMs })) })
}

/** 取一张模拟数据集；参数不对抛 invalid_request。 */
export async function querySimCnFormula(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  if (!isSimCnFormula(dataset)) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = cnFormulaParamsSchema.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const date = simTradeDate(now, parsed.data.date)
  const tables = screen(date, now, parsed.data.scope ?? 'filtered', parsed.data.settings ?? '')
  return {
    dataset,
    asOf: Math.min(now, Date.parse(`${date}T07:00:00Z`)),
    availableAt: now,
    source: { provider: PROVIDER, fallback: false },
    rows: dataset === 'cn.formulaHits' ? tables.hits : tables.counts,
  }
}
