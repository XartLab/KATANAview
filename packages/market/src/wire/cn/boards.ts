// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { additive, type DatasetDefinition, type DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股板块行情与涨跌分布的标准数据集（#629，跟踪票 #626）。字段与单位只在这里定义，哪个连接能提供就在能力声明里写上。
// 板块的列照腾讯行情中心的板块排行（2026-12-26 从本机读）；涨跌分布的分档照 #447 调研笔记第 3 节（getTopicZDFenBu）。名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const CNY = 'CNY'
const PERCENT = '%'

/** 板块类型：概念（不含昨日涨停、指数成分这类不是题材的，见 cn-label-boards.ts）或行业（申万二级）。 */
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
    /** 上游的板块代码（腾讯的 pt01801125）。板块不是能下单的品种，不换成 ref。 */
    field('code', 'Code', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('price', 'Index', 'number', 'value'),
    field('change', 'Change pts', 'number', 'value'),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('marketCap', 'Market cap', 'number', 'value', CNY),
    field('turnoverRate', 'Turnover rate', 'number', 'percent', PERCENT),
    field('rising', 'Rising', 'number', 'value'),
    /** 成分股只数（停牌、平盘的也算）。上游没有下跌家数。 */
    field('members', 'Members', 'number', 'value'),
    field('leader', 'Leader', 'text', 'label'),
    field('leaderSymbol', 'Leader symbol', 'text', 'category'),
    field('leaderChangePercent', 'Leader change', 'number', 'percent', PERCENT),
  ],
}

/**
 * 涨跌分布：只有一行，是那个交易日此刻的全市场分布。上游只有当天，不认日期参数（#447 调研笔记第 3 节），所以日期只能是今天。
 * 十一档是常见的涨跌分布图的分法：涨停、涨 7% 以上未封、5–7%、3–5%、0–3%、平盘，跌的一侧对称。
 * 上涨 / 平 / 下跌家数由十一档加出来（rising = 涨停到 0–3% 五档，unchanged = flat，falling = 跌停到 0–3% 五档），跟分布的合计是一个数；
 * 上游的分布不含北交所。早先存档里写的是三个综指的成分只数（含北交所，多两百多只），读存档时按十一档重算，盘中盘后同一天只有一个数。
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
