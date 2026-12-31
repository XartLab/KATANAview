// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// A 股盘前与场外的内置工具（#2166，跟踪票 #2164）：隔夜外盘、全球指数、期货涨幅、期指持仓、公告与增减持、集合竞价。
// 数来自本机服务的标准数据集（市场包 wire/cn/premarket.ts），连上「A 股公开数据」或任何提供同名数据集的源就能用。
// 表达照 TradingView 的 Watchlist 表（名称、最新、涨跌幅、时刻几列，涨跌上色）；取不到的一格写「—」，不写 0（format.ts）。
// query 取的表里，单位是 % 的列已经换成小数（functions.ts），所以这里的百分比列一律按小数写。

/** 看板里各表显示几行：待定（测量票 #1969），同 ashare-tools.ts 的 BOARD_ROWS 按一屏放得下的行数估；定了以后跟着改。 */
const ROWS = { announcements: 90 } as const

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
      t`报价时刻由上游给出，各市场收盘时间不同；上游没给时刻的、或这一项取不到的写「—」。期货涨跌幅对昨结算（上游未说明昨结算口径）。数据：腾讯行情与新浪行情公开网页接口（非官方）。`,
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
      t`缺报价时刻或缺指数的写「—」。已收盘市场的时刻是收盘时刻。数据：腾讯行情与新浪行情公开网页接口（非官方）。`,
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
      t`主连是新浪的连续合约（品种代码加 0）。今日涨幅对昨结算；3 日、7 日是最新价对前 3 个、前 7 个已收盘交易日的收盘价，日线取不到的品种这两列是「—」，排在最后。品种为我们自列的主要品种。数据：新浪财经公开网页接口（非官方）。`,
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
        t`多头、空头 = 持买单量、持卖单量前 20 名合计；各排名独立，同名次不一定是同一家。跟联动组交易日，未选取最近已出文件日；当天文件收盘后才有，没出写原因。数据来自中金所网站每日的会员持仓 CSV。`,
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
        t`未选交易日为最近一次收盘（15:00）以来披露的，选了为当天。列最新 90 条，总数见上方读数。「增减持」= 股权变动类公告中标题含增持、减持的。数据来自巨潮资讯的公开网页接口。`,
      ),
    ],
  }
}

/**
 * 集合竞价（#2666）：一个 AuctionDesk 件（竞价对照卡、层级 / 盘面 / 板块药丸、自选置顶、竞价榜与走势大图，auction-catalog.tsx），
 * 交易日绑联动组的 /tradeDate；药丸与置顶存在 dataModel 的 params 里（默认自选置顶）。
 */
export const cnAuction = (): AnalysisDefinition => ({
  title: t`竞价`,
  dataModel: { params: { tiers: [], sides: [], boards: [], pin: true } },
  components: [
    { id: 'root', component: 'Column', children: ['desk', 'note'] },
    {
      id: 'desk',
      component: 'AuctionDesk',
      rows: query('cn.auction', DATE),
      date: { '@path': '/tradeDate' },
      watchlist: { '@path': '/watchlist' },
      params: { '@path': '/params' },
    },
    note(
      'note',
      t`竞价数由本机服务 09:15–09:25 每分钟存一份，服务没开的日子没有。题材取上一交易日涨停原因；开盘到收盘、全天、次日取本机日线，收盘前按现价。`,
    ),
  ],
})
