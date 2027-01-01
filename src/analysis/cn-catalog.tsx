// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- .describe() 的中文是写给 Agent 看的组件说明（同 katana-catalog.tsx、agent-guide.ts），不是界面文案，不随界面语言变 */
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicStringListSchema, DynamicStringSchema, DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useLingui } from '@lingui/react/macro'
import { parseSpark } from '@katanaview/market/cn-pools-derived'
import { useMemo } from 'react'
import { z } from 'zod'
import { renderProblem } from '../i18n/problem'
import { formatDateTime, formatTime } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'
import { datasetZone } from '../time/zone'
import { sourcesOf } from './cite-source'
import { staleIn, themeCardsOf, timelineItems, valueOf, windowOfRow } from './cn-pieces'
import { formatValue, isStaleValue, plainText } from './format'
import type { AnalysisEnv } from './functions'
import { moodLack } from './mood-lack'
import { poolBuckets } from './pulse-buckets'
import { BADGE_TONES, lackOf, tableData, type TableRow } from './table-rows'
import { useBoardFocus } from './adapters/board-focus'
import type { HoverInfo } from './adapters/HoverLayer'
import { EMOTION_DIMENSIONS, EmotionRadarView } from './adapters/EmotionRadarView'
import { TableLoading } from './views/TableLoading'
import { PulseView } from './adapters/PulseView'
import { FearGreedBoardView } from './adapters/FearGreedBoardView'
import { RpsBoardView } from './adapters/RpsBoardView'
import { rpsParams } from './rps-model'
import { ScoreCycleView } from './adapters/ScoreCycleView'
import { SentimentView } from './adapters/SentimentView'
import { emotionLevelIndex } from './emotion-levels'
import { sentimentCompare } from './sentiment-compare'
import { ThemeCardsView } from './adapters/ThemeCardsView'
import { TimelineView } from './adapters/TimelineView'
import { createBoardRotationComponents } from './board-rotation-catalog'
import { createAuctionHoldComponents } from './auction-hold-catalog'
import { createBoardDensityComponents } from './board-density-catalog'
import { createNearLimitComponents } from './near-limit-catalog'
import { createBoardQuadrantComponents } from './board-quadrant-catalog'
import { createLadderReplayComponents } from './ladder-replay-catalog'
import { createLeadStockComponents } from './lead-stock-catalog'
import { createMoneyShiftComponents } from './money-shift-catalog'
import { createNextSealComponents } from './next-seal-catalog'
import { createBoardStrengthComponents } from './board-strength-catalog'
import { createDigestComponents } from './digest-catalog'
import { createFormulaComponents } from './formula-catalog'
import { createFinancialsComponents } from './financials-catalog'
import { createLimitDeskComponents } from './limit-desk-catalog'
import { createDeskComponents } from './desk-catalog'
import { createSealBookComponents } from './seal-book-catalog'
import { createEmotionCurvesComponents } from './emotion-curves-catalog'
import { createCnEventsComponents } from './cn-events-catalog'
import { createKeyNewsComponents } from './key-news-catalog'
import { createBullHistoryComponents } from './bull-history-catalog'
import { createReminderComponents } from './reminder-catalog'
import { createThemePoolComponents } from './theme-pool-catalog'
import { createAuctionComponents } from './auction-catalog'
import { createAuctionScoreComponents } from './auction-score-catalog'
import { createIntradayComponents } from './intraday-catalog'
import { createMinuteSignalsComponents } from './minute-signals-catalog'

// A 股的四个件（#2194）：MarketPulse 市场全景条、ThemeCards 题材卡、LimitTimeline 涨停时间线、Sentiment 情绪温度。
// 件是 KatanaUI 的 A 股件包（@katana-ui/react/cn，#110），这里只登记目录：名字中性（不带数据源名），数与字段都由定义里的平台函数与字段名给，
// 取不到写「—」并带原因（件自己的约定）。跟目录里别的件一样：渲染端只认这里的组件，不放图片、链接、网页、iframe，没有下单动作。

const VALUE = DynamicValueSchema

const BUCKETS = z
  .array(
    z
      .object({
        label: z.string().describe('档名（如「>7%」）'),
        field: z.string().describe('第一行的哪个字段是这一档的家数'),
        tone: z.enum(BADGE_TONES).optional(),
      })
      .strict(),
  )
  .min(1)
  .max(20)

const HOVER = z
  .array(
    z
      .object({
        field: z.string().describe('这一行的哪个字段'),
        label: z.string().describe('小卡里的名字'),
        format: z
          .enum(['text', 'time', 'number', 'percent', 'cnAmount'])
          .optional()
          .describe('值的写法：text 原样（默认）、time 钟点、number、percent（小数）、cnAmount 万 / 亿'),
      })
      .strict(),
  )
  .min(1)
  .max(10)

/** 市场全景条（件名中性：任何市场的「涨跌家数加涨停跌停加分布」都能用）；A 股的数据集 cn.breadth、cn.sentiment 给数。 */
const MarketPulseApi = {
  name: 'MarketPulse',
  schema: z
    .object({
      counts: VALUE.describe('家数 { rising, falling, limitUp, limitDown, flat }，各用 field 取'),
      readings: VALUE.optional().describe(
        '小字读数：键可选 nonStLimitUp、broken、highestBoard、limitUpAmount、sealEstimate、yesterdayLimitUp、yesterdayLimitDown、yesterdayBroken、turnover、turnoverForecast、mainNetInflow；金额是元',
      ),
      distribution: z
        .object({
          rows: VALUE.describe('分好档的分布：取第一行'),
          buckets: BUCKETS.describe('从左到右的档，每档一个字段'),
          pool: VALUE.optional(),
        })
        .strict()
        .optional()
        .describe('最右的涨跌分布柱'),
      sealRate: VALUE.optional().describe('封板率'),
      unavailable: z.record(z.string(), z.string()).optional().describe('没来源的读数：键同 readings，值是原因'),
      basis: DynamicStringSchema.optional().describe('昨日读数后的说明（如基准日）'),
    })
    .strict(),
} satisfies ComponentApi

/** 题材卡：题材表一行一张卡，成员取涨停原因表里带这个题材的票，催化一句取成员里龙头的涨停原因（带来源）。 */
const ThemeCardsApi = {
  name: 'ThemeCards',
  schema: z
    .object({
      rows: VALUE.describe('题材表（如 cn.themes），已排好'),
      themeField: z.string().describe('题材名的字段'),
      countField: z.string().optional().describe('涨停家数的字段；不给数成员'),
      highestField: z.string().optional().describe('最高连板的字段'),
      members: z
        .object({
          rows: VALUE.describe('涨停原因表（如 cn.limitUpReasons）：一只票一行'),
          codeField: z.string().describe('代码的字段，点成员联动'),
          nameField: z.string().describe('名称的字段'),
          timeField: z.string().describe('首封时刻字段（毫秒）'),
          streakField: z.string().optional().describe('连板的字段：数，或「首板」「3天2板」这类文字'),
          reasonsField: z.string().describe('涨停原因的字段，题材用「+」连；成员按它归题材，龙头的原因当催化'),
        })
        .strict(),
      hover: HOVER.optional().describe('小卡字段'),
      stocks: z
        .object({
          rows: VALUE.describe('个股表（如 cn.ladder）'),
          codeField: z.string().describe('代码的字段'),
          amountField: z.string().optional().describe('成交额的字段：卡上画成员之和与条'),
          sparkField: z.string().optional().describe('分时的字段（数组的 JSON 文字）：成员行画迷你线'),
        })
        .strict()
        .optional()
        .describe('卡上多成交额条与分时'),
      value: DynamicStringListSchema.optional().describe('点卡写题材进此路径，别的组件按它筛'),
      limit: z.number().int().min(1).max(50).optional().describe('最多几张卡，默认 12'),
    })
    .strict(),
} satisfies ComponentApi

/** 涨停时间线：按封板时刻（分钟）聚合的蛇形时刻轴，站点下挂个股小卡。 */
const LimitTimelineApi = {
  name: 'LimitTimeline',
  schema: z
    .object({
      rows: VALUE.describe('涨停的票（如 cn.limitUpReasons）'),
      codeField: z.string().describe('代码的字段，点小卡联动'),
      nameField: z.string().describe('名称的字段'),
      timeField: z.string().describe('首次封板时刻的字段（毫秒时间戳）'),
      streakField: z.string().optional().describe('连板的字段（数或「3天2板」）'),
      themesField: z.string().optional().describe('题材的字段，用「+」连'),
      amounts: z
        .object({
          rows: VALUE.describe('带成交额的表（如 cn.limitUp）'),
          codeField: z.string(),
          amountField: z.string().describe('成交额（元）的字段'),
        })
        .strict()
        .optional()
        .describe('按代码补小卡成交额'),
      hover: HOVER.optional().describe('小卡字段'),
    })
    .strict(),
} satisfies ComponentApi

/** 情绪温度：0 到 100 的读数加五档色带，色带下写口径，可带今昨对比。 */
const SentimentApi = {
  name: 'Sentiment',
  schema: z
    .object({
      score: VALUE.describe('0–100'),
      // 评分取自的那张表（cn.sentiment）：没有评分时据它写还在取还是没取到。
      rows: VALUE.optional().describe('当日情绪'),
      basis: DynamicStringSchema.optional().describe('评分口径'),
      level: VALUE.optional().describe('档位'),
      digest: VALUE.optional().describe('每日汇总'),
      today: VALUE.optional().describe('limitUp、limitDown、sealRate（小数）、broken'),
      yesterday: VALUE.optional().describe('同今日'),
    })
    .strict(),
} satisfies ComponentApi

/** 情绪雷达（#2670）：六维情绪分画成雷达，中心总分与档位；value 绑 /params 下一个文字参数存自定义权重与档位线。 */
const EmotionRadarApi = {
  name: 'EmotionRadar',
  schema: z
    .object({
      dimensions: VALUE.describe('六维 { index, profit, money, speculation, resilience, mainline }'),
      // 六个维度取自的那张表（cn.sentiment）：没有总分时据它写还在取、往日没有还是没取到。
      rows: VALUE.optional(),
      value: DynamicStringSchema.optional().describe('口径，绑 /params'),
    })
    .strict(),
} satisfies ComponentApi

/**
 * RPS 强度的整格（#2674）：在池的票、池回溯、悬停卡、情绪表、复制与导出都在件里，定义只给表与各个参数。
 * 参数一项一个属性、各绑 /params/<名字>：绑整个 /params 时下拉改了子路径，件收不到更新（实测，A2UI 0.15 的路径订阅不往上传）。
 * 只给内置工具用，不写进 Agent 的说明（agent-guide.ts 的 BUILT_IN_ONLY）。
 */
const RPS_PARAM = DynamicStringSchema.optional()
const RpsBoardApi = {
  name: 'RpsBoard',
  schema: z
    .object({
      rows: VALUE.describe('cn.rps 的表'),
      need: RPS_PARAM,
      show: RPS_PARAM,
      days: RPS_PARAM,
      position: RPS_PARAM,
      scope: RPS_PARAM,
      listed: RPS_PARAM,
      view: RPS_PARAM,
    })
    .strict(),
} satisfies ComponentApi

/**
 * 恐贪指数的整格（#2679）：读数、对照、逐日走势与成分拆解都在件里现算（市场包 cn-fear-greed.ts），定义只给情绪走势的表与交易日。
 * 点走势上的一天经 link 改交易日。只给内置工具用，不写进 Agent 的说明（agent-guide.ts 的 BUILT_IN_ONLY）。
 */
const FearGreedBoardApi = {
  name: 'FearGreedBoard',
  schema: z
    .object({
      rows: VALUE.describe('cn.sentimentHistory 的表（days 取 400）'),
      date: DynamicStringSchema.optional().describe('交易日，绑 /tradeDate；空是最近一个交易日'),
    })
    .strict(),
} satisfies ComponentApi

/** 绑到数据模型路径的属性，渲染器给一个 set<名字>（A2UI 的 generic-binder）；没有就是 undefined。 */
const setter = (props: object, name: string): ((value: string) => void) | undefined => {
  const set: unknown = (props as Record<string, unknown>)[name]
  return typeof set === 'function' ? (value: string) => (set as (value: string) => void)(value) : undefined
}

const TONES = ['neutral', 'ok', 'warn', 'danger'] as const

/** 分数周期：0 到 100 的逐日分数，下方是调用方判好的阶段色带，底下一排分项小线图；市场环境的主图（#2643）。 */
const ScoreCycleApi = {
  name: 'ScoreCycle',
  schema: z
    .object({
      rows: VALUE.describe('逐日表（如 cn.regimeHistory）'),
      dateField: z.string(),
      scoreField: z.string().describe('0 到 100'),
      stageField: z.string().describe('stages 的 id'),
      scoreName: z.string().describe('读数名'),
      stages: z
        .array(
          z
            .object({
              id: z.string(),
              name: z.string(),
              tone: z.enum(TONES).describe('阶段的语气色：neutral 灰、ok 绿、warn 黄、danger 红；不表示涨跌'),
            })
            .strict(),
        )
        .min(1)
        .max(12)
        .describe('阶段 { id, name, tone }'),
      thresholds: z
        .array(
          z
            .object({
              value: z.number().min(0).max(100),
              label: z.string().optional(),
              tone: z.enum(TONES).optional(),
              band: z.string().optional().describe('分数在这条线以上（到上一条线为止）叫什么档，如「强势」'),
            })
            .strict(),
        )
        .max(8)
        .optional()
        .describe('阈值线 { value, label?, band? }'),
      floorBand: z.string().optional().describe('最低线以下的档名，如「弱势」'),
      metrics: z
        .array(
          z
            .object({
              field: z.string(),
              label: z.string(),
              format: z.enum(['number', 'percent']).optional().describe('number 整数（默认）、percent（列是小数）'),
              unit: z.string().optional().describe('number 后面的单位（如「家」「板」）'),
            })
            .strict(),
        )
        .max(8)
        .optional()
        .describe('分项小线图 { field, label, format?, unit? }'),
    })
    .strict(),
} satisfies ComponentApi

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const asRecord = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {})

/** 钟点按交易所时区写；小卡里一行的值。 */
function hoverText(value: unknown, format: string | undefined, zone: ReturnType<typeof datasetZone>): string {
  if (value === undefined || value === null || value === '') return '—'
  if (format === 'time') return typeof value === 'number' ? formatTime(value, false, zone) : plainText(value)
  if (format === 'number' || format === 'percent' || format === 'cnAmount')
    return formatValue(value, format, { digits: format === 'number' ? 0 : undefined, signed: false, zone }).text
  return plainText(value)
}

/** 小卡的内容：每只票一张，按代码取；标题是名称。 */
function hoverCards(
  rows: readonly TableRow[],
  keys: { code: string; name: string },
  hover: readonly { field: string; label: string; format?: string }[] | undefined,
  zone: ReturnType<typeof datasetZone>,
): ReadonlyMap<string, HoverInfo> {
  const cards = new Map<string, HoverInfo>()
  if (!hover) return cards
  for (const row of rows) {
    const code = plainText(row[keys.code])
    if (!code || cards.has(code)) continue
    cards.set(code, {
      title: plainText(row[keys.name]) || code,
      lines: hover.map((item): readonly [string, string] => [
        item.label,
        hoverText(row[item.field], item.format, zone),
      ]),
    })
  }
  return cards
}

/** 表的第一行写的是哪一天；没写是 null。 */
const dayOfTable = (table: unknown): string | null => {
  const date = tableData(table).rows[0]?.date
  return typeof date === 'string' ? date : null
}

/** 这几个件的实现；env 给联动（点成员、点小卡换联动组的品种）。 */
export function createCnComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(MarketPulseApi, ({ props }) => {
      const { t, i18n } = useLingui()
      const display = useDisplayZone()
      const reason = (problem: unknown) => renderProblem(problem as Parameters<typeof renderProblem>[0], i18n)
      const read = (value: unknown) => {
        const { value: number, reason: why } = valueOf(value, reason)
        return why === undefined ? number : { value: number, reason: why }
      }
      const counts = asRecord(props.counts)
      const given = asRecord(props.readings)
      const readings = {
        // 没有来源的读数（昨日跌停、预估成交额这些）：值是空的、原因是定义里写的，件写「—」并把原因放悬停。
        ...Object.fromEntries(
          Object.entries(props.unavailable ?? {}).map(([key, why]) => [key, { value: null, reason: why }]),
        ),
        ...Object.fromEntries(Object.entries(given).map(([key, value]) => [key, read(value)])),
      }
      const distribution = props.distribution
      const data = distribution ? tableData(distribution.rows) : null
      const first = data?.rows[0]
      // 数据时间照旧写出来：这几个数是当天最新的（上游只给当天），换了交易日也不装成往日（原来的涨跌分布柱头上那一行，#2194 合进全景条后补回）。
      const asOf = (distribution?.rows as { asOf?: unknown } | null)?.asOf
      const asOfText =
        typeof asOf === 'number'
          ? t`数据时间 ${formatDateTime(asOf, datasetZone(display, data?.exchangeZone ?? null))}`
          : undefined
      // 取不到的档写「—」不画柱，不当成 0（决策记录 0005，同 Histogram 的档）；负数、非数不是家数，同样写「—」。
      const rough = distribution?.buckets.map((bucket) => {
        const count = first?.[bucket.field]
        return {
          field: bucket.field,
          label: bucket.label,
          tone: bucket.tone ?? ('neutral' as const),
          count: typeof count === 'number' && Number.isFinite(count) && count >= 0 ? count : null,
        }
      })
      const buckets =
        rough &&
        poolBuckets(
          rough,
          { limitUp: valueOf(counts.limitUp, reason).value, limitDown: valueOf(counts.limitDown, reason).value },
          { buckets: dayOfTable(distribution?.rows), pool: dayOfTable(distribution?.pool) },
        )
      return (
        <PulseView
          counts={{
            rising: read(counts.rising),
            falling: read(counts.falling),
            limitUp: read(counts.limitUp),
            limitDown: read(counts.limitDown),
            flat: read(counts.flat),
          }}
          readings={readings}
          buckets={buckets}
          reason={data?.reason}
          lack={data && lackOf(distribution?.rows, data)}
          basis={props.basis === undefined ? undefined : plainText(props.basis)}
          asOf={asOfText}
          dense={'sealRate' in props}
          sealRate={valueOf(props.sealRate, reason).value}
          stale={staleIn([...Object.values(counts), ...Object.values(given), distribution?.rows])}
        />
      )
    }),
    createComponentImplementation(ThemeCardsApi, ({ props }) => {
      const display = useDisplayZone()
      const themes = tableData(props.rows)
      const members = tableData(props.members.rows)
      const stocks = props.stocks ? tableData(props.stocks.rows) : null
      const zone = datasetZone(display, members.exchangeZone ?? themes.exchangeZone)
      const sources = sourcesOf(props.members.rows)
      const source = sources[0]
        ? `${sources[0].name}${sources[0].provider ? ` · ${sources[0].provider}` : ''}`
        : undefined
      const focus = useBoardFocus()
      const all = themeCardsOf(
        themes.rows,
        members.rows,
        { theme: props.themeField, count: props.countField, highest: props.highestField },
        {
          code: props.members.codeField,
          name: props.members.nameField,
          time: props.members.timeField,
          streak: props.members.streakField,
          reasons: props.members.reasonsField,
        },
        zone,
        source,
        stocks
          ? new Map(
              stocks.rows.map((row) => [
                plainText(row[props.stocks!.codeField]),
                {
                  amount: props.stocks!.amountField
                    ? (valueOf(row[props.stocks!.amountField], () => '').value ?? null)
                    : null,
                  spark: props.stocks!.sparkField ? parseSpark(row[props.stocks!.sparkField]) : null,
                  // 个股表带几天几板（cn.ladder 的 statDays、statCount，#3004）就带上：成员徽标写它，卡上补最强的那个。不进 schema，表里没有这两列就没有。
                  window: windowOfRow(row),
                },
              ]),
            )
          : undefined,
      )
      // 看板选中的题材排在后面、这一排画不到它时，换到最前面：选中的一定看得见。
      const at = focus ? all.findIndex((card) => card.key === focus.name) : -1
      const limit = props.limit ?? 12
      const cards = (at >= limit ? [all[at], ...all.filter((_, position) => position !== at)] : all).slice(0, limit)
      // 绑到数据模型的路径时用渲染器给的 setValue（同 FilterPills）。没绑它也在，只是写了没反应，所以看板的选中排在它前面（#3124）。
      const set: unknown = (props as { setValue?: unknown }).setValue
      // 当前选中的题材（绑的路径里的第一个值）：卡上描边高亮。
      const picked: unknown = (props as { value?: unknown }).value
      const selected =
        Array.isArray(picked) && typeof picked[0] === 'string' && picked[0] ? picked[0] : focus?.name || undefined
      return (
        <ThemeCardsView
          themes={cards}
          cards={hoverCards(
            members.rows,
            { code: props.members.codeField, name: props.members.nameField },
            props.hover,
            zone,
          )}
          onSelect={(code) => env.link('symbol', code)}
          // 点卡头或卡脚选这个题材；再点一下已选中的那张：取消筛选（跟药丸一样点已选的就取消）。
          onPick={
            focus && !Array.isArray(picked)
              ? (key) => focus.pick(selected === key ? '' : key)
              : typeof set === 'function'
                ? (key) => (set as (value: string[]) => void)(selected === key ? [] : [key])
                : undefined
          }
          selected={selected}
          dimmed={focus !== null && cards.some((card) => card.key === selected)}
          reason={themes.reason ?? members.reason}
        />
      )
    }),
    createComponentImplementation(LimitTimelineApi, ({ props }) => {
      const display = useDisplayZone()
      const data = tableData(props.rows)
      const amounts = props.amounts ? tableData(props.amounts.rows) : null
      const zone = datasetZone(display, data.exchangeZone)
      const items = timelineItems(
        data.rows,
        {
          code: props.codeField,
          name: props.nameField,
          time: props.timeField,
          streak: props.streakField,
          themes: props.themesField,
        },
        zone,
        amounts && props.amounts
          ? { rows: amounts.rows, codeField: props.amounts.codeField, amountField: props.amounts.amountField }
          : undefined,
      )
      return (
        <TimelineView
          items={items}
          cards={hoverCards(data.rows, { code: props.codeField, name: props.nameField }, props.hover, zone)}
          onSelect={(code) => env.link('symbol', code)}
          reason={data.reason}
        />
      )
    }),
    createComponentImplementation(ScoreCycleApi, ({ props }) => {
      const data = tableData(props.rows)
      // 取不到的数写 NaN：件把那天的线断开、小线图留空，不当成 0（决策记录 0005）。
      const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : Number.NaN)
      const rows = [...data.rows].sort((a, b) =>
        plainText(a[props.dateField]).localeCompare(plainText(b[props.dateField])),
      )
      const days = rows.map((row) => ({
        date: plainText(row[props.dateField]),
        score: num(row[props.scoreField]),
        stage: plainText(row[props.stageField]),
      }))
      const metrics = (props.metrics ?? []).map((metric) => ({
        key: metric.field,
        label: metric.label,
        values: rows.map((row) => num(row[metric.field])),
        format:
          metric.format === 'percent'
            ? (value: number) => (Number.isFinite(value) ? `${Math.round(value * 100)}%` : '—')
            : (value: number) =>
                Number.isFinite(value) ? `${Math.round(value)}${metric.unit ? ` ${metric.unit}` : ''}` : '—',
      }))
      return (
        <ScoreCycleView
          title={props.scoreName}
          scoreName={props.scoreName}
          days={days}
          stages={props.stages}
          metrics={metrics}
          thresholds={props.thresholds ?? []}
          floorBand={props.floorBand}
          reason={data.reason}
        />
      )
    }),
    createComponentImplementation(SentimentApi, ({ props }) => {
      const { i18n } = useLingui()
      const reason = (problem: unknown) => renderProblem(problem as Parameters<typeof renderProblem>[0], i18n)
      const score = valueOf(props.score, reason)
      const raw = (value: unknown) => (isStaleValue(value) ? value.value : value)
      const level = raw(props.level)
      // 今昨两列（#3115）：给了两张表就按日期挑（今列 cn.sentiment 那天、昨列每日汇总的前一交易日，每次渲染现挑）；没给用 today / yesterday（Agent 自己取的数）。
      const source = (value: unknown) => {
        const data = tableData(raw(value))
        return data.reason === null ? { rows: data.rows } : { rows: [], failure: reason(data.reason) }
      }
      const picked =
        props.rows === undefined || props.digest === undefined
          ? undefined
          : sentimentCompare(source(props.rows), source(props.digest))
      const stats = (value: unknown) => {
        if (value === undefined) return undefined
        const record = asRecord(raw(value))
        const read = (key: string, scale = 1) => {
          const { value: number, reason: why } = valueOf(record[key], reason)
          return why === undefined ? (number === null ? null : number * scale) : { value: number, reason: why }
        }
        return {
          limitUp: read('limitUp'),
          limitDown: read('limitDown'),
          sealRate: read('sealRate', 100),
          broken: read('broken'),
        }
      }
      return (
        <SentimentView
          score={score.value}
          reason={score.reason}
          level={emotionLevelIndex(level, score.value)}
          lack={'rows' in props && score.value === null ? moodLack(props.rows) : null}
          basis={props.basis === undefined ? undefined : plainText(props.basis)}
          today={picked ? picked.today : stats(props.today)}
          yesterday={picked ? picked.yesterday : stats(props.yesterday)}
          stale={staleIn([props.score, props.level, props.rows, props.digest, props.today, props.yesterday])}
        />
      )
    }),
    createComponentImplementation(EmotionRadarApi, ({ props }) => {
      const { i18n } = useLingui()
      const reason = (problem: unknown) => renderProblem(problem as Parameters<typeof renderProblem>[0], i18n)
      const record = asRecord(isStaleValue(props.dimensions) ? props.dimensions.value : props.dimensions)
      const read = EMOTION_DIMENSIONS.map((key) => [key, valueOf(record[key], reason)] as const)
      // 绑到 /params 的路径时渲染器给 setValue（同 ThemeCards）；没绑就只看不调。
      const set: unknown = (props as { setValue?: unknown }).setValue
      return (
        <EmotionRadarView
          values={Object.fromEntries(read.map(([key, item]) => [key, item.value]))}
          reasons={Object.fromEntries(read.map(([key, item]) => [key, item.reason]))}
          tuning={typeof props.value === 'string' ? props.value : ''}
          lack={'rows' in props ? moodLack(props.rows) : null}
          stale={staleIn([props.dimensions, props.rows])}
          onTuning={typeof set === 'function' ? (text) => (set as (value: string) => void)(text) : undefined}
        />
      )
    }),
    createComponentImplementation(RpsBoardApi, ({ props }) => {
      const { need, show, days, position, scope, listed, view } = props
      // 参数按值记：同样的参数不重算（一张表 5000 多只票，每只 31 天）。
      const params = useMemo(
        () => rpsParams({ need, show, days, position, scope, listed, view }),
        [need, show, days, position, scope, listed, view],
      )
      const data = useMemo(() => tableData(props.rows), [props.rows])
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry}>
          <RpsBoardView
            data={data}
            params={params}
            source={env.source}
            onLink={(symbol) => env.link('symbol', symbol)}
            actions={env.rowActions}
            onShow={setter(props, 'setShow')}
            onPosition={setter(props, 'setPosition')}
          />
        </TableLoading>
      )
    }),
    createComponentImplementation(FearGreedBoardApi, ({ props }) => {
      const data = useMemo(() => tableData(props.rows), [props.rows])
      const date = typeof props.date === 'string' && props.date !== '' ? props.date : null
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry}>
          <FearGreedBoardView data={data} asOf={date} onPick={(day) => env.link('tradeDate', day)} />
        </TableLoading>
      )
    }),
    // 板块盘中轮动（BoardRotation）：登记与实现在 board-rotation-catalog.tsx。
    ...createBoardRotationComponents(env),
    // 资金轮动（MoneyShift，#3124）：登记与实现在 money-shift-catalog.tsx。
    ...createMoneyShiftComponents(env),
    // 连板回放（LadderReplay，#3124）：登记与实现在 ladder-replay-catalog.tsx。
    ...createLadderReplayComponents(env),
    ...createLeadStockComponents(env),
    // 板块强弱图（BoardQuadrant，#3124）：登记与实现在 board-quadrant-catalog.tsx。
    ...createBoardQuadrantComponents(env),
    // 明日连板概率（NextSeal，#3124）：登记与实现在 next-seal-catalog.tsx。
    ...createNextSealComponents(env),
    // 涨停留存（AuctionHold，#3124）：登记与实现在 auction-hold-catalog.tsx。
    ...createAuctionHoldComponents(env),
    // 临近涨停（NearLimit，#2453）：登记与实现在 near-limit-catalog.tsx。
    ...createNearLimitComponents(env),
    // 看板报头、题材龙头、打板盈亏（#3124）：登记在 board-density-catalog.tsx。
    ...createBoardDensityComponents(env),
    // 概念强度（BoardStrength）：登记与实现在 board-strength-catalog.tsx。
    ...createBoardStrengthComponents(env),
    // 选股公式（FormulaScreen）：登记与实现在 formula-catalog.tsx。
    ...createFormulaComponents(env),
    // 财务分析（Financials）：登记在 financials-catalog.tsx，视图与品种详情的「财务」共用。
    ...createFinancialsComponents(),
    // 题材涨停（LimitDesk、TurnoverForecast，#2739）：登记与实现在 limit-desk-catalog.tsx。
    ...createLimitDeskComponents(env),
    // 封板盘口（SealBook，#2768）：登记与实现在 seal-book-catalog.tsx。
    ...createSealBookComponents(env),
    // 今天看什么、昨天涨停的、收盘一览（#3124）：登记与实现在 desk-catalog.tsx。
    ...createDeskComponents(env),
    // 情绪走势（EmotionCurves，#2703）：登记与实现在 emotion-curves-catalog.tsx。
    ...createEmotionCurvesComponents(env),
    // A 股事件日历（CnEvents）：登记与实现在 cn-events-catalog.tsx。
    ...createCnEventsComponents(env),
    // 每日数据汇总与今昨对比（DailyDigest、CloseCompare）：登记在 digest-catalog.tsx。
    ...createDigestComponents(env),
    // 重点资讯（KeyNews）：登记与实现在 key-news-catalog.tsx。
    ...createKeyNewsComponents(env),
    // 历史牛股（BullHistory，#2990）：登记与实现在 bull-history-catalog.tsx。
    ...createBullHistoryComponents(env),
    // 今日重要提醒（ReminderList）：登记与实现在 reminder-catalog.tsx。
    ...createReminderComponents(env),
    // 最强题材的池子明细（ThemePool，#3004）：登记与实现在 theme-pool-catalog.tsx。
    ...createThemePoolComponents(env),
    // 竞价（AuctionDesk）：登记与实现在 auction-catalog.tsx。
    ...createAuctionComponents(env),
    // 竞价评分（AuctionScore，#2762）：登记与实现在 auction-score-catalog.tsx。
    ...createAuctionScoreComponents(env),
    // 盘中异动聚合、5 分钟涨速、行情明细（#2689）：登记与实现在 intraday-catalog.tsx。
    ...createIntradayComponents(env),
    // 分钟信号（MinuteSignals，#3043）：登记与实现在 minute-signals-catalog.tsx。
    ...createMinuteSignalsComponents(env),
  ]
}
