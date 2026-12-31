// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 这是发给 Agent 的格式说明、不是界面文案：跟目录里的中文说明（同样只给 Agent 看）一起，不随界面语言变 */
import { kitView } from './kit-views'
import { INTENT_VIEWS } from './shapes'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
import { TOOL_FENCE } from './reply-tools'
import { sourceList } from '../i18n/problem'

// 给 Agent 看的分析工具说明（#182、决策记录 0011「同一份目录也生成给 Agent 看的说明」）：从 katana 目录的 JSON Schema
// （A2UI 由同一份 zod 定义生成）读出组件、属性与函数，写成几行短说明，跟渲染用的永远对得上。
// 完整的 JSON Schema 有 2 万多字、大半是协议的英文样板，塞给 Agent 太长；这里只留名字、取值、必填和我们写的中文说明。

type Schema = {
  type?: string
  enum?: readonly unknown[]
  $ref?: string
  oneOf?: readonly Schema[]
  anyOf?: readonly Schema[]
  items?: Schema
  description?: string
  properties?: Record<string, Schema>
  required?: readonly string[]
}

const DYNAMIC: Record<string, string> = {
  DynamicString: '文字',
  DynamicNumber: '数',
  DynamicValue: '值',
  DynamicStringList: '文字清单',
}

/** 只留我们写的中文说明：协议自带的英文样板对 Agent 没用。 */
const ours = (text: string | undefined) => (text && /[\u4e00-\u9fff]/.test(text) ? text : '')

const PRIMITIVE: Record<string, string> = { string: '文字', number: '数', integer: '整数', boolean: 'true|false' }

function hint(schema: Schema): string {
  if (schema.enum) return schema.enum.join('|')
  const ref = schema.$ref?.split('/').pop()
  if (ref && DYNAMIC[ref]) return DYNAMIC[ref]
  // 带了说明的动态类型展开成一个字面量类型 + 数据路径 + 函数调用的联合（A2UI 0.15 起写 anyOf，以前是 oneOf）；子组件清单是 id 的数组或模板。
  const union = schema.anyOf ?? schema.oneOf
  if (union) {
    if (union.some((item) => item.items?.$ref?.endsWith('/ComponentId'))) return '子组件 id 清单'
    const literals = union.flatMap((item) => (item.type && PRIMITIVE[item.type] ? [PRIMITIVE[item.type]] : []))
    return literals.length === 1 ? literals[0] : '值'
  }
  if (schema.type === 'integer') return '整数'
  if (schema.type === 'number') return '数'
  if (schema.type === 'boolean') return 'true|false'
  if (schema.type === 'string') return '文字'
  if (schema.type === 'array') return '清单'
  return '值'
}

function props(schema: Schema, skip: readonly string[] = [], seen = new Set<string>()): string {
  const required = new Set(schema.required ?? [])
  return sourceList(
    Object.entries(schema.properties ?? {})
      .filter(([name]) => !skip.includes(name))
      .map(([name, prop]) => {
        const said = ours(prop.description)
        const label = name + (required.has(name) ? '' : '?')
        // 常用属性省去重复的类型说明。函数与自定义结构仍列明输入约束。
        if (
          skip.length &&
          !['value', 'children', 'format', 'display', 'cite', 'light', 'parts', 'regimes', 'spec', 'data'].includes(
            name,
          )
        )
          return prop.enum ? label + '(' + prop.enum.join('|') + ')' : label
        const detail = `${hint(prop)}${said ? `；${said}` : ''}`
        const key = name + ':' + detail
        if (seen.has(key)) return label
        seen.add(key)
        return `${label}（${detail}）`
      }),
  )
}

/** 带结论句的图：自选里涨跌对波动的散点，涨绿跌红，悬停看这一行，上面一句话写涨得最多的涨幅。 */
const symbols = { '@path': '/watchlist' }
const stats = { '@call': 'stats', args: { symbols, interval: { '@path': '/interval' }, count: { '@path': '/count' } } }
const rows = {
  '@call': 'transform',
  args: { input: stats, steps: [{ calculate: "datum.change >= 0 ? 'up' : 'down'", as: 'side' }] },
}
const best = {
  '@call': 'transform',
  args: { input: stats, steps: [{ aggregate: [{ op: 'max', field: 'change', as: 'best' }] }] },
}
// 示例定义写死在这里，不取内置工具：内置工具的字随界面语言变，Agent 的说明不该跟着界面语言变（同一份说明只用中文源文）。
const TOOL_EXAMPLE = {
  title: '最新价',
  components: [
    { id: 'root', component: 'Column', children: ['last'] },
    {
      id: 'last',
      component: 'Readout',
      label: '最新价',
      size: 'lg',
      format: 'price',
      value: { '@call': 'quote', args: { symbol: { '@path': '/symbol' }, field: 'last' } },
    },
  ],
}
const PLOT_EXAMPLE = {
  title: '涨跌',
  components: [
    { id: 'root', component: 'Column', children: ['h', 'p'] },
    {
      id: 'h',
      component: 'Headline',
      parts: [
        '涨得最多的 ',
        { value: { '@call': 'field', args: { table: best, column: 'best' } }, format: 'percent', tone: 'auto' },
      ],
    },
    {
      id: 'p',
      component: 'Plot',
      spec: {
        data: { name: 'rows' },
        mark: 'point',
        encoding: {
          x: { field: 'change', type: 'quantitative' },
          y: { field: 'volatility', type: 'quantitative' },
          color: { field: 'side', type: 'nominal', scale: { domain: ['up', 'down'], range: 'tone' }, legend: null },
        },
      },
      data: { rows },
    },
  ],
}

let cached: string | null = null

/**
 * 只给内置工具用、不写进说明的组件（#2674）：RpsBoard 是「RPS 强度」整格的件，只认 cn.rps 一张表，Agent 要看 RPS 用 Table 配 query 就够；
 * FearGreedBoard（#2679）同理：「恐贪指数」整格，只认 cn.sentimentHistory。
 * FormulaScreen（#2733）同理：「选股公式」整格的件，Agent 看命中用 Table 配 cn.formulaHits。
 * 写进说明每个新对话都要多带它的属性（说明的预算见 agent-guide.test.ts）。定义里照样能用（checkDefinition 认它）。
 * CnEvents 是「A 股事件日历」整格的件（#2699），只认 cn.events 一张表，同理不写进说明。
 * BoardRotation 是「板块盘中轮动」整格的件，要绑七张指定的表（#3124 加「轮到谁」后），Agent 要看这些数用 Table、Plot 配 query 就够。
 */
const BUILT_IN_ONLY: ReadonlySet<string> = new Set([
  'RpsBoard',
  'FearGreedBoard',
  'BoardRotation',
  'MoneyShift',
  'LadderReplay',
  'BoardQuadrant',
  'BoardMembers',
  'NextSeal',
  'AuctionHold',
  'NearLimit',
  'MarketHead',
  'DeskFocus',
  'PrevSealed',
  'RecapHead',
  'ThemeLanes',
  'SealOutcome',
  'BoardStrength',
  'FormulaScreen',
  'LimitDesk',
  'TurnoverForecast',
  'EmotionCurves',
  'CnEvents',
  'DailyDigest',
  'CloseCompare',
  'KeyNews',
  'BullHistory',
  'ReminderList',
  'ThemePool',
  'AuctionDesk',
  'AuctionScore',
  'IntradaySignals',
  'SpeedBoard',
  'QuotesGrid',
  'MinuteSignals',
])

/** 用户明确选中某个件时才取它的完整结构，避免把整个库附在每次会话里。 */
export function kitRequest(name: string): string {
  const view = kitView(name)
  if (!view || name === 'KatanaPasswordInput') throw new Error(name)
  const catalog = createKatanaCatalog({ source: () => null, link: () => {}, dataset: () => null }).catalogSchema as {
    components: Record<string, Schema>
  }
  const schema = catalog.components[name]
  const data = [...view.data, ...view.optional]
  const custom = Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([key]) => !data.includes(key)))
  return [
    `请用 ${name} 做一份 KATANA 分析工具。只用已连接的只读平台数据，不收集凭证，不写死数值。缺少数据源就说明缺什么。`,
    `必填数据：${view.data.join('、') || '无'}。可选数据：${view.optional.join('、') || '无'}。数据项用 {"@call":"query","args":{"dataset":"已登记的数据集 id"}} 或合适的平台函数。`,
    `其余属性：${JSON.stringify(custom, (key, value) => (key === 'description' ? undefined : value))}`,
  ].join('\n')
}

/** 说明全文。目录只建一次（函数在被调用前不碰数据源，传个空的宿主就行）。 */
export function analysisGuide(): string {
  if (cached) return cached
  const schema = createKatanaCatalog({ source: () => null, link: () => {}, dataset: () => null }).catalogSchema as {
    components: Record<string, Schema>
    functions: Record<string, Schema>
  }
  const seen = new Set<string>()
  const components = Object.entries(schema.components)
    .filter(([name]) => !BUILT_IN_ONLY.has(name))
    .map(([name, item]) => {
      const kit = kitView(name)
      if (!kit) return `- ${name}：${props(item, ['id', 'component'], seen)}`
      if (name === 'KatanaPasswordInput') return `- ${name}：禁用`
      const keys = (item.required ?? []).filter((key) => key !== 'id' && key !== 'component')
      return `- ${name}：${keys.map((key) => (kit.data.includes(key) ? '@' + key : key)).join(',')}`
    })
  const functions = Object.entries(schema.functions).map(
    // 函数的 schema 是整条调用的样子（A2UI 0.14 起）：{ "@call", args }，参数在 args 里。
    ([name, item]) => `- ${name}(${props(item.properties?.args ?? item)})：${ours(item.description)}`,
  )
  const intents = Object.entries(INTENT_VIEWS)
    .map(([intent, views]) => `${intent} → ${views.length > 0 ? views.join('、') : '目录里没有'}`)
    .join('；')
  const example = JSON.stringify(TOOL_EXAMPLE)
  const plotExample = JSON.stringify(PLOT_EXAMPLE)
  cached = [
    `[KATANA 分析工具（目录 ${CATALOG_ID}）]`,
    '用户要你做一个面板、小工具、看板或指标读数时，在回复里交出一个分析工具：一个语言标成 ' +
      `${TOOL_FENCE} 的代码块，内容是一份 JSON 定义 { "title", "components", "dataModel"? }。` +
      '用户在对话里预览、点「放到工作区」后它变成一个面板，存进工作区。',
    '规则：',
    '- 组件平铺、按 id 引用，id 为 root 的是根；只能用下面的组件与函数。',
    '- 属性写字面量、数据路径 { "@path": "/symbol" } 或函数调用 { "@call": "…", "args": { … } }，函数调用可以套函数调用。',
    '- 显示的数只来自函数，不许写死数字；不写网址；没有下单、改账户的动作。',
    '- 工具定义可以加 intent（可选）说这个工具想表达什么，再按它挑组件：' + intents + '。',
    '- 面板会写这几项数据：/symbol 联动组的品种，/watchlist 选中的自选列表的品种，/interval 周期（如 H1），/count 根数，' +
      '/sector 联动组的板块、/tradeDate 交易日（空串是没选；query 的 date 绑它）。',
    '- 比例一律是小数（0.025 是 2.5%）。一次只交一个代码块，代码块外用一两句话说明它看什么。',
    // Plot 与 transform 的写法在它们自己的说明里（组件、函数两节），规则里只留说明里没有的几句（#2167 板块盘中轮动加件时压的字数）。
    '- 画图用 Plot（closes 的一列数会转成 { i, value } 行）；不许写死数据、image、href、config。',
    '- 先写一句结论 Headline（放最上面），图要有参照物、直接标注。涨跌色：算一列 up/down 文字，color 的 scale 写 { domain: ["up","down"], range: "tone" }；悬停看一行用 tooltip。',
    '- 表、榜、树图、序列和洞察自动联动。异名用 link、linkAs。AiInsightCard 给 label 和 rows 即可。时序 query 自动补品种、板块、交易日，link 空串关闭。',
    '- 新列、筛选、分组、分箱用 transform。',
    '- 要让用户调参数，用 NumberInput、Select：value 绑 { "@path": "/params/名字" }，默认值写在 dataModel.params 里；函数参数写这个路径，transform 与 Plot 的 params 写 { "@path": "/params" }。',
    '- 要来源角标：Readout、Headline 写 "cite": true（值用 field 从 query 取的表里取数），点开看数据集、数据时点，可打开原表。',
    '- 正文引数据或外部消息，句末写脚注 [^dataset:数据集id]（须是已连接服务提供的，如 cn.limitUp）或 [^external:来源标题]（只写标题，不写网址）；写错的不画。',
    '组件（同名同义属性只解释一次；KatanaUI 只列必填项，@ 前缀表示这个属性只收平台函数，写属性名时去掉 @）：',
    ...components,
    '函数：',
    ...functions,
    '例子：',
    '```' + TOOL_FENCE,
    example,
    '```',
    '画图的例子：',
    '```' + TOOL_FENCE,
    plotExample,
    '```',
  ].join('\n')
  return cached
}
