// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 情绪周期阶段、市场主线、异动边缘（功能与口径照 tick-stock-panel 的 market_phase.py、market_mainline.py、abnormal_moves.py，MIT）。
// 数来自标准数据集（市场包 wire/cn/cycle.ts），计算在 Rust（data-engine src/ashare/）；这里只排版。比例列是小数，按 percent 显示。

const DATE = { date: { '@path': '/tradeDate' } }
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
const title = (id: string, text: string) => ({ id, component: 'Text', variant: 'title', text })

const phaseNames = () => ({
  ice: t`冰点`,
  ignite: t`启动`,
  rally: t`主升`,
  climax: t`高潮`,
  ebb: t`退潮`,
  repair: t`修复`,
})
const stateNames = () => ({
  strong: t`强势`,
  lean_strong: t`偏强`,
  neutral: t`震荡`,
  lean_weak: t`偏弱`,
  weak: t`弱势`,
})
const boardNames = () => ({ main: t`主板`, chinext: t`创业板`, star: t`科创板`, bse: t`北交所` })

/** 情绪周期阶段：最近一天的阶段与驱动量，加逐日表。 */
export const cnMarketPhase = (): AnalysisDefinition => {
  const names = phaseNames()
  const label = Object.entries(names)
    .map(([key, name]) => `datum.phase === '${key}' ? '${name}' : `)
    .join('')
  const rows = query('cn.marketPhase', { ...DATE, days: { '@path': '/params/window' } })
  const today = transform(rows, [
    { window: [{ op: 'last_value', field: 'date', as: 'last' }], frame: [null, null] },
    { filter: 'datum.date === datum.last' },
    { calculate: `${label}''`, as: 'phaseName' },
  ])
  const readout = (id: string, text: string, column: string, format: string, extra: object = {}) => ({
    id,
    component: 'Readout',
    label: text,
    value: field(today, column),
    format,
    signed: false,
    ...extra,
  })
  return {
    title: t`情绪周期`,
    dataModel: { params: { window: '60' } },
    components: [
      {
        id: 'root',
        component: 'Column',
        children: ['window', 'now', 'drivers', 'segmentsTitle', 'segments', 'tableTitle', 'table', 'note'],
      },
      {
        id: 'window',
        component: 'Select',
        label: t`区间`,
        value: { '@path': '/params/window' },
        options: [
          { value: '30', label: t`近 30 个交易日` },
          { value: '60', label: t`近 60 个交易日` },
          { value: '120', label: t`近 120 个交易日` },
        ],
      },
      { id: 'now', component: 'Row', children: ['phase', 'date'] },
      { id: 'phase', component: 'Headline', parts: [{ value: field(today, 'phaseName'), format: 'text' }] },
      { id: 'date', component: 'Headline', parts: [{ value: field(today, 'date'), format: 'text' }] },
      { id: 'drivers', component: 'Row', children: ['height', 'first', 'ge2', 'promo', 'seal', 'complete'] },
      readout('height', t`高度`, 'height', 'number', { digits: 0 }),
      readout('first', t`首板`, 'firstBoard', 'number', { digits: 0 }),
      readout('ge2', t`二板以上`, 'ge2', 'number', { digits: 0 }),
      readout('promo', t`晋级率`, 'promoRate', 'percent'),
      readout('seal', t`封板率`, 'sealRate', 'percent'),
      readout('complete', t`梯队完整度`, 'ladderCompleteness', 'percent'),
      title('segmentsTitle', t`阶段与主线`),
      {
        id: 'segments',
        component: 'Table',
        rows: query('cn.phaseSegments', { ...DATE, days: { '@path': '/params/window' } }),
        link: 'symbol',
        sortBy: 'start',
        descending: true,
        limit: 60,
        empty: t`还没有可判阶段的交易日`,
        columns: [
          { key: 'phase', label: t`阶段`, item: 'badge', map: names },
          { key: 'start', label: t`起`, format: 'text' },
          { key: 'end', label: t`止`, format: 'text' },
          { key: 'days', label: t`天数`, format: 'number', digits: 0, signed: false },
          { key: 'mainlines', label: t`主导主线（进前 5 天数）`, format: 'text' },
          { key: 'name', label: t`龙头`, item: 'symbol' },
          { key: 'avgHeight', label: t`平均高度`, format: 'number', digits: 1, signed: false },
          { key: 'avgGe2', label: t`平均二板+`, format: 'number', digits: 1, signed: false },
          { key: 'avgPromo', label: t`平均晋级率`, format: 'percent', signed: false },
          { key: 'nextPhase', label: t`下一段`, item: 'badge', map: names },
        ],
      },
      title('tableTitle', t`逐日驱动量`),
      {
        id: 'table',
        component: 'Table',
        rows,
        sortBy: 'date',
        descending: true,
        limit: 120,
        empty: t`还没有可判阶段的交易日`,
        columns: [
          { key: 'date', label: t`日期`, format: 'text', channel: 'tradeDate' },
          { key: 'phase', label: t`阶段`, item: 'badge', map: names },
          { key: 'state', label: t`大盘`, item: 'badge', map: stateNames() },
          { key: 'height', label: t`高度`, format: 'number', digits: 0, signed: false },
          { key: 'firstBoard', label: t`首板`, format: 'number', digits: 0, signed: false },
          { key: 'ge2', label: t`二板+`, format: 'number', digits: 0, signed: false },
          { key: 'ge3', label: t`三板+`, format: 'number', digits: 0, signed: false },
          { key: 'ge5', label: t`五板+`, format: 'number', digits: 0, signed: false },
          { key: 'promoRate', label: t`晋级率`, format: 'percent', signed: false },
          { key: 'sealRate', label: t`封板率`, format: 'percent', signed: false },
          { key: 'ladderCompleteness', label: t`完整度`, format: 'percent', signed: false },
        ],
      },
      note(
        'note',
        t`阶段由连板梯队判：高潮、主升、冰点、退潮、启动，都不是记修复。各量先做约 5 日平滑，新阶段连着两天才切换。上表把连续同阶段合成一段，下表是逐日的驱动量。晋级率 = 昨天涨停的票今天接着封的比例，池子不到 10 家不算。现在只有模拟行情提供这张表。`,
      ),
    ],
  }
}

/** 市场主线：按概念或行业聚合当天的涨停梯队，主线分排前 30。 */
export const cnMainline = (): AnalysisDefinition => ({
  title: t`市场主线`,
  // 标签过滤照 TSP 的默认：成分 4–600 只、黑名单空（宽基、风格标签成分上千，不算主线）。
  dataModel: { params: { kind: 'concept', window: '20', minMembers: 4, maxMembers: 600, blacklist: '' } },
  components: [
    {
      id: 'root',
      component: 'Column',
      children: ['controls', 'filters', 'tableTitle', 'table', 'leadersTitle', 'leaders', 'note'],
    },
    { id: 'controls', component: 'Row', children: ['kind', 'window'] },
    { id: 'filters', component: 'Row', children: ['minMembers', 'maxMembers', 'blacklist'] },
    {
      id: 'minMembers',
      component: 'NumberInput',
      label: t`成分下限（只）`,
      value: { '@path': '/params/minMembers' },
      min: 1,
      max: 10000,
    },
    {
      id: 'maxMembers',
      component: 'NumberInput',
      label: t`成分上限（只）`,
      value: { '@path': '/params/maxMembers' },
      min: 1,
      max: 10000,
      step: 50,
    },
    {
      id: 'blacklist',
      component: 'TextInput',
      label: t`排除题材`,
      value: { '@path': '/params/blacklist' },
      placeholder: t`逗号分开，如 融资融券`,
    },
    {
      id: 'window',
      component: 'Select',
      label: t`排行区间`,
      value: { '@path': '/params/window' },
      options: [
        { value: '5', label: t`近 5 个交易日` },
        { value: '20', label: t`近 20 个交易日` },
        { value: '60', label: t`近 60 个交易日` },
      ],
    },
    {
      id: 'kind',
      component: 'Select',
      label: t`维度`,
      value: { '@path': '/params/kind' },
      options: [
        { value: 'concept', label: t`概念` },
        { value: 'industry', label: t`行业` },
      ],
    },
    title('tableTitle', t`当天排行`),
    {
      id: 'table',
      component: 'Table',
      rows: query('cn.mainline', {
        ...DATE,
        kind: { '@path': '/params/kind' },
        minMembers: { '@path': '/params/minMembers' },
        maxMembers: { '@path': '/params/maxMembers' },
        blacklist: { '@path': '/params/blacklist' },
      }),
      link: 'symbol',
      sortBy: 'rank',
      descending: false,
      limit: 30,
      empty: t`这一天没有 3 家以上涨停的题材`,
      columns: [
        { key: 'rank', label: t`#`, format: 'number', digits: 0, signed: false },
        { key: 'member', label: t`题材`, format: 'text', channel: 'sector' },
        { key: 'score', label: t`主线分`, format: 'number', digits: 1, signed: false, item: 'bar', max: 100 },
        { key: 'limitUpCount', label: t`涨停`, format: 'number', digits: 0, signed: false },
        { key: 'maxBoards', label: t`最高板`, format: 'number', digits: 0, signed: false },
        { key: 'ge2Count', label: t`二板+`, format: 'number', digits: 0, signed: false },
        { key: 'rungsFilled', label: t`档位`, format: 'number', digits: 0, signed: false },
        { key: 'name', label: t`龙头`, item: 'symbol' },
      ],
    },
    title('leadersTitle', t`区间里当过第一的主线`),
    {
      id: 'leaders',
      component: 'Table',
      rows: query('cn.mainlineLeaders', {
        ...DATE,
        kind: { '@path': '/params/kind' },
        days: { '@path': '/params/window' },
        minMembers: { '@path': '/params/minMembers' },
        maxMembers: { '@path': '/params/maxMembers' },
        blacklist: { '@path': '/params/blacklist' },
      }),
      sortBy: 'rank',
      descending: false,
      limit: 10,
      empty: t`区间里没有当过第一的主线`,
      columns: [
        { key: 'rank', label: t`#`, format: 'number', digits: 0, signed: false },
        { key: 'member', label: t`主线`, format: 'text' },
        { key: 'top1Days', label: t`当第一天数`, format: 'number', digits: 0, signed: false },
        { key: 'avgScore', label: t`平均主线分`, format: 'number', digits: 1, signed: false },
        { key: 'maxBoards', label: t`最高板`, format: 'number', digits: 0, signed: false },
      ],
    },
    note(
      'note',
      t`按当天涨停家数、最高连板、梯队档数、二板以上家数排名加权，得 0–100 的主线分，至少 3 家涨停才排。龙头是连板最高、再比成交额的那只，点一行联动它。下表是区间里当过当天第一的主线。现在只有模拟行情提供这张表。`,
    ),
  ],
})

/** 异动边缘：离交易所异常波动披露阈值近的票。 */
export const cnAbnormalEdge = (): AnalysisDefinition => ({
  title: t`异动边缘`,
  components: [
    { id: 'root', component: 'Column', children: ['table', 'note'] },
    {
      id: 'table',
      component: 'Table',
      rows: query('cn.abnormalEdge', DATE),
      link: 'symbol',
      sortBy: 'maxCloseness',
      descending: true,
      empty: t`这一天没有接近异常波动阈值的票`,
      columns: [
        { key: 'name', label: t`名称`, item: 'symbol' },
        { key: 'board', label: t`板块`, item: 'badge', map: boardNames() },
        {
          key: 'status',
          label: t`状态`,
          item: 'badge',
          map: { triggered: t`已触发`, edge: t`边缘`, watch: t`观察`, na: t`判不了` },
        },
        {
          key: 'maxCloseness',
          label: t`接近度`,
          format: 'percent',
          signed: false,
          pin: true,
          rules: [
            { gte: 1, tone: 'down', fill: true },
            { lt: 0.7, tone: 'muted' },
          ],
        },
        { key: 'nextMove', label: t`明日触发`, format: 'percent' },
        {
          key: 'reason',
          label: t`判不了的原因`,
          item: 'badge',
          map: {
            suspended: t`停牌`,
            newListing: t`新股不设涨跌幅`,
            archiveGap: t`缺日线`,
            noBenchmark: t`指数缺数据`,
            oldRules: t`旧规则未核对`,
          },
        },
        { key: 'change', label: t`涨跌幅`, format: 'percent' },
        { key: 'deviate3', label: t`3 日偏离`, format: 'percent' },
        { key: 'closeness3', label: t`3 日接近度`, format: 'percent', signed: false },
        { key: 'deviate10', label: t`10 日偏离`, format: 'percent' },
        { key: 'closeness10', label: t`10 日接近度`, format: 'percent', signed: false },
        { key: 'deviate30', label: t`30 日偏离`, format: 'percent' },
        { key: 'closeness30', label: t`30 日接近度`, format: 'percent', signed: false },
        {
          key: 'benchmark',
          label: t`基准指数`,
          item: 'badge',
          map: {
            '000002.XSHG': t`上证A指`,
            '000001.XSHG': t`上证指数`,
            '399107.XSHE': t`深证A指`,
            '399001.XSHE': t`深证成指`,
            '000688.XSHG': t`科创50`,
            '399102.XSHE': t`创业板综`,
            '899050.BJSE': t`北证50`,
          },
        },
      ],
    },
    note(
      'note',
      t`偏离值 = 个股区间涨跌幅 − 基准指数同期涨跌幅，看连续 3、10、30 个交易日内最接近阈值的一段；公告过异动后重新起算。接近度 = |偏离| ÷ 交易所阈值，≥ 100% 已触发、≥ 70% 边缘，判得了的只列 ≥ 50% 的、最多 200 只。明日触发按指数不动估，空着是涨跌停以内够不着。换手率和「10 日内多次同向异动」两条没算。`,
    ),
  ],
})

/** 由日线推的连板 / 连跌梯队：涨停一侧看封住、炸板、断板，跌停一侧看跌停、翘板、止跌。 */
export const cnDayLadder = (): AnalysisDefinition => ({
  title: t`日线梯队`,
  dataModel: { params: { direction: 'up' } },
  components: [
    { id: 'root', component: 'Column', children: ['direction', 'list', 'note'] },
    {
      id: 'direction',
      component: 'Select',
      label: t`方向`,
      value: { '@path': '/params/direction' },
      options: [
        { value: 'up', label: t`连板（涨停）` },
        { value: 'down', label: t`连跌（跌停）` },
      ],
    },
    {
      id: 'list',
      component: 'GroupedList',
      // 状态画成项目的涨停状态胶囊：封住的一字板写「一字」，翘板、断板是淡字。
      rows: transform(
        query('cn.limitLadder', { ...DATE, direction: { '@path': '/params/direction' } }),
        [
          {
            calculate:
              "datum.status === 'limit_up' ? (datum.oneWord ? 'oneWord' : 'sealed') : datum.status === 'limit_down' ? 'limitDown' : datum.status === 'failed' && direction === 'down' ? 'stopped' : datum.status",
            as: 'tag',
          },
        ],
        { '@path': '/params' },
      ),
      groupBy: 'boards',
      // {value} 是组件自己换的占位符，不进 Lingui 的消息。
      // 连板与连跌共用一个组头：「4 连」读作四连板或四连跌。
      groupLabel: `{value} ${t`连`}`,
      progress: { label: t`封住`, done: 'tierSealed', total: 'tierCandidates' },
      mutedField: 'status',
      mutedValues: ['broken', 'recovery', 'failed'],
      mutedLabel: t`没封住`,
      link: 'symbol',
      empty: t`这一天没有涨停或跌停`,
      columns: [
        { key: 'name', label: t`名称`, item: 'symbol' },
        { key: 'symbol', label: t`板块`, item: 'board', nameKey: 'name' },
        { key: 'change', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
        { key: 'close', label: t`收盘`, format: 'number', digits: 2, signed: false },
        {
          key: 'tag',
          label: t`状态`,
          item: 'limitStatus',
          map: { recovery: t`翘板`, failed: t`断板`, stopped: t`止跌` },
        },
      ],
    },
    note(
      'note',
      t`涨停是收盘到涨停价，炸板是摸到涨停价但收盘没封住，断板是昨天在梯队里、今天两样都不是；跌停一侧同理。组头的「封住 k/n」是这一档封住的只数与候选只数。现在只有模拟行情提供这张表。`,
    ),
  ],
})

const signalNames = () => ({
  persistent: t`主线`,
  rising: t`新晋`,
  fading: t`退潮`,
  institutional: t`稳定`,
  hot_money: t`波动`,
})

/** 板块涨幅轮动：每天把概念（行业）按板块涨幅排名，看谁稳在前排、谁冲上来、谁掉下去。点一行把板块写进联动组。 */
export const cnBoardRankRotation = (): AnalysisDefinition => ({
  title: t`板块涨幅轮动`,
  dataModel: { params: { kind: 'concept', window: '12' } },
  components: [
    { id: 'root', component: 'Column', children: ['controls', 'table', 'note'] },
    { id: 'controls', component: 'Row', children: ['kind', 'window'] },
    {
      id: 'kind',
      component: 'Select',
      label: t`维度`,
      value: { '@path': '/params/kind' },
      options: [
        { value: 'concept', label: t`概念` },
        { value: 'industry', label: t`行业` },
      ],
    },
    {
      id: 'window',
      component: 'Select',
      label: t`区间`,
      value: { '@path': '/params/window' },
      options: [
        { value: '7', label: t`近 7 个交易日` },
        { value: '12', label: t`近 12 个交易日` },
        { value: '20', label: t`近 20 个交易日` },
        { value: '30', label: t`近 30 个交易日` },
      ],
    },
    {
      id: 'table',
      component: 'Table',
      rows: query('cn.boardRankRotation', {
        ...DATE,
        kind: { '@path': '/params/kind' },
        days: { '@path': '/params/window' },
      }),
      link: 'member',
      linkAs: 'sector',
      sortBy: 'latestRank',
      descending: false,
      limit: 200,
      empty: t`区间里没有板块数据`,
      columns: [
        { key: 'latestRank', label: t`#`, format: 'number', digits: 0, signed: false },
        { key: 'member', label: t`板块`, format: 'text' },
        { key: 'signal', label: t`信号`, item: 'badge', map: signalNames() },
        { key: 'latestChange', label: t`当日涨幅`, format: 'percent', item: 'centerBar' },
        { key: 'cumulative', label: t`区间走势`, item: 'spark' },
        {
          key: 'rankChange',
          label: t`名次变化`,
          format: 'number',
          digits: 0,
          rules: [
            { gt: 0, tone: 'up' },
            { lt: 0, tone: 'down' },
          ],
        },
        { key: 'earliestRank', label: t`区间首日名次`, format: 'number', digits: 0, signed: false },
        { key: 'avgRank', label: t`平均名次`, format: 'number', digits: 1, signed: false },
        { key: 'rankStd', label: t`名次波动`, format: 'number', digits: 1, signed: false },
      ],
    },
    note(
      'note',
      t`每天按板块指数的涨跌幅给全部板块排名，盘中最后一天是此刻的。概念不含昨日涨停、融资融券这类不是题材的，行业是申万二级。名次变化 = 区间首日名次 − 最新名次（正的是往前冲）。信号分主线、新晋、退潮、稳定、波动，每类只标前 8 个。点一行把板块写进联动组。第一次打开要取往日的日线，约几分钟。`,
    ),
  ],
})

/** 题材成分：联动组当前的概念（行业）里的票，按当天涨跌幅排；点一行联动品种。 */
export const cnThemeMembers = (): AnalysisDefinition => ({
  title: t`题材成分`,
  components: [
    { id: 'root', component: 'Column', children: ['table', 'note'] },
    {
      id: 'table',
      component: 'Table',
      rows: query('cn.themeMembers', { ...DATE, board: { '@path': '/sector' } }),
      link: 'symbol',
      sortBy: 'change',
      descending: true,
      limit: 200,
      empty: t`先在「板块涨幅轮动」或「市场主线」里点一个板块`,
      columns: [
        { key: 'name', label: t`名称`, item: 'symbol' },
        { key: 'symbol', label: t`板块`, item: 'board', nameKey: 'name' },
        { key: 'change', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
        {
          key: 'boards',
          label: t`连板`,
          format: 'number',
          digits: 0,
          signed: false,
          rules: [{ lte: 0, tone: 'muted' }],
        },
        { key: 'amount', label: t`成交额`, format: 'cnAmount', signed: false },
      ],
    },
    note(
      'note',
      t`看的是联动组当前的板块（概念名，或行业的前一两级）。连板是当天的连续涨停天数，没涨停写 0。现在只有模拟行情提供这张表。`,
    ),
  ],
})
