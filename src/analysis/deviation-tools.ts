// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 偏离异动（#2659，TSP 对齐表 A04；复盘吧寻龙看盘的「严重异动」「热门偏离值」页签）。数来自本机服务的 cn.deviation（市场包 wire/cn/deviation.ts），
// 算法在市场包 cn-deviation.ts，阈值与基准跟品种的交易规则走（rules-cn.ts）。表达照 TSP 的异动监控「偏移异动」页
// （frontend/src/custom/abnormal/Page.tsx:599-1100，2026-12-05 读）：档位药丸带只数、板块 / 方向 / 窗口筛选、三窗口偏离、接近度条；
// 我们多给「明日需涨跌多少触发」并和明天的涨跌停比、判不了的票写原因、按联动的交易日看往日。
// query 取的表里，单位是 % 的列已经换成小数（functions.ts）；接近度没有单位，1 是到阈值。

const DATE = { date: { '@path': '/tradeDate' } }
const literal = (text: string) => JSON.stringify(text)
const transform = (input: unknown, steps: unknown[], params?: unknown) => ({
  '@call': 'transform',
  args: { input, steps, ...(params ? { params } : {}) },
})

const LEVELS = ['triggered', 'edge', 'watch', 'na'] as const

export const cnDeviation = (): AnalysisDefinition => {
  const reasons: Record<string, string> = {
    newListing: t`新股，天数不够`,
    stLegacy: t`旧 ST 规则待核对`,
    noBenchmark: t`基准缺数`,
    archiveGap: t`存档缺日`,
    short: t`存档天数不够`,
  }
  const reasonOf = (key: string) =>
    Object.entries(reasons)
      .map(([code, text]) => `${key} === '${code}' ? ${literal(text)} : `)
      .join('') + "''"
  // 选的窗口：max 是三个窗口里最接近阈值的那个。
  const pick = (prefix: string, max: string) =>
    `(window === '3' ? datum.${prefix}3 : window === '10' ? datum.${prefix}10 : window === '30' ? datum.${prefix}30 : ${max})`
  const base = transform(
    { '@call': 'query', args: { dataset: 'cn.deviation', params: DATE } },
    [
      // 偏离不到 0.05 个点的写 0，免得表里出现「−0.0%」。
      ...[3, 10, 30].map((days) => ({
        calculate: `isValid(datum.dev${days}) && abs(datum.dev${days}) < 0.0005 ? 0 : datum.dev${days}`,
        as: `dev${days}`,
      })),
      { calculate: pick('close', 'datum.closeness'), as: 'shown' },
      {
        calculate: pick('dev', '(datum.window === 3 ? datum.dev3 : datum.window === 10 ? datum.dev10 : datum.dev30)'),
        as: 'shownDev',
      },
      { calculate: "window === 'max' ? datum.window : toNumber(window)", as: 'shownDays' },
      {
        calculate:
          "datum.status === 'na' ? 'na' : !isValid(datum.shown) ? 'calm' : abs(datum.shown) >= 1 ? 'triggered' : abs(datum.shown) >= 0.7 ? 'edge' : abs(datum.shown) >= 0.5 ? 'watch' : 'calm'",
        as: 'level',
      },
      { filter: "datum.level !== 'calm'" },
      { filter: "board === 'all' || datum.board === board" },
      { filter: "side === 'all' || (side === 'up' ? datum.shown > 0 : datum.shown < 0)" },
    ],
    {
      board: { '@path': '/params/board' },
      side: { '@path': '/params/side' },
      window: { '@path': '/params/window' },
    },
  )
  // 表里要的文字列另起一段（一段 transform 最多 20 步）。
  const rows = transform(base, [
    // 阈值 = 偏离 ÷ 接近度（同一个窗口、同一个方向），不在界面写死。
    {
      calculate: `isValid(datum.shown) && datum.shown !== 0 && isValid(datum.shownDev) ? datum.shownDays + ${literal(t`日内`)} + ' ' + (datum.shown > 0 ? '↑' : '↓') + round(abs(datum.shownDev / datum.shown) * 100) + '%' : null`,
      as: 'thresholdText',
    },
    { calculate: 'isValid(datum.shown) && datum.shown < 0 ? -1 : 1', as: 'dir' },
    { calculate: 'datum.dir > 0 ? datum.nextUp : datum.nextDown', as: 'need' },
    { calculate: 'datum.dir > 0 ? datum.nextUpReach : datum.nextDownReach', as: 'reach' },
    { calculate: 'datum.dir > 0 ? datum.nextUpDays : datum.nextDownDays', as: 'needDays' },
    { calculate: reasonOf('datum.reason'), as: 'reasonText' },
    // 明日触发的条件：向上是「收盘涨跌 ≥ 某数」，向下是「≤ 某数」；超过涨跌停的写不会触发，跌停（涨停）也触发的直说。
    {
      calculate: `(datum.dir > 0 ? '≥ ' : '≤ ') + replace(format(datum.need, '+.1%'), '-', '−')`,
      as: 'needText',
    },
    {
      calculate: `isValid(datum.needDays) ? ' · ' + datum.needDays + ${literal(t`日内`)} : ''`,
      as: 'needWindow',
    },
    {
      calculate: `datum.status === 'na' || !isValid(datum.need) ? null : (datum.reach === 'certain' ? (datum.dir > 0 ? ${literal(t`跌停也触发`)} : ${literal(t`涨停也触发`)}) : datum.needText) + datum.needWindow + (datum.reach === 'impossible' ? ' · ' + (datum.dir > 0 ? ${literal(t`超涨停`)} : ${literal(t`超跌停`)}) : '')`,
      as: 'tomorrow',
    },
    // 说明：判不了的、或有窗口算不出来的写原因；停牌的写数据截至哪天。没有原因时是空串（不写「—」）：空的一列只占表头宽；
    // 不并进名称格的次级字，因为窄格里名称列本来就最宽、最先被省略号截，原因跟着被截就看不见了（#2659 设计评审）。
    {
      calculate: `datum.reason === 'suspended' ? ${literal(t`停牌，截至`)} + ' ' + slice(datum.date, 5) : datum.reasonText`,
      as: 'note',
    },
    // 排序：判不了的在最后，其余按接近度的大小。
    { calculate: "datum.level === 'na' ? -1 : abs(datum.shown)", as: 'score' },
  ])
  const counts = transform(base, [
    ...LEVELS.map((level) => ({ calculate: `datum.level === '${level}' ? 1 : 0`, as: level })),
    { aggregate: LEVELS.map((level) => ({ op: 'sum', field: level, as: level })) },
  ])
  return {
    title: t`偏离异动`,
    dataModel: { params: { board: 'all', side: 'all', window: 'max' }, level: [] },
    components: [
      { id: 'root', component: 'Column', children: ['controls', 'levels', 'table', 'note'] },
      { id: 'controls', component: 'Row', children: ['board', 'side', 'window'] },
      {
        id: 'board',
        component: 'Select',
        label: t`板块`,
        value: { '@path': '/params/board' },
        options: [
          { value: 'all', label: t`全部板块` },
          { value: 'main', label: t`主板` },
          { value: 'chinext', label: t`创业板` },
          { value: 'star', label: t`科创板` },
          { value: 'bse', label: t`北交所` },
        ],
      },
      {
        id: 'side',
        component: 'Select',
        label: t`方向`,
        value: { '@path': '/params/side' },
        options: [
          { value: 'all', label: t`上下都看` },
          { value: 'up', label: t`向上` },
          { value: 'down', label: t`向下` },
        ],
      },
      {
        id: 'window',
        component: 'Select',
        label: t`窗口`,
        value: { '@path': '/params/window' },
        options: [
          { value: 'max', label: t`最接近的` },
          { value: '3', label: t`3 日` },
          { value: '10', label: t`10 日` },
          { value: '30', label: t`30 日` },
        ],
      },
      {
        id: 'levels',
        component: 'FilterPills',
        label: t`档位`,
        value: { '@path': '/level' },
        counts,
        options: [
          { value: 'triggered', label: t`已触发` },
          { value: 'edge', label: t`边缘` },
          { value: 'watch', label: t`观察` },
          { value: 'na', label: t`判不了` },
        ],
      },
      {
        id: 'table',
        component: 'Table',
        rows,
        filterField: 'level',
        filterValues: { '@path': '/level' },
        link: 'symbol',
        // 不截行：档位药丸上写着各档只数，截了就对不上（表格是虚拟滚动的，上千行也只画看得见的那些）。
        sortBy: 'score',
        descending: true,
        empty: t`没有接近异动阈值的票`,
        columns: [
          { key: 'name', label: t`名称`, item: 'symbol' },
          // 板块名每行都写，后面淡字是涨跌幅档位（按交易规则算好的），ST 另标。
          { key: 'symbol', label: t`板块`, item: 'boardName', nameKey: 'name', unitKey: 'limitPercent' },
          {
            key: 'level',
            label: t`档位`,
            item: 'badge',
            map: { triggered: t`已触发`, edge: t`边缘`, watch: t`观察`, na: t`判不了` },
            tones: { triggered: 'warn' },
          },
          // 接近度：不带正负号的进度（↑104%），方向用箭头与涨跌色，跟阈值列的箭头一致；条在阈值处有刻度，超过的那截加深。
          { key: 'shown', label: t`接近度`, format: 'percent', item: 'threshold', pin: true },
          { key: 'thresholdText', label: t`阈值`, format: 'text' },
          // 明日触发：收盘涨跌到这个条件就触发（按明天基准不动估，取最容易的窗口）。
          { key: 'tomorrow', label: t`明日涨跌触发`, format: 'text', pin: true },
          { key: 'dev3', label: t`3 日偏离`, format: 'percent', digits: 1 },
          { key: 'dev10', label: t`10 日偏离`, format: 'percent', digits: 1 },
          { key: 'dev30', label: t`30 日偏离`, format: 'percent', digits: 1 },
          // 说明里是「判不了」的原因，窄格收列时也留着。
          { key: 'note', label: t`说明`, format: 'text', pin: true },
        ],
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`偏离值 = 最近 N 个有行情的交易日（个股涨跌幅 − 对应基准指数涨跌幅）之和；接近度 = |偏离| ÷ 该方向阈值，≥100% 已触发、≥70% 边缘、≥50% 观察（口径照 tick-stock-panel）。阈值：主板 3 日 ±20%、创业板与科创板 ±30%、北交所 ±40%；10 日 +100% / −50%、30 日 +200% / −70%。基准：沪主板上证A指、科创板科创50、深主板深证A指、创业板创业板综、北交所北证50。阈值与基准转引自 tick-stock-panel，交易所原文待核对；这是估算，不是交易所公告。「明日涨跌触发」是明天收盘涨跌到多少会触发，按明天基准不动估，取最容易触发的窗口，并和明天的涨跌停比。停牌日不计；新股不设涨跌幅的日子不计。由本机全市场日线存档算，盘中不含今天。`,
      },
    ],
  }
}
