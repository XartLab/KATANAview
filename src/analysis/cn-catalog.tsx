// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- .describe() 的中文是写给 Agent 看的组件说明（同 katana-catalog.tsx、agent-guide.ts），不是界面文案，不随界面语言变 */
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicStringListSchema, DynamicStringSchema, DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useLingui } from '@lingui/react/macro'
import { parseSpark } from '@katanaview/market/cn-pools-derived'
import { z } from 'zod'
import { renderProblem } from '../i18n/problem'
import { formatDateTime, formatTime } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'
import { datasetZone } from '../time/zone'
import { sourcesOf } from './cite-source'
import { themeCardsOf, timelineItems, valueOf } from './cn-pieces'
import { formatValue, isStaleValue, plainText } from './format'
import type { AnalysisEnv } from './functions'
import { BADGE_TONES, tableData, type TableRow } from './table-rows'
import type { HoverInfo } from './adapters/HoverLayer'
import { PulseView } from './adapters/PulseView'
import { ScoreCycleView } from './adapters/ScoreCycleView'
import { SentimentView } from './adapters/SentimentView'
import { ThemeCardsView } from './adapters/ThemeCardsView'
import { TimelineView } from './adapters/TimelineView'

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
      counts: VALUE.describe('五个大数（家数）：{ rising, falling, limitUp, limitDown, flat }，每项用 field 取'),
      readings: VALUE.optional().describe(
        '小字读数：键可选 nonStLimitUp、broken、highestBoard、limitUpAmount、sealEstimate、yesterdayLimitUp、yesterdayLimitDown、yesterdayBroken、turnover、turnoverForecast、mainNetInflow；金额是元',
      ),
      distribution: z
        .object({
          rows: VALUE.describe('分好档的分布：取第一行'),
          buckets: BUCKETS.describe('从左到右的档，每档一个字段'),
        })
        .strict()
        .optional()
        .describe('最右的涨跌分布柱'),
      unavailable: z
        .record(z.string(), z.string())
        .optional()
        .describe('没来源的读数：键同 readings，值是原因，写「—」'),
      basis: DynamicStringSchema.optional().describe('昨日读数后的说明（如基准日）'),
    })
    .strict(),
} satisfies ComponentApi

/** 题材卡：题材表一行一张卡，成员取涨停原因表里带这个题材的票，催化一句取成员里龙头的涨停原因（带来源）。 */
const ThemeCardsApi = {
  name: 'ThemeCards',
  schema: z
    .object({
      rows: VALUE.describe('题材表（如 cn.themes）：一行一个题材，已排好'),
      themeField: z.string().describe('题材名的字段'),
      countField: z.string().optional().describe('涨停家数的字段；不给数成员'),
      highestField: z.string().optional().describe('最高连板的字段；不给取成员里最高的'),
      members: z
        .object({
          rows: VALUE.describe('涨停原因表（如 cn.limitUpReasons）：一只票一行'),
          codeField: z.string().describe('代码的字段，点成员联动'),
          nameField: z.string().describe('名称的字段'),
          timeField: z.string().describe('首次封板时刻的字段（毫秒时间戳）'),
          streakField: z.string().optional().describe('连板的字段：数，或「首板」「3天2板」这类文字'),
          reasonsField: z.string().describe('涨停原因的字段，题材用「+」连；成员按它归题材，龙头的原因当催化'),
        })
        .strict(),
      hover: HOVER.optional().describe('悬停成员行出小卡的字段'),
      stocks: z
        .object({
          rows: VALUE.describe('个股表（如 cn.ladder）'),
          codeField: z.string().describe('代码的字段'),
          amountField: z.string().optional().describe('成交额的字段：卡上画成员之和与条'),
          sparkField: z.string().optional().describe('分时的字段（数组的 JSON 文字）：成员行画迷你线'),
        })
        .strict()
        .optional()
        .describe('给了卡上多成交额条与成员分时'),
      value: DynamicStringListSchema.optional().describe(
        '点卡把题材写进这个路径（{ "@path": "/theme" }），别的组件按它筛',
      ),
      limit: z.number().int().min(1).max(50).optional().describe('最多几张卡，默认 12'),
    })
    .strict(),
} satisfies ComponentApi

/** 涨停时间线：按封板时刻（分钟）聚合的蛇形时刻轴，站点下挂个股小卡。 */
const LimitTimelineApi = {
  name: 'LimitTimeline',
  schema: z
    .object({
      rows: VALUE.describe('涨停的票（如 cn.limitUpReasons）：一只票一行'),
      codeField: z.string().describe('代码的字段，点小卡联动'),
      nameField: z.string().describe('名称的字段'),
      timeField: z.string().describe('首次封板时刻的字段（毫秒时间戳）'),
      streakField: z.string().optional().describe('连板的字段：数，或「首板」「3天2板」这类文字'),
      themesField: z.string().optional().describe('题材的字段，用「+」连；小卡写第一个，筛选用全部'),
      amounts: z
        .object({
          rows: VALUE.describe('带成交额的表（如 cn.limitUp）'),
          codeField: z.string(),
          amountField: z.string().describe('成交额（元）的字段'),
        })
        .strict()
        .optional()
        .describe('小卡上的成交额按代码从这张表补'),
      hover: HOVER.optional().describe('悬停个股小卡出小卡的字段'),
    })
    .strict(),
} satisfies ComponentApi

/** 情绪温度：0 到 100 的读数加五档色带，色带下写口径，可带今昨对比。 */
const SentimentApi = {
  name: 'Sentiment',
  schema: z
    .object({
      score: VALUE.describe('评分 0 到 100，用 field 取'),
      basis: DynamicStringSchema.optional().describe('评分口径的一句话（怎么算、有没有历史校准）'),
      today: VALUE.optional().describe('今日四项 { limitUp, limitDown, sealRate（小数）, broken }'),
      yesterday: VALUE.optional().describe('昨日四项，同 today；两个都不给不画对比'),
    })
    .strict(),
} satisfies ComponentApi

const TONES = ['neutral', 'ok', 'warn', 'danger'] as const

/** 分数周期：0 到 100 的逐日分数，下方是调用方判好的阶段色带，底下一排分项小线图；市场环境的主图（#2643）。 */
const ScoreCycleApi = {
  name: 'ScoreCycle',
  schema: z
    .object({
      rows: VALUE.describe('逐日的表（如 cn.regimeHistory）'),
      dateField: z.string(),
      scoreField: z.string().describe('0 到 100'),
      stageField: z.string().describe('值是 stages 的 id'),
      scoreName: z.string().describe('读数的名字'),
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
      floorBand: z.string().optional().describe('分数低于最低一条线叫什么档，如「弱势」'),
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
      const buckets = distribution?.buckets.map((bucket) => {
        const count = first?.[bucket.field]
        return {
          label: bucket.label,
          tone: bucket.tone ?? ('neutral' as const),
          count: typeof count === 'number' && Number.isFinite(count) && count >= 0 ? count : null,
        }
      })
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
          basis={props.basis === undefined ? undefined : plainText(props.basis)}
          asOf={asOfText}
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
      const cards = themeCardsOf(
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
                },
              ]),
            )
          : undefined,
      ).slice(0, props.limit ?? 12)
      // 绑到数据模型的路径时渲染器给 setValue（同 FilterPills）；没绑就没有，卡脚是普通文字。
      const set: unknown = (props as { setValue?: unknown }).setValue
      // 当前选中的题材（绑的路径里的第一个值）：卡上描边高亮。
      const picked: unknown = (props as { value?: unknown }).value
      const selected = Array.isArray(picked) && typeof picked[0] === 'string' && picked[0] ? picked[0] : undefined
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
            typeof set === 'function'
              ? (key) => (set as (value: string[]) => void)(selected === key ? [] : [key])
              : undefined
          }
          selected={selected}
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
      const stats = (value: unknown) => {
        if (value === undefined) return undefined
        const record = asRecord(isStaleValue(value) ? value.value : value)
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
          basis={props.basis === undefined ? undefined : plainText(props.basis)}
          today={stats(props.today)}
          yesterday={stats(props.yesterday)}
        />
      )
    }),
  ]
}
