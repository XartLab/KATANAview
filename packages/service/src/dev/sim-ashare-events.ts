// SPDX-License-Identifier: AGPL-3.0-only
import { eventWindow, windowWeeks } from '@katanaview/market/cn-events'
import { SIM_EX_RIGHTS_DATE, SIM_INSTRUMENTS } from '@katanaview/market/sim'
import { previousTradingDay } from '@katanaview/market/rules'
import { CN_EVENTS, type RawCnEvent } from '@katanaview/market/wire/cn/events'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { eventRows } from '../exchanges/ashare/events.ts'

// 模拟 A 股事件日历：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。归一与分档跟真实源一样交给 data-engine。
// 事件按锚定日那两周的交易日排（本周第几个交易日、下周第几个交易日），同一锚定日取两次逐项相等。故意放进的情形：
// 跨周（本周六的解禁顺延到下周一）、同一只票同一天几件事（科创板那只解禁加业绩预约）、一只票几类事（ST 那只停牌、复牌、送转），
// 比例缺值的解禁、未定价的新股，以及最坏情况：下周三一天 30 条解禁、超长简称、*ST 前缀。
// 分红送转（#2984）：模拟盘按除权日记送转与红利，所以能交易的模拟品种只给跟模拟价格对得上的方案——深主板（004998）在 SIM_EX_RIGHTS_DATE
// 那次 10 送 3 派 5（价格路径在那天按参考价跳下来，市场包 sim/ashare.ts），日子固定，锚定日那两周盖住它才出现。跟着锚定日走的演示用
// 一只不能交易的代码（605991），ST 那只只给股权登记（除权在窗口外）：不然模拟盘每周都会被记一次价格上没有的分红。

const PROVIDER = 'sim'
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }
const BEIJING = 8 * 3_600_000
const DAY = 86_400_000

export const simCnEventsSpecs = (): DatasetSpec[] => [
  describeDataset(CN_EVENTS, { refresh: { kind: 'interval', seconds: 300 }, origin: ORIGIN }),
]

export const isSimCnEvents = (dataset: string): boolean => dataset === CN_EVENTS.id

const ref = (code: string) => {
  const instrument = SIM_INSTRUMENTS.find((item) => item.code === code)!
  return { symbol: instrument.ref, name: instrument.name ?? code }
}

/* oxlint-disable katana-i18n/no-cjk-literal -- 证券简称、解禁类型、方案、停牌原因是行情数据（模拟源写中文，同模拟品种名），不是界面文案 */
const LONG_NAMES = ['*ST模拟超长简称控股集团股份', '模拟解禁科技', 'ST模拟退整理', '模拟新材料股份有限公司二期']

function rawEvents(anchor: string): RawCnEvent[] {
  const { thisWeek, nextWeek } = windowWeeks(anchor)
  // 哪一周少开几天（长假）时取最后一个交易日，不越界。
  const day = (week: string[], index: number) => week[Math.min(index, week.length - 1)] ?? week[0]
  const monday = eventWindow(anchor).from
  const saturday = new Date(Date.parse(`${monday}T00:00:00Z`) + 5 * DAY).toISOString().slice(0, 10)
  const sh = ref('605990')
  const sz = ref('004998')
  const gem = ref('309790')
  const star = ref('689990')
  const bse = ref('920999')
  const st = ref('004997')
  const demoDividend = { symbol: '605991.XSHG', name: '模拟分红股份' }
  const unlock = (
    who: { symbol: string; name: string },
    date: string,
    shares: number,
    price: number,
    ratio: number | null,
    detail: string,
  ): RawCnEvent => ({
    kind: 'unlock',
    ...who,
    date,
    shares,
    value: Math.round(shares * price),
    unit: 'CNY',
    ratio,
    detail,
    source: PROVIDER,
  })
  const events: RawCnEvent[] = [
    unlock(star, day(thisWeek, 1), 44_448_617, 52.01, 0.5685, '首发原股东限售股份'),
    unlock(gem, day(thisWeek, 1), 1_600_400, 32.15, 0.0812, '首发战略配售股份'),
    unlock(sz, saturday, 8_000_000, 12.4, 0.031, '股权激励限售股份'),
    unlock(sh, day(nextWeek, 0), 120_000_000, 18.6, null, '定向增发机构配售股份'),
    { kind: 'earnings', ...star, date: day(thisWeek, 1), period: '2026-12-31', source: PROVIDER },
    { kind: 'earnings', ...sz, date: saturday, period: '2026-12-31', source: PROVIDER },
    { kind: 'earnings', ...bse, date: day(thisWeek, 3), period: '2026-12-31', source: PROVIDER },
    {
      kind: 'ipoApply',
      symbol: '301999.XSHE',
      name: '模拟新股',
      date: day(thisWeek, 2),
      value: 23.5,
      unit: 'CNY',
      source: PROVIDER,
    },
    {
      kind: 'ipoBallot',
      symbol: '301999.XSHE',
      name: '模拟新股',
      date: day(thisWeek, 4),
      value: 23.5,
      unit: 'CNY',
      source: PROVIDER,
    },
    {
      kind: 'ipoListing',
      symbol: '301999.XSHE',
      name: '模拟新股',
      date: day(nextWeek, 3),
      value: 23.5,
      unit: 'CNY',
      source: PROVIDER,
    },
    {
      kind: 'ipoApply',
      symbol: '688999.XSHG',
      name: '模拟科创新股',
      date: day(nextWeek, 1),
      value: null,
      unit: 'CNY',
      source: PROVIDER,
    },
    {
      kind: 'dividendRecord',
      ...demoDividend,
      date: day(thisWeek, 2),
      value: 3.2,
      unit: 'CNY',
      detail: '10派3.20元(含税)',
      source: PROVIDER,
    },
    {
      kind: 'dividendEx',
      ...demoDividend,
      date: day(thisWeek, 3),
      value: 3.2,
      unit: 'CNY',
      detail: '10派3.20元(含税)',
      source: PROVIDER,
    },
    {
      kind: 'dividendRecord',
      ...st,
      date: day(nextWeek, 1),
      value: null,
      unit: 'CNY',
      bonus: 4,
      detail: '10转4股',
      source: PROVIDER,
    },
    // 跟模拟价格对得上的那一次（日子固定）
    {
      kind: 'dividendRecord',
      ...sz,
      date: previousTradingDay(SIM_EX_RIGHTS_DATE, 'cn'),
      value: 5,
      unit: 'CNY',
      bonus: 3,
      detail: '10送3股派5元(含税)',
      source: PROVIDER,
    },
    {
      kind: 'dividendEx',
      ...sz,
      date: SIM_EX_RIGHTS_DATE,
      value: 5,
      unit: 'CNY',
      bonus: 3,
      detail: '10送3股派5元(含税)',
      source: PROVIDER,
    },
    { kind: 'suspend', ...st, date: day(thisWeek, 0), detail: '拟筹划重大资产重组', source: PROVIDER },
    { kind: 'resume', ...st, date: day(thisWeek, 3), detail: '拟筹划重大资产重组', source: PROVIDER },
  ]
  // 最坏情况：下周三一天 30 条解禁（真实的解禁高峰一天能有几十条），比例从小到大、有一条缺值，名字里有超长简称与 *ST。
  const busy = day(nextWeek, 2)
  for (let i = 0; i < 30; i += 1) {
    const code = String(688_100 + i)
    events.push(
      unlock(
        { symbol: `${code}.XSHG`, name: `${LONG_NAMES[i % LONG_NAMES.length]}${i + 1}` },
        busy,
        (i + 1) * 1_250_000,
        8 + i * 1.7,
        i === 7 ? null : Math.round(((i + 1) / 30) ** 2 * 10_000) / 10_000,
        i % 2 === 0 ? '首发原股东限售股份' : '首发战略配售股份',
      ),
    )
  }
  return events
}
/* oxlint-enable katana-i18n/no-cjk-literal */

/** 取模拟事件日历；锚定日不写是北京时间今天，参数不对抛 invalid_request。 */
export async function querySimCnEvents(
  clock: { now(): number },
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  if (dataset !== CN_EVENTS.id) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = CN_EVENTS.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const anchor = parsed.data.date ?? new Date(now + BEIJING).toISOString().slice(0, 10)
  const rows = eventRows(rawEvents(anchor), anchor)
  return { dataset, asOf: now, availableAt: now, source: { provider: PROVIDER, fallback: false }, rows }
}
