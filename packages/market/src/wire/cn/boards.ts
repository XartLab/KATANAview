// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { additive, type DatasetDefinition, type DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股板块行情与涨跌分布的标准数据集（#629，跟踪票 #626）。字段与单位只在这里定义，哪个连接能提供就在能力声明里写上。
// 板块的列照 stock-sdk 的 IndustryBoard（chengzuopeng/stock-sdk 2.4.6，src/providers/eastmoney/boardCommon.ts 的 fetchBoardList，
// ISC，2026-10-26 读），名字改成我们的叫法；涨跌分布的分档照 #447 调研笔记第 3 节（getTopicZDFenBu）。名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const CNY = 'CNY'
const PERCENT = '%'

/** 板块类型：概念（东方财富 m:90 t:3）或行业（m:90 t:2）。 */
export const CN_BOARD_TYPES = ['concept', 'industry'] as const
export type CnBoardType = (typeof CN_BOARD_TYPES)[number]

/** date：往日的行情只有本机服务存过档的才有（上游只给当天）；不写是此刻。 */
export const cnBoardsParams = z.object({ type: z.enum(CN_BOARD_TYPES), date: cnTradeDateParams.shape.date }).strict()
export type CnBoardsParams = z.infer<typeof cnBoardsParams>

/** 板块行情：一个板块一行，按涨跌幅从高到低，rank 从 1 起。板块指数是点数，没有单位。 */
export const CN_BOARDS: DatasetDefinition<typeof cnBoardsParams> = {
  id: 'cn.boards',
  name: 'Sector boards',
  shape: 'table',
  params: cnBoardsParams,
  fields: [
    field('rank', 'Rank', 'number', 'value'),
    /** 上游的板块代码（BK0475）。板块不是能下单的品种，不换成 ref。 */
    field('code', 'Code', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('price', 'Index', 'number', 'value'),
    field('change', 'Change pts', 'number', 'value'),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('marketCap', 'Market cap', 'number', 'value', CNY),
    field('turnoverRate', 'Turnover rate', 'number', 'percent', PERCENT),
    field('rising', 'Rising', 'number', 'value'),
    field('falling', 'Falling', 'number', 'value'),
    /** 领涨股的名字（上游只给名字，没有代码）。 */
    field('leader', 'Leader', 'text', 'label'),
    field('leaderChangePercent', 'Leader change', 'number', 'percent', PERCENT),
    /**
     * 点这一行写进联动组的板块（#2692）：一般是名字（别的工具按名字筛）；上游有不止一个板块叫这个名字时（概念「跨境电商」BK1115 与行业 BK1547）是代码，
     * 「板块成分」才认得出点的是哪一个。
     */
    field('sectorKey', 'Sector key', 'text', 'category'),
  ],
}

/**
 * 涨跌分布：只有一行，是那个交易日此刻的全市场分布。上游只有当天，不认日期参数（#447 调研笔记第 3 节），所以日期只能是今天。
 * 十一档是常见的涨跌分布图的分法：涨停、涨 7% 以上未封、5–7%、3–5%、0–3%、平盘，跌的一侧对称。
 * 上涨 / 平 / 下跌家数是另一口径（沪深京三个综指的成分家数之和），跟分布的合计不同，两边各自原样给，不互相凑。
 */
export const CN_BREADTH: DatasetDefinition = {
  id: 'cn.breadth',
  name: 'Market breadth',
  shape: 'series',
  params: cnTradeDateParams,
  fields: [
    field('date', 'Date', 'text', 'key'),
    field('limitUp', 'Limit up', 'number', 'value'),
    field('upOver7', 'Up >7%', 'number', 'value'),
    field('up5To7', 'Up 5–7%', 'number', 'value'),
    field('up3To5', 'Up 3–5%', 'number', 'value'),
    field('up0To3', 'Up 0–3%', 'number', 'value'),
    field('flat', 'Flat', 'number', 'value'),
    field('down0To3', 'Down 0–3%', 'number', 'value'),
    field('down3To5', 'Down 3–5%', 'number', 'value'),
    field('down5To7', 'Down 5–7%', 'number', 'value'),
    field('downOver7', 'Down >7%', 'number', 'value'),
    field('limitDown', 'Limit down', 'number', 'value'),
    field('rising', 'Rising', 'number', 'value'),
    field('unchanged', 'Unchanged', 'number', 'value'),
    field('falling', 'Falling', 'number', 'value'),
    additive(field('amount', 'Turnover value', 'number', 'value', CNY)),
  ],
}

/** 涨跌分布的十一档，按 CN_BREADTH 的列序。 */
export const CN_BREADTH_BINS = [
  'limitUp',
  'upOver7',
  'up5To7',
  'up3To5',
  'up0To3',
  'flat',
  'down0To3',
  'down3To5',
  'down5To7',
  'downOver7',
  'limitDown',
] as const
export type CnBreadthBin = (typeof CN_BREADTH_BINS)[number]
