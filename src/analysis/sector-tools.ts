// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 板块分析的内置工具（#2645，tick-stock-panel 第 11.2 节「概念与行业分析」）：板块轮动、领涨领跌、板块龙头。
// 功能与口径照 tick-stock-panel（MIT，2026-12-04 读）：轮动矩阵照 components/RpsRotationDialog.tsx 与 backend/app/services/rps_rotation.py；
// 领涨主线 / 领跌方向、最强主线 / 最大风险 / 资金活跃与板块强度分照 custom/concept-analysis/Page.tsx 的 HeroPanel、MarketPulse、calcConceptStat；
// 主龙头 / 辅龙与 6 项拆解照同页的 LeaderStage、ScoreExplain。只搬功能与算法，画法用我们自己的件。
// 板块只用新浪一家（cn.fundFlow、cn.boardRotation、cn.boardLeaders），不跟东方财富的「热门板块」混（两家板块名对不上，#2167 实现决定 4）。
// query 取的表里，单位是 % 的列已经换成小数（functions.ts），所以这里的百分比按小数写；龙头分与各项没有单位，是 0 到 100。

const DATE = { date: { '@path': '/tradeDate' } }
const TYPE = { type: { '@path': '/params/type' } }
const query = (dataset: string, params?: Record<string, unknown>) => ({
  '@call': 'query',
  args: { dataset, ...(params ? { params } : {}) },
})
const transform = (input: unknown, steps: unknown[], params?: unknown) => ({
  '@call': 'transform',
  args: { input, steps, ...(params ? { params } : {}) },
})
const field = (table: unknown, column: string) => ({ '@call': 'field', args: { table, column } })
const note = (id: string, text: string) => ({ id, component: 'Text', variant: 'note', text })
/** 一项读数：上面一行小字名字，下面一句（名字加数）。同 ashare-tools.ts 的 metric。 */
const metric = (id: string, label: string, parts: unknown[]) => [
  { id, component: 'Column', gap: 'tight', children: [`${id}Label`, `${id}Value`] },
  { id: `${id}Label`, component: 'Text', variant: 'note', text: label },
  { id: `${id}Value`, component: 'Headline', parts },
]
/** 取表里排第一的那一行（按 sort）。 */
const top = (input: unknown, sort: unknown[], steps: unknown[] = []) =>
  transform(input, [...steps, { window: [{ op: 'row_number', as: 'n' }], sort }, { filter: 'datum.n === 1' }])

const typeSelect = () => ({
  id: 'type',
  component: 'Select',
  label: t`板块类型`,
  value: { '@path': '/params/type' },
  options: [
    { value: 'industry', label: t`行业` },
    { value: 'concept', label: t`概念` },
  ],
})

/**
 * 轮动矩阵显示几行：TSP 一屏是全部板块（约 387 个概念）虚拟滚动；我们放进看板格子里，按最后一天的排名取前 N 或后 N，
 * N 的两档（15、30）是按一格 520px 高、每行不小于 17px 定的（520 ÷ 30 ≈ 17），没有实测，待定（测量票 #1969）。
 */
const ROTATION_HEIGHT = 520

const literal = (text: string) => JSON.stringify(text)
/** 「最后一天没有数据」那句里的两个日子：先占位，表达式里换成 MM-DD（文案整句进翻译，不拆碎）。 */
const LAST = '%LAST%'
const RANKED = '%RANKED%'
const lastMissing = () => t`最后一天没有数据（${LAST}），行按 ${RANKED} 的排名排`

/**
 * 轮动矩阵的格子：行按「排名日」的排名排。排名日是区间里最后一个有数据的交易日；最后一天没有数据（没存档、上游取不到，服务给的是 count 0、
 * 板块列空着的一行）时，缺数行不参与排名，退到前面最近一个有数据的日子，basis 一列写明「最后一天没有数据，按哪天排」（#2646 评审：
 * 原来按每个板块各自最后出现的那天取名次，最后一天缺数时 lastCount 是 0，领跌那头的 order 全变成非正数，行数限制失效，旧排名冒充最后一天的）。
 * 排名日那天没出现的板块排在最后。
 */
const rotationCells = () =>
  transform(
    query('cn.boardRotation', { ...TYPE, days: { '@path': '/params/days' }, ...DATE }),
    [
      { calculate: 'datum.changePercent === null ? null : datum.changePercent * 100', as: 'pct' },
      { calculate: 'substring(datum.date, 5)', as: 'day' },
      { calculate: 'datum.name === null ? 0 : 1', as: 'hasData' },
      // 区间最后一天与它有没有数据。
      {
        window: [
          { op: 'last_value', field: 'date', as: 'lastDate' },
          { op: 'last_value', field: 'hasData', as: 'lastHas' },
        ],
        sort: [{ field: 'date', order: 'ascending' }],
        frame: [null, null],
      },
      // 排名日：有数据的行里最晚的那天（先按有没有数据、再按日期排，取最后一行）。
      {
        window: [{ op: 'last_value', field: 'date', as: 'rankDate' }],
        sort: [
          { field: 'hasData', order: 'ascending' },
          { field: 'date', order: 'ascending' },
        ],
        frame: [null, null],
      },
      { calculate: 'datum.hasData === 1 && datum.date === datum.rankDate ? datum.rank : null', as: 'rankOnDay' },
      { calculate: 'datum.hasData === 1 && datum.date === datum.rankDate ? datum.count : null', as: 'countOnDay' },
      // 每个板块在排名日的名次（那天没出现是空，排在最后）与排名日一共排了几个板块（领跌那头从倒数第一往上数）。
      { window: [{ op: 'max', field: 'rankOnDay', as: 'latest' }], groupby: ['name'], frame: [null, null] },
      { window: [{ op: 'max', field: 'countOnDay', as: 'rankCount' }], frame: [null, null] },
      {
        calculate:
          "!isValid(datum.latest) ? 9999 : side === 'bottom' ? datum.rankCount - datum.latest + 1 : datum.latest",
        as: 'order',
      },
      {
        calculate: `datum.lastHas === 1 ? ${literal(t`行按最后一天的排名排`)} : replace(replace(${literal(lastMissing())}, '${LAST}', substring(datum.lastDate, 5)), '${RANKED}', substring(datum.rankDate, 5))`,
        as: 'basis',
      },
      { filter: 'datum.name === null || datum.order <= toNumber(rows)' },
    ],
    { side: { '@path': '/params/side' }, rows: { '@path': '/params/rows' } },
  )

/**
 * 一、板块轮动（L12、L14）：最近 N 个交易日 × 板块的涨跌幅热力格。TSP 是「每天一列、各列自己排序、点一个板块追踪」；
 * 我们把板块固定成行（按最后一天的排名排），一行就是这个板块这几天的排名轨迹，不用点就看得出谁在上来、谁在掉；格子里写当天排名，颜色是当天涨跌幅。
 * 没有存档的那天整列空着，下面写「无存档」。
 */
export const cnBoardRotation = (): AnalysisDefinition => ({
  title: t`板块轮动`,
  dataModel: { params: { type: 'industry', days: '12', side: 'top', rows: '15' } },
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['controls', 'plot', 'basis', 'note'] },
    { id: 'controls', component: 'Row', children: ['type', 'days', 'side', 'rows'] },
    typeSelect(),
    {
      id: 'days',
      component: 'Select',
      label: t`交易日`,
      value: { '@path': '/params/days' },
      options: ['7', '12', '20', '30'].map((value) => ({ value, label: t`最近 ${value} 日` })),
    },
    {
      id: 'side',
      component: 'Select',
      label: t`取哪头`,
      value: { '@path': '/params/side' },
      options: [
        { value: 'top', label: t`最后一天领涨的` },
        { value: 'bottom', label: t`最后一天领跌的` },
      ],
    },
    {
      id: 'rows',
      component: 'Select',
      label: t`行数`,
      value: { '@path': '/params/rows' },
      options: [
        { value: '15', label: '15' },
        { value: '30', label: '30' },
      ],
    },
    {
      id: 'plot',
      component: 'Plot',
      label: t`板块轮动：行是板块（按最后一天的排名），列是交易日，格子里是当天排名，颜色是当天涨跌幅`,
      spec: {
        data: { name: 'cells' },
        height: ROTATION_HEIGHT,
        padding: { top: 4, left: 4, right: 4, bottom: 4 },
        encoding: {
          x: {
            field: 'day',
            type: 'ordinal',
            sort: { field: 'date' },
            scale: { paddingInner: 0.08 },
            // 30 天放不下全部日期：挤的时候隔几个写一个（greedy 去掉压住前一个的标签）。
            axis: {
              title: null,
              labelAngle: 0,
              orient: 'top',
              domain: false,
              ticks: false,
              grid: false,
              labelOverlap: 'greedy',
            },
          },
        },
        layer: [
          {
            transform: [{ filter: 'datum.name !== null' }],
            mark: { type: 'rect', cornerRadius: 2 },
            encoding: {
              y: {
                field: 'name',
                type: 'nominal',
                sort: { field: 'order', op: 'min', order: 'ascending' },
                axis: { title: null, domain: false, ticks: false, grid: false, labelLimit: 96, labelPadding: 6 },
                scale: { paddingInner: 0.08 },
              },
              // 涨跌幅 ±5% 以外截到端点（TSP 的底色分档到 ±5% 为止，RpsRotationDialog.tsx 的 pctBgClass）。
              color: {
                field: 'pct',
                type: 'quantitative',
                scale: { range: 'diverging', domain: [-5, 5], domainMid: 0, clamp: true },
                legend: null,
              },
              opacity: { value: 0.85 },
              tooltip: [
                { field: 'name', title: t`板块` },
                { field: 'date', title: t`交易日` },
                { field: 'rank', title: t`当天排名` },
                { field: 'pct', title: t`涨跌幅（%）`, format: '+.2f' },
              ],
            },
          },
          {
            transform: [{ filter: 'datum.name !== null' }],
            mark: { type: 'text', fontSize: 10, fontWeight: 600 },
            encoding: {
              y: { field: 'name', type: 'nominal', sort: { field: 'order', op: 'min', order: 'ascending' } },
              text: { field: 'rank', type: 'quantitative' },
            },
          },
          {
            transform: [{ filter: 'datum.name === null' }],
            mark: { type: 'text', fontSize: 10, angle: 270, opacity: 0.6 },
            encoding: { text: { value: t`无存档` } },
          },
        ],
      },
      data: { cells: rotationCells() },
    },
    { id: 'basis', component: 'Text', variant: 'note', text: field(rotationCells(), 'basis') },
    note(
      'note',
      t`照 tick-stock-panel 的「涨幅 RPS 轮动」：每天把所有板块按当天涨跌幅从高到低排名（格子里的数），颜色是当天涨跌幅（±5% 以外按 ±5% 画）。行按最后一天的排名排，一行看得出这个板块这几天的名次怎么走。涨跌幅是新浪板块页给的板块涨跌幅，不是 TSP 的成分简单平均。往日的数只有本机存过档的日子有（服务每个交易日 15:05 后存一份），没存的那天整列空着、写「无存档」，不补。`,
    ),
  ],
})

/** 领涨、领跌各列几个：TSP 是前 10（PulseList 的「Top 10」）；我们放在半屏高的格子里，8 个一屏放得下（按 23px 一行估，没实测，待定 #1969）。 */
const PULSE_ROWS = 8

/**
 * 二、领涨领跌（L13）：上面四个数（最强主线、最大风险、涨跌板块、资金最活跃），下面领涨与领跌两张条形榜，点一行把板块写进联动组。
 * TSP 的「最强主线」按它的强度分排；新浪板块清单没有成分，全部板块的强度分算不出来，这里按涨跌幅取（单个板块的强度分在「板块龙头」里）。
 * 「资金活跃」TSP 按成交额，新浪板块清单没有成交额，这里按净流入。
 */
export const cnBoardPulse = (): AnalysisDefinition => {
  const flows = query('cn.fundFlow', TYPE)
  const best = top(flows, [{ field: 'changePercent', order: 'descending' }])
  const worst = top(flows, [{ field: 'changePercent', order: 'ascending' }])
  const money = top(flows, [{ field: 'netInflow', order: 'descending' }])
  const breadth = transform(flows, [
    { calculate: 'datum.changePercent > 0 ? 1 : 0', as: 'up' },
    { calculate: 'datum.changePercent < 0 ? 1 : 0', as: 'down' },
    {
      aggregate: [
        { op: 'sum', field: 'up', as: 'up' },
        { op: 'sum', field: 'down', as: 'down' },
      ],
    },
  ])
  // 领涨只列涨的、领跌只列跌的（TSP 按强度取前 10，板块少时跌的也会进「领涨」；我们只列同方向的，不够就少列）。
  const bars = (id: string, descending: boolean) => ({
    id,
    component: 'BarList',
    rows: transform(flows, [{ filter: descending ? 'datum.changePercent > 0' : 'datum.changePercent < 0' }]),
    nameField: 'name',
    valueField: 'changePercent',
    sortBy: 'changePercent',
    descending,
    limit: PULSE_ROWS,
    link: 'name',
    linkAs: 'sector',
  })
  return {
    title: t`领涨领跌`,
    dataModel: { params: { type: 'concept' } },
    components: [
      { id: 'root', component: 'Column', children: ['type', 'heads', 'lists', 'note'] },
      typeSelect(),
      { id: 'heads', component: 'Row', children: ['best', 'worst', 'breadth', 'money'] },
      ...metric('best', t`最强主线`, [
        { value: field(best, 'name'), format: 'text' },
        ' ',
        { value: field(best, 'changePercent'), format: 'percent', tone: 'auto' },
      ]),
      ...metric('worst', t`最大风险`, [
        { value: field(worst, 'name'), format: 'text' },
        ' ',
        { value: field(worst, 'changePercent'), format: 'percent', tone: 'auto' },
      ]),
      ...metric('breadth', t`涨 / 跌板块`, [
        { value: field(breadth, 'up'), format: 'number', digits: 0, signed: false, tone: 'up' },
        ' / ',
        { value: field(breadth, 'down'), format: 'number', digits: 0, signed: false, tone: 'down' },
      ]),
      ...metric('money', t`资金最活跃`, [
        { value: field(money, 'name'), format: 'text' },
        ' ',
        { value: field(money, 'netInflow'), format: 'cnAmount', tone: 'auto' },
      ]),
      { id: 'lists', component: 'Grid', min: 260, children: ['upCol', 'downCol'] },
      { id: 'upCol', component: 'Column', gap: 'tight', children: ['upTitle', 'up'] },
      { id: 'upTitle', component: 'Text', variant: 'title', text: t`领涨主线` },
      bars('up', true),
      { id: 'downCol', component: 'Column', gap: 'tight', children: ['downTitle', 'down'] },
      { id: 'downTitle', component: 'Text', variant: 'title', text: t`领跌方向` },
      bars('down', false),
      note(
        'note',
        t`照 tick-stock-panel 概念分析页的领涨主线与领跌方向。板块是新浪的，按今天的涨跌幅排；资金最活跃按净流入（新浪板块清单没有成交额）。点一行，同组的「板块龙头」换到这个板块。`,
      ),
    ],
  }
}

/** 板块龙头表的列：6 项拆解各一列进度条（0–100），窄了先收拆解、留龙头分。 */
const PARTS: readonly { key: string; label: () => string }[] = [
  { key: 'momentumPart', label: () => t`动能` },
  { key: 'turnoverPart', label: () => t`换手` },
  { key: 'amountPart', label: () => t`成交` },
  { key: 'capPart', label: () => t`市值` },
  { key: 'volumePart', label: () => t`量比` },
  { key: 'streakPart', label: () => t`连板` },
]

/**
 * 板块强度（TSP calcConceptStat 的 heatScore 与 riskScore，0–100）：由这个板块的成分算。均涨分 =（均涨 + 2%）÷ 9%，上涨分 =（上涨占比 − 35%）÷ 55%，
 * 强势分 = 涨 ≥ 5% 的只数 ÷（成分数 × 18%），成交分 = ln(1+成交额) ÷ ln(1+800 亿)，龙头分 = 主龙头的分 ÷ 100，各截到 0–1；
 * 强度 = (0.38 均涨 + 0.2 上涨 + 0.16 强势 + 0.12 成交 + 0.14 龙头) × 100。风险 =（0.55 ×（1% − 均涨）÷ 8% + 0.45 × 跌 ≥ 5% 的只数 ÷（成分数 × 18%））× 100。
 * 上限与权重是 TSP 的原值（出处见文件头）。
 */
const HEAT =
  '(clamp((datum.avg + 0.02) / 0.09, 0, 1) * 0.38 + clamp((datum.up / datum.n - 0.35) / 0.55, 0, 1) * 0.2 + clamp(datum.strong / max(1, datum.n * 0.18), 0, 1) * 0.16 + clamp(log(1 + datum.amount) / log(1 + 80000000000), 0, 1) * 0.12 + clamp(datum.best / 100, 0, 1) * 0.14) * 100'
const RISK =
  '(clamp((0.01 - datum.avg) / 0.08, 0, 1) * 0.55 + clamp(datum.weak / max(1, datum.n * 0.18), 0, 1) * 0.45) * 100'

/**
 * 三、板块龙头（L14、L15、L18 的成分股）：左边是新浪板块排行（可按涨幅、跌幅、净流入、领涨股排），点一行；右边是这个板块的强度与成分，
 * 主龙头、辅龙 1、辅龙 2 三个读数，下面一只票一行带龙头分和 6 项拆解（TSP 只拆主龙头，我们每只都拆，比得出谁强在哪）。
 */
export const cnBoardLeaders = (): AnalysisDefinition => {
  const leaders = query('cn.boardLeaders', { board: { '@path': '/sector' }, ...DATE })
  const nth = (n: number) => transform(leaders, [{ filter: `datum.rank === ${n}` }])
  const stats = transform(leaders, [
    { calculate: 'datum.changePercent > 0 ? 1 : 0', as: 'isUp' },
    { calculate: 'datum.changePercent >= 0.05 ? 1 : 0', as: 'isStrong' },
    { calculate: 'datum.changePercent <= -0.05 ? 1 : 0', as: 'isWeak' },
    {
      aggregate: [
        { op: 'count', as: 'n' },
        { op: 'mean', field: 'changePercent', as: 'avg' },
        { op: 'median', field: 'changePercent', as: 'median' },
        { op: 'sum', field: 'isUp', as: 'up' },
        { op: 'sum', field: 'isStrong', as: 'strong' },
        { op: 'sum', field: 'isWeak', as: 'weak' },
        { op: 'sum', field: 'amount', as: 'amount' },
        { op: 'max', field: 'leaderScore', as: 'best' },
      ],
    },
    { filter: 'datum.n > 0' },
    { calculate: HEAT, as: 'heat' },
    { calculate: RISK, as: 'risk' },
    { calculate: 'datum.up / datum.n', as: 'upShare' },
  ])
  const leaderMetric = (id: string, label: string, n: number) =>
    metric(id, label, [
      { value: field(nth(n), 'name'), format: 'text' },
      ' ',
      // 龙头分不分涨跌，不上色：原来写 accent，Graphite 的强调色是玫瑰茜红，跟旁边跌的红分不开，读成负面（#2646 浏览器走查）。
      { value: field(nth(n), 'leaderScore'), format: 'number', digits: 0 },
    ])
  const readout = (id: string, label: string, column: string, format: string, extra: Record<string, unknown> = {}) => ({
    id,
    component: 'Readout',
    label,
    value: field(stats, column),
    format,
    ...extra,
  })
  return {
    title: t`板块龙头`,
    dataModel: { params: { type: 'concept', sort: 'up' } },
    components: [
      { id: 'root', component: 'Column', children: ['body', 'note'] },
      { id: 'body', component: 'Sidebar', sideWidth: 260, contentMin: 0.55, children: ['rail', 'focus'] },
      { id: 'rail', component: 'Column', gap: 'tight', children: ['railControls', 'boards'] },
      { id: 'railControls', component: 'Row', children: ['type', 'sort'] },
      typeSelect(),
      {
        id: 'sort',
        component: 'Select',
        label: t`排序`,
        value: { '@path': '/params/sort' },
        options: [
          { value: 'up', label: t`涨幅` },
          { value: 'down', label: t`跌幅` },
          { value: 'flow', label: t`净流入` },
          { value: 'leader', label: t`领涨股` },
        ],
      },
      {
        id: 'boards',
        component: 'Table',
        rows: transform(
          query('cn.fundFlow', TYPE),
          [
            {
              calculate:
                "sort === 'down' ? -datum.changePercent : sort === 'flow' ? datum.netInflow : sort === 'leader' ? datum.leaderChangePercent : datum.changePercent",
              as: 'key',
            },
          ],
          { sort: { '@path': '/params/sort' } },
        ),
        sortBy: 'key',
        descending: true,
        link: 'name',
        linkAs: 'sector',
        limit: 200,
        columns: [
          { key: 'name', label: t`板块`, format: 'text', pin: true },
          { key: 'changePercent', label: t`涨跌幅`, format: 'percent', pin: true },
          { key: 'netInflow', label: t`净流入`, format: 'cnAmount' },
        ],
      },
      { id: 'focus', component: 'Column', gap: 'tight', children: ['sector', 'stats', 'trio', 'members'] },
      { id: 'sector', component: 'Text', variant: 'title', text: { '@path': '/sector' } },
      {
        id: 'stats',
        component: 'Row',
        children: ['heat', 'risk', 'avg', 'median', 'upShare', 'strong', 'weak', 'amount'],
      },
      readout('heat', t`强度`, 'heat', 'number', { digits: 0, signed: false, size: 'lg' }),
      readout('risk', t`风险`, 'risk', 'number', { digits: 0, signed: false }),
      readout('avg', t`均涨`, 'avg', 'percent'),
      readout('median', t`中位`, 'median', 'percent'),
      readout('upShare', t`上涨占比`, 'upShare', 'percent', { digits: 0, signed: false }),
      readout('strong', t`强势（≥5%）`, 'strong', 'number', { digits: 0, signed: false }),
      readout('weak', t`弱势（≤−5%）`, 'weak', 'number', { digits: 0, signed: false }),
      readout('amount', t`成交额`, 'amount', 'cnAmount', { signed: false }),
      { id: 'trio', component: 'Row', children: ['lead1', 'lead2', 'lead3'] },
      ...leaderMetric('lead1', t`主龙头`, 1),
      ...leaderMetric('lead2', t`辅龙 1`, 2),
      ...leaderMetric('lead3', t`辅龙 2`, 3),
      {
        id: 'members',
        component: 'Table',
        rows: leaders,
        link: 'symbol',
        limit: 160,
        empty: t`先在左边点一个板块`,
        columns: [
          { key: 'rank', label: '#', format: 'number', digits: 0, signed: false, pin: true },
          { key: 'name', label: t`名称`, item: 'symbol', pin: true },
          { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar', pin: true },
          {
            key: 'leaderScore',
            label: t`龙头分`,
            format: 'number',
            digits: 0,
            signed: false,
            item: 'bar',
            max: 100,
            pin: true,
          },
          ...PARTS.map((part) => ({
            key: part.key,
            label: part.label(),
            format: 'number',
            digits: 0,
            signed: false,
            item: 'bar',
            max: 100,
          })),
          { key: 'streak', label: t`连板`, item: 'streak' },
          { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
          { key: 'amount', label: t`成交额`, format: 'cnAmount', signed: false },
          { key: 'volumeRatio', label: t`量比`, format: 'number', digits: 2, signed: false },
          { key: 'floatMarketCap', label: t`流通市值`, format: 'cnAmount', signed: false },
        ],
      },
      note(
        'note',
        t`照 tick-stock-panel 的龙头算法：龙头分 = 动能 35% + 换手 22% + 成交 18% + 市值 15% + 量比 7% + 连板 3%，每项先压到 0–100（动能 =（涨幅 + 2%）÷ 12%，换手、成交、市值取对数，量比 =（量比 − 1）÷ 4，连板 ÷ 5 板）。强度看均涨、上涨占比、强势只数、成交额与主龙头，风险看均跌与弱势只数。成分与行情是新浪的，量比取全市场快照，连板取涨停梯队；缺量比的按 1 算。`,
      ),
    ],
  }
}
