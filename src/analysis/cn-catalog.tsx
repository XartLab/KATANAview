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
import { themeCardsOf, timelineItems, valueOf } from './cn-pieces'
import { formatValue, isStaleValue, plainText } from './format'
import type { AnalysisEnv } from './functions'
import { BADGE_TONES, tableData, type TableRow } from './table-rows'
import type { HoverInfo } from './adapters/HoverLayer'
import { TableLoading } from './views/TableLoading'
import { CloseCompareView } from './adapters/CloseCompareView'
import { DailyDigestView } from './adapters/DailyDigestView'
import { PulseView } from './adapters/PulseView'
import { RpsBoardView } from './adapters/RpsBoardView'
import { rpsParams } from './rps-model'
import { SentimentView } from './adapters/SentimentView'
import { ThemeCardsView } from './adapters/ThemeCardsView'
import { TimelineView } from './adapters/TimelineView'
import { createBoardRotationComponents } from './board-rotation-catalog'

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
      basis: DynamicStringSchema.optional().describe('评分口径一句话'),
      today: VALUE.optional().describe('今日四项 { limitUp, limitDown, sealRate（小数）, broken }'),
      yesterday: VALUE.optional().describe('昨日四项，同 today'),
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
 * 每日数据汇总（#2681）：cn.dailyDigest 的表画成一天一行，题材标签点开看那天这个题材的涨停个股。members 是选中那天的 cn.limitUpReasons
 * （定义里 date 绑 /params/pickDate），pickDate / pickTheme 各绑一个数据模型路径（同 RpsBoard：绑整个 /params 收不到子路径的更新）。
 * through 是复盘往日选的交易日（/tradeDate），只画那天及以前的行。只给内置工具用，不写进 Agent 的说明。
 */
const DailyDigestApi = {
  name: 'DailyDigest',
  schema: z
    .object({
      rows: VALUE.describe('cn.dailyDigest 的表'),
      members: VALUE.optional().describe('选中那天的 cn.limitUpReasons'),
      pickDate: DynamicStringSchema.optional(),
      pickTheme: DynamicStringSchema.optional(),
      through: DynamicStringSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi

/** 收盘今昨对比（#2681）：cn.dailyDigest 的最后两行并排。只给内置工具用。 */
const CloseCompareApi = {
  name: 'CloseCompare',
  schema: z
    .object({
      rows: VALUE.describe('cn.dailyDigest 的表（days 至少 2）'),
      through: DynamicStringSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi

/** 取数结果的 asOf 是北京时间的哪一天；没有是 null。 */
const asOfDate = (value: unknown): string | null => {
  const asOf = isRecord(value) ? value.asOf : undefined
  return typeof asOf === 'number' && Number.isFinite(asOf)
    ? new Date(asOf + 8 * 3_600_000).toISOString().slice(0, 10)
    : null
}

/** 字符串参数：空串与没给都是 null。 */
const textParam = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)

/** 绑到数据模型路径的属性，渲染器给一个 set<名字>（A2UI 的 generic-binder）；没有就是 undefined。 */
const setter = (props: object, name: string): ((value: string) => void) | undefined => {
  const set: unknown = (props as Record<string, unknown>)[name]
  return typeof set === 'function' ? (value: string) => (set as (value: string) => void)(value) : undefined
}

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
    createComponentImplementation(DailyDigestApi, ({ props }) => {
      const data = useMemo(() => tableData(props.rows), [props.rows])
      const members = useMemo(() => (props.members === undefined ? null : tableData(props.members)), [props.members])
      const pickDate = textParam(props.pickDate)
      const pickTheme = textParam(props.pickTheme)
      const setDate = setter(props, 'setPickDate')
      const setTheme = setter(props, 'setPickTheme')
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry}>
          <DailyDigestView
            data={data}
            through={textParam(props.through)}
            members={members}
            membersDate={asOfDate(props.members)}
            pick={pickDate && pickTheme ? { date: pickDate, theme: pickTheme } : null}
            onPick={(next) => {
              // 收起只清题材、不清日子：日子清成空串，取涨停原因的参数就不合法了。
              if (next) setDate?.(next.date)
              setTheme?.(next ? next.theme : '')
            }}
            onLink={(symbol) => env.link('symbol', symbol)}
          />
        </TableLoading>
      )
    }),
    createComponentImplementation(CloseCompareApi, ({ props }) => {
      const data = useMemo(() => tableData(props.rows), [props.rows])
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry}>
          <CloseCompareView data={data} through={textParam(props.through)} />
        </TableLoading>
      )
    }),
    // 板块盘中轮动（BoardRotation）：登记与实现在 board-rotation-catalog.tsx。
    ...createBoardRotationComponents(env),
  ]
}
