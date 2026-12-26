// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// A 股盘前与场外的内置工具（#2166，跟踪票 #2164）：隔夜外盘、全球指数、期货涨幅、期指持仓、公告与增减持、集合竞价。
// 数来自本机服务的标准数据集（市场包 wire/cn/premarket.ts），连上「A 股公开数据」或任何提供同名数据集的源就能用。
// 表达照 TradingView 的 Watchlist 表（名称、最新、涨跌幅、时刻几列，涨跌上色）；取不到的一格写「—」，不写 0（format.ts）。
// query 取的表里，单位是 % 的列已经换成小数（functions.ts），所以这里的百分比列一律按小数写。

/** 看板里各表显示几行：待定（测量票 #1969），同 ashare-tools.ts 的 BOARD_ROWS 按一屏放得下的行数估；定了以后跟着改。 */
const ROWS = { auction: 60, announcements: 90 } as const

const DATE = { date: { '@path': '/tradeDate' } }
const query = (dataset: string, params?: Record<string, unknown>) => ({
  '@call': 'query',
  args: { dataset, ...(params ? { params } : {}) },
})
const field = (table: unknown, column: string) => ({ '@call': 'field', args: { table, column } })
const transform = (input: unknown, steps: unknown[], params?: unknown) => ({
  '@call': 'transform',
  args: { input, steps, ...(params ? { params } : {}) },
})

/** 一格数据的来源与口径说明放在表下面；每个工具一句，写口径、时区和「—」的意思。 */
const note = (id: string, text: string) => ({ id, component: 'Text', variant: 'note', text })

/** 隔夜外盘：美股、港股、亚太、外盘期货、VIX，一项一行；每项自己的报价时刻写在最后一列。 */
export const cnOverseas = (): AnalysisDefinition => ({
  title: t`隔夜外盘`,
  components: [
    { id: 'root', component: 'Column', children: ['table', 'note'] },
    {
      id: 'table',
      component: 'Table',
      rows: query('cn.overseas'),
      columns: [
        { key: 'name', label: t`名称`, item: 'symbol' },
        {
          key: 'group',
          label: t`类别`,
          item: 'badge',
          map: {
            us: t`美股`,
            hk: t`港股`,
            asia: t`亚太`,
            futures: t`期货`,
            volatility: t`波动率`,
          },
        },
        { key: 'last', label: t`最新`, format: 'price', signed: false },
        // 窄格先收报价时刻和类别，涨跌幅留着。
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar', pin: true },
        { key: 'quoteTime', label: t`报价时刻`, format: 'datetime' },
      ],
    },
    note(
      'note',
      t`每一项的报价时刻是上游自己写的，各市场收盘时间不同，所以不一样；上游没给时刻的、或这一项取不到的，格子写「—」，不拿取数时刻顶、不写 0。期货涨跌幅对昨结算，上游没写昨结算的口径（待核对）。数据来自腾讯行情与新浪行情的公开网页接口，不是官方 API。`,
    ),
  ],
})

/** 全球指数：中国、亚洲、美洲、欧非，一个指数一行。 */
export const cnGlobalIndices = (): AnalysisDefinition => ({
  title: t`全球指数`,
  components: [
    { id: 'root', component: 'Column', children: ['table', 'note'] },
    {
      id: 'table',
      component: 'Table',
      rows: query('cn.globalIndices'),
      columns: [
        { key: 'name', label: t`指数`, format: 'text' },
        {
          key: 'region',
          label: t`地区`,
          item: 'badge',
          map: { china: t`中国`, asia: t`亚洲`, americas: t`美洲`, emea: t`欧非` },
        },
        { key: 'last', label: t`最新`, format: 'price', signed: false },
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
        { key: 'quoteTime', label: t`报价时刻`, format: 'datetime' },
      ],
    },
    note(
      'note',
      t`有的指数上游不给报价时刻（写「—」），上游没有的指数也占一行、数是「—」。已收盘的市场写的是它收盘那一刻。数据来自腾讯行情与新浪行情的公开网页接口，不是官方 API。`,
    ),
  ],
})

/** 国内期货主连的涨幅榜：下拉选今日、3 日、7 日，按选的那一列从高到低。 */
export const cnFutures = (): AnalysisDefinition => ({
  title: t`期货涨幅`,
  dataModel: { params: { rank: 'changePercent' } },
  components: [
    { id: 'root', component: 'Column', children: ['rank', 'table', 'note'] },
    {
      id: 'rank',
      component: 'Select',
      label: t`排序`,
      value: { '@path': '/params/rank' },
      options: [
        { value: 'changePercent', label: t`今日涨幅` },
        { value: 'change3d', label: t`3 日涨幅` },
        { value: 'change7d', label: t`7 日涨幅` },
      ],
    },
    {
      id: 'table',
      component: 'Table',
      rows: transform(
        query('cn.futures'),
        [
          {
            calculate:
              "rank === 'change3d' ? datum.change3d : rank === 'change7d' ? datum.change7d : datum.changePercent",
            as: 'rankValue',
          },
        ],
        { '@path': '/params' },
      ),
      sortBy: 'rankValue',
      descending: true,
      columns: [
        { key: 'name', label: t`品种`, format: 'text' },
        { key: 'last', label: t`最新`, format: 'price', signed: false },
        { key: 'changePercent', label: t`今日`, format: 'percent', item: 'centerBar' },
        { key: 'change3d', label: t`3 日`, format: 'percent' },
        { key: 'change7d', label: t`7 日`, format: 'percent' },
        { key: 'openInterest', label: t`持仓`, format: 'cnAmount', signed: false },
        { key: 'quoteTime', label: t`报价时刻`, format: 'datetime' },
      ],
    },
    note(
      'note',
      t`主连是新浪的连续合约（品种代码加 0）。今日涨幅对昨结算；3 日、7 日是最新价对前 3 个、前 7 个已收盘交易日的收盘价，日线取不到的品种这两列是「—」，排在最后。品种清单是我们自己列的主要品种（待核对有没有漏）。数据来自新浪财经的公开网页接口，不是官方 API。`,
    ),
  ],
})

/** 期指持仓：每个合约多空前 20 名的持仓与增减合计，加会员逐名次明细。 */
export const cnFuturesOI = (): AnalysisDefinition => {
  const rows = query('cn.futuresOI', { ...DATE, product: { '@path': '/params/product' } })
  return {
    title: t`期指持仓`,
    dataModel: { params: { product: 'IF' } },
    components: [
      { id: 'root', component: 'Column', children: ['product', 'summary', 'detail', 'note'] },
      {
        id: 'product',
        component: 'Select',
        label: t`品种`,
        value: { '@path': '/params/product' },
        options: [
          { value: 'IF', label: t`沪深 300（IF）` },
          { value: 'IH', label: t`上证 50（IH）` },
          { value: 'IC', label: t`中证 500（IC）` },
          { value: 'IM', label: t`中证 1000（IM）` },
        ],
      },
      {
        id: 'summary',
        component: 'Table',
        rows: transform(rows, [
          {
            aggregate: [
              { op: 'sum', field: 'long', as: 'long' },
              { op: 'sum', field: 'longChange', as: 'longChange' },
              { op: 'sum', field: 'short', as: 'short' },
              { op: 'sum', field: 'shortChange', as: 'shortChange' },
            ],
            groupby: ['contract'],
          },
        ]),
        empty: t`这一天没有持仓排名`,
        columns: [
          { key: 'contract', label: t`合约`, format: 'text' },
          { key: 'long', label: t`多头前 20`, format: 'cnAmount', signed: false },
          { key: 'longChange', label: t`多头增减`, format: 'number', digits: 0, signed: true, item: 'centerBar' },
          { key: 'short', label: t`空头前 20`, format: 'cnAmount', signed: false },
          { key: 'shortChange', label: t`空头增减`, format: 'number', digits: 0, signed: true, item: 'centerBar' },
        ],
      },
      {
        id: 'detail',
        component: 'Table',
        rows,
        columns: [
          { key: 'contract', label: t`合约`, format: 'text' },
          { key: 'rank', label: t`名次`, format: 'number', digits: 0, signed: false },
          { key: 'longMember', label: t`多头会员`, format: 'text' },
          { key: 'long', label: t`持买`, format: 'number', digits: 0, signed: false },
          { key: 'longChange', label: t`增减`, format: 'number', digits: 0, signed: true },
          { key: 'shortMember', label: t`空头会员`, format: 'text' },
          { key: 'short', label: t`持卖`, format: 'number', digits: 0, signed: false },
          { key: 'shortChange', label: t`增减`, format: 'number', digits: 0, signed: true },
        ],
      },
      note(
        'note',
        t`多头、空头各取持买单量、持卖单量排名的前 20 名合计；三个排名的会员各自排名，同一名次的多头会员和空头会员不一定是同一家。日子跟联动组的交易日走，没选是最近一个已出文件的交易日；当天的文件收盘后才有，没出就写原因，不拿前一天顶。数据来自中金所网站每日的会员持仓 CSV。`,
      ),
    ],
  }
}

/** 公告与增减持：最近一次收盘以来（或联动组选的那天）披露的公告，新的在上面；下拉选全部或增减持。 */
export const cnAnnouncements = (): AnalysisDefinition => {
  const rows = query('cn.announcements', { ...DATE, kind: { '@path': '/params/kind' } })
  return {
    title: t`公告与增减持`,
    dataModel: { params: { kind: 'all' } },
    components: [
      { id: 'root', component: 'Column', children: ['head', 'table', 'note'] },
      { id: 'head', component: 'Row', children: ['kind', 'count'] },
      // 表只列最新的 90 条，一共几条写在读数里，不悄悄截断。
      {
        id: 'count',
        component: 'Readout',
        label: t`公告条数`,
        value: field(transform(rows, [{ aggregate: [{ op: 'count', as: 'n' }] }]), 'n'),
        format: 'number',
        digits: 0,
      },
      {
        id: 'kind',
        component: 'Select',
        label: t`范围`,
        value: { '@path': '/params/kind' },
        options: [
          { value: 'all', label: t`全部公告` },
          { value: 'holdings', label: t`增减持` },
        ],
      },
      {
        id: 'table',
        component: 'Table',
        rows,
        link: 'symbol',
        limit: ROWS.announcements,
        empty: t`这段时间没有公告`,
        columns: [
          { key: 'time', label: t`时间`, format: 'datetime' },
          { key: 'name', label: t`公司`, format: 'text' },
          { key: 'title', label: t`公告`, format: 'text' },
        ],
      },
      note(
        'note',
        t`没选交易日时是最近一次收盘（15:00）以来披露的，选了交易日是那一天披露的。表里列最新的 90 条，一共几条看上面的读数。「增减持」取股权变动类公告再按标题里的增持、减持筛。标题是上市公司写的原文。数据来自巨潮资讯的公开网页接口。`,
      ),
    ],
  }
}

/** 集合竞价：明细榜按竞价金额排，上面是几个统计读数；点一行联动品种。 */
export const cnAuction = (): AnalysisDefinition => {
  const rows = query('cn.auction', DATE)
  const total = transform(rows, [
    {
      aggregate: [
        { op: 'count', as: 'count' },
        { op: 'sum', field: 'amount', as: 'amount' },
      ],
    },
  ])
  const side = (filter: string) => transform(rows, [{ filter }, { aggregate: [{ op: 'count', as: 'count' }] }])
  return {
    title: t`竞价`,
    components: [
      { id: 'root', component: 'Column', children: ['stats', 'table', 'note'] },
      { id: 'stats', component: 'Row', children: ['amount', 'up', 'down'] },
      {
        id: 'amount',
        component: 'Readout',
        label: t`竞价总额`,
        value: field(total, 'amount'),
        format: 'cnAmount',
        signed: false,
        size: 'lg',
      },
      {
        id: 'up',
        component: 'Readout',
        label: t`高开家数`,
        value: field(side('datum.changePercent > 0'), 'count'),
        format: 'number',
        digits: 0,
        signed: false,
      },
      {
        id: 'down',
        component: 'Readout',
        label: t`低开家数`,
        value: field(side('datum.changePercent < 0'), 'count'),
        format: 'number',
        digits: 0,
        signed: false,
      },
      {
        id: 'table',
        component: 'Table',
        rows,
        link: 'symbol',
        sortBy: 'amount',
        descending: true,
        limit: ROWS.auction,
        empty: t`这一天没有竞价数据`,
        columns: [
          { key: 'name', label: t`名称`, item: 'symbol' },
          { key: 'price', label: t`竞价价`, format: 'price', signed: false },
          { key: 'changePercent', label: t`竞价涨幅`, format: 'percent', item: 'centerBar' },
          { key: 'amount', label: t`竞价金额`, format: 'cnAmount', signed: false },
          { key: 'lateAmount', label: t`09:20 后新增`, format: 'cnAmount', signed: false },
          { key: 'volume', label: t`竞价量`, format: 'cnAmount', signed: false },
        ],
      },
      note(
        'note',
        t`竞价的数公开接口只在 09:15–09:25 给，所以是本机服务在这段时间每分钟存的全市场快照，取最后一份；服务没开着的日子没有数据，写原因、不补。「09:20 后新增」是最后一份比 09:20 那份多出的金额（09:20 之后不能撤单）。未匹配量与竞价评分这一版没有。`,
      ),
    ],
  }
}
