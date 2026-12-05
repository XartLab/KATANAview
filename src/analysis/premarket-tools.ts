// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { auctionCountSteps, auctionDerivedSteps, auctionFilterSteps } from './auction-steps'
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
        { key: 'changePercent', label: t`涨跌幅`, format: 'percent', item: 'centerBar' },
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
export const cnAnnouncements = (): AnalysisDefinition => ({
  title: t`公告与增减持`,
  dataModel: { params: { kind: 'all' } },
  components: [
    { id: 'root', component: 'Column', children: ['kind', 'table', 'note'] },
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
      rows: query('cn.announcements', { ...DATE, kind: { '@path': '/params/kind' } }),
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
      t`没选交易日时是最近一次收盘（15:00）以来披露的，选了交易日是那一天披露的。「全部公告」只取最新的 90 条；「增减持」取股权变动类公告再按标题里的增持、减持筛。标题是上市公司写的原文。数据来自巨潮资讯的公开网页接口。`,
    ),
  ],
})

/**
 * 「今日重要提醒」的四类，按标题关键字归（#2474）：cn.announcements 的 category 是巨潮的类别码原文（如 01010503||010112），
 * 分不出监管、停牌、复牌，所以看标题。关键字是按巨潮公告标题的常见写法定的，没有逐条核对（待核对）；
 * 一条只归一类，按这里的次序取第一个对上的：「异常波动暨停牌」归监管，「停牌进展暨复牌」归复牌。归不进任何一类的公告不进这个工具。
 * 停牌另有一份排除词：标题写「不停牌」「无需停牌」「不申请停牌」的说的是没有停牌，不归进停牌（也不归别的类，除非对上别的关键字）。
 */
/* oxlint-disable katana-i18n/no-cjk-literal -- 关键字是拿来对公告标题（上游数据）的，不是界面文案 */
const REMINDER_KINDS = [
  { id: 'regulatory', words: ['异常波动', '问询函', '关注函', '监管'] },
  { id: 'resume', words: ['复牌'] },
  { id: 'suspend', words: ['停牌'], not: ['不停牌', '无需停牌', '不申请停牌'] },
  { id: 'holdings', words: ['增持', '减持'] },
] as const
/* oxlint-enable katana-i18n/no-cjk-literal */

const has = (word: string) => `indexof(datum.t, ${JSON.stringify(word)}) >= 0`
/**
 * 归类的三步（给 transform）：标题取成 t（空的当空串）→ 每个带排除词的类先算一列「说的是没有」→ 按 REMINDER_KINDS 的次序取第一个对上的类，
 * 都对不上是 null。拆成几步是因为一条表达式最长 500 个字符（definition.ts 的 MAX_EXPRESSION_CHARS）。
 */
export const reminderKindSteps = () => [
  { calculate: "datum.title || ''", as: 't' },
  ...REMINDER_KINDS.flatMap((kind) =>
    'not' in kind ? [{ calculate: kind.not.map(has).join(' || '), as: `${kind.id}Denied` }] : [],
  ),
  {
    calculate: `${REMINDER_KINDS.map((kind) => {
      const hit = `(${kind.words.map(has).join(' || ')})`
      return `${hit}${'not' in kind ? ` && !datum.${kind.id}Denied` : ''} ? '${kind.id}' : `
    }).join('')}null`,
    as: 'kind',
  },
]

/**
 * 今日重要提醒：公告里的监管 / 异常波动、停牌、复牌、增减持（功能参照复盘吧「今日重要提醒」，2026-11-30 读，页面当时是空的、只读到结构）。
 * 药丸是多选（不选是全部），值放在 /params 下（决策记录 0039：点一行换了联动品种、面板重建时选中的还在）；
 * 三个读数与表是同一份「按药丸筛过的行」，药丸上的条数是不筛的各类条数。
 */
export const cnReminders = (): AnalysisDefinition => {
  const classified = transform(query('cn.announcements', { ...DATE, kind: 'all' }), [
    ...reminderKindSteps(),
    { filter: 'datum.kind !== null' },
  ])
  const picked = transform(classified, [{ filter: 'length(kinds) === 0 || indexof(kinds, datum.kind) >= 0' }], {
    kinds: { '@path': '/params/kinds' },
  })
  const total = (op: 'count' | 'distinct', column?: string) =>
    field(transform(picked, [{ aggregate: [{ op, ...(column ? { field: column } : {}), as: 'n' }] }]), 'n')
  const ids = REMINDER_KINDS.map(({ id }) => id)
  return {
    title: t`今日重要提醒`,
    dataModel: { params: { kinds: [] } },
    components: [
      { id: 'root', component: 'Column', children: ['stats', 'kinds', 'table', 'note'] },
      { id: 'stats', component: 'Row', children: ['count', 'categories', 'symbols'] },
      {
        id: 'count',
        component: 'Readout',
        label: t`重要提醒`,
        value: total('count'),
        format: 'number',
        digits: 0,
        size: 'lg',
      },
      {
        id: 'categories',
        component: 'Readout',
        label: t`涉及类别`,
        value: total('distinct', 'kind'),
        format: 'number',
        digits: 0,
      },
      {
        id: 'symbols',
        component: 'Readout',
        label: t`关联证券`,
        value: total('distinct', 'symbol'),
        format: 'number',
        digits: 0,
      },
      {
        id: 'kinds',
        component: 'FilterPills',
        label: t`类别`,
        value: { '@path': '/params/kinds' },
        multiple: true,
        counts: transform(classified, [
          ...ids.map((id) => ({ calculate: `datum.kind === '${id}' ? 1 : 0`, as: id })),
          { aggregate: ids.map((id) => ({ op: 'sum', field: id, as: id })) },
        ]),
        options: [
          { value: 'regulatory', label: t`监管 / 异常波动` },
          { value: 'suspend', label: t`停牌` },
          { value: 'resume', label: t`复牌` },
          { value: 'holdings', label: t`增减持` },
        ],
      },
      {
        id: 'table',
        component: 'Table',
        rows: picked,
        link: 'symbol',
        sortBy: 'time',
        descending: true,
        limit: ROWS.announcements,
        empty: t`这段时间没有重要提醒`,
        columns: [
          { key: 'time', label: t`时间`, format: 'datetime' },
          { key: 'name', label: t`公司`, format: 'text' },
          {
            key: 'kind',
            label: t`类别`,
            format: 'text',
            map: {
              regulatory: t`监管 / 异常波动`,
              suspend: t`停牌`,
              resume: t`复牌`,
              holdings: t`增减持`,
            },
          },
          { key: 'title', label: t`公告`, format: 'text' },
        ],
      },
      note(
        'note',
        t`只列公告标题里写着异常波动、问询函、关注函、监管、停牌、复牌、增持、减持的，一条只归一类，其余公告在「公告与增减持」里；归类是按标题的常见写法定的，不是上游的分类，会有漏的和错的。没选交易日时是最近一次收盘（15:00）以来披露的，只取最新的 90 条公告来挑。数据来自巨潮资讯的公开网页接口。`,
      ),
    ],
  }
}

/** 竞价走势的格名（steps 列的 map：下标 → 名字）：09:15 到 09:25 每分钟一格（cn.auction 的 trail 列，11 格）。 */
const AUCTION_SLOTS = Object.fromEntries(
  Array.from({ length: 11 }, (_, at) => [String(at), `09:${String(15 + at).padStart(2, '0')}`]),
)

/**
 * 集合竞价（#2166，#2666 加深）：上面几个读数与自选置顶开关，下面三排带家数的筛选药丸（层级、盘面、板块，点即筛），
 * 再下面是明细榜：按竞价金额排，开着置顶时自选在最上面；竞价走势列点开看大图。
 * 层级、筛选、置顶的表达式在 auction-steps.ts（单测在 auction-steps.test.ts）。
 */
export const cnAuction = (): AnalysisDefinition => {
  const derived = transform(query('cn.auction', DATE), auctionDerivedSteps(), {
    watchlist: { '@path': '/watchlist' },
    pin: { '@path': '/params/pin' },
  })
  const picked = transform(derived, auctionFilterSteps(), {
    tiers: { '@path': '/params/tiers' },
    tape: { '@path': '/params/tape' },
    boards: { '@path': '/params/boards' },
  })
  const counts = transform(derived, auctionCountSteps())
  const total = transform(derived, [
    {
      aggregate: [
        { op: 'count', as: 'count' },
        { op: 'sum', field: 'amount', as: 'amount' },
      ],
    },
  ])
  const side = (filter: string) => transform(derived, [{ filter }, { aggregate: [{ op: 'count', as: 'count' }] }])
  const pills = (id: string, label: string, options: { value: string; label: string }[], multiple = true) => ({
    id,
    component: 'FilterPills',
    label,
    value: { '@path': `/params/${id}` },
    multiple,
    counts,
    options,
  })
  return {
    title: t`竞价`,
    // 置顶用到自选，给默认值：自选是空的照样出榜（tools.ts 的 optionalKeys）。
    dataModel: { watchlist: [], params: { tiers: [], tape: [], boards: [], pin: ['on'] } },
    components: [
      { id: 'root', component: 'Column', children: ['stats', 'tiers', 'tape', 'boards', 'table', 'note'] },
      { id: 'stats', component: 'Row', children: ['amount', 'up', 'down', 'pin'] },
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
      pills('pin', t`自选置顶`, [{ value: 'on', label: t`自选置顶` }], false),
      pills('tiers', t`层级`, [
        { value: 'prev', label: t`昨日涨停` },
        { value: 'first', label: t`首板` },
        { value: 'p1', label: t`一进二` },
        { value: 'p2', label: t`二进三` },
        { value: 'p3', label: t`三进四` },
        { value: 'p4', label: t`四进五+` },
      ]),
      pills(
        'tape',
        t`盘面`,
        [
          { value: 'limit', label: t`竞价涨停` },
          { value: 'red', label: t`红盘` },
          { value: 'green', label: t`绿盘` },
          { value: 'gt3', label: t`涨幅 >3%` },
          { value: 'gt5', label: t`涨幅 >5%` },
        ],
        false,
      ),
      pills('boards', t`板块`, [
        { value: 'main', label: t`主板` },
        { value: 'chinext', label: t`创业板` },
        { value: 'star', label: t`科创板` },
        { value: 'bse', label: t`北交所` },
      ]),
      {
        id: 'table',
        component: 'Table',
        rows: picked,
        link: 'symbol',
        sortBy: 'order',
        descending: true,
        limit: ROWS.auction,
        empty: t`这一天没有竞价数据，或筛完一只不剩`,
        columns: [
          { key: 'watch', label: '★', format: 'text' },
          { key: 'name', label: t`名称`, item: 'symbol', pin: true },
          { key: 'symbol', label: t`板块`, item: 'board', nameKey: 'name' },
          {
            key: 'tierTag',
            label: t`层级`,
            item: 'badge',
            map: { p1: t`一进二`, p2: t`二进三`, p3: t`三进四`, p4: t`四进五+` },
            tones: { p1: 'warn', p2: 'warn', p3: 'warn', p4: 'warn' },
          },
          { key: 'limitTag', label: t`竞价`, item: 'limitStatus' },
          { key: 'trail', label: t`竞价走势`, item: 'steps', map: AUCTION_SLOTS, pin: true },
          { key: 'changePercent', label: t`竞价涨幅`, format: 'percent', item: 'centerBar', pin: true },
          { key: 'price', label: t`竞价价`, format: 'price', signed: false },
          { key: 'amount', label: t`竞价金额`, format: 'cnAmount', signed: false },
          { key: 'lateAmount', label: t`09:20 后新增`, format: 'cnAmount', signed: false },
          { key: 'fromOpen', label: t`开盘买→收盘`, format: 'percent' },
          { key: 'dayChange', label: t`当日`, format: 'percent' },
          { key: 'nextChange', label: t`次日`, format: 'percent' },
          { key: 'themes', label: t`题材`, format: 'text' },
        ],
      },
      note(
        'note',
        t`竞价的数公开接口只在 09:15–09:25 给，所以是本机服务在这段时间每分钟存的全市场快照，取最后一份；服务没开着的日子没有数据，写原因、不补。走势里断开的是那一分钟没存到快照，不插值。「09:20 后新增」是最后一份比 09:20 那份多出的金额（09:20 之后不能撤单）。层级按昨日涨停池的连板数（首板是昨日没涨停的）；竞价涨停按规则表的涨停价判。题材是上一个交易日的涨停原因（同花顺），只有昨日涨停的票有。「开盘买到收盘」「当日」「次日」是事后对照、不是预测，取自本机的全市场日线存档：今天的是现价、次日写「—」，存档里没有那天的也写「—」。未匹配量上游没有；竞价评分这一版不做。`,
      ),
    ],
  }
}
