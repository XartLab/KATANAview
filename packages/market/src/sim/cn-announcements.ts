// SPDX-License-Identifier: AGPL-3.0-only
import {
  ANNOUNCEMENT_MAX_PAGES,
  ANNOUNCEMENT_PAGE_SIZE,
  announcementWindow,
  classifyAnnouncement,
  mergeAnnouncementDays,
  scanAnnouncements,
} from '../cn-announcements'
import { isTradingDay } from '../rules'
import type { CnAnnouncementsCoverage } from '../wire/cn/premarket'
import type { DatasetRow, DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟的上市公司公告 cn.announcements（#2745）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。跟本机服务的巨潮连接器走市场包同一份
// 归类、时间段与翻页判定（cn-announcements.ts），只是「上游」是这里按日子造的一串公告：同一时刻取两次逐项相等。
// 形状照 2026-12-21、12-22 读到的巨潮全量：每天一大块只写日子的（00:00），加白天、晚上带时刻的。
// 回放照时点：只给时刻不晚于此刻的（回放时钟拨到哪就只看得到那之前披露的）。
// 故意放进的最坏情况：*ST 名字、超长简称（基金联接）、超长标题、中介的配套文件、审核问询函 / 最近五年这类不该进提醒的、同一刻一大块；
// 每月最后一个交易日是「披露高峰」（模拟年报截止日那种一天几千条），当天的条数超过页数上限，取数照实写没查完。

/* oxlint-disable katana-i18n/no-cjk-literal -- 公告标题与简称是披露数据（真实源给中文原文，模拟源同样写中文），不是界面文案 */
const NAMES: Record<string, string> = {
  '605990.XSHG': '模拟沪主板',
  '004998.XSHE': '模拟深主板',
  '309790.XSHE': '模拟创业板',
  '689990.XSHG': '模拟科创板',
  '920999.BJSE': '模拟北交所',
  // 上游的简称比品种表新：风险警示升级成 *ST 后公告里先改了名。
  '004997.XSHE': '*ST模拟主板',
  // 认不出交易所的代码（基金、B 股）原样留 6 位，简称很长。
  '159999': '模拟中证全指半导体产品与设备交易型开放式指数证券投资基金发起式联接基金',
}

/** 每天都有的重要提醒：[代码, 标题, 北京时间几点几分（null 是只写日子的 00:00）]。标题照真实标题的写法，前面加【模拟】。 */
const DAILY: readonly [string, string, string | null][] = [
  ['689990.XSHG', '【模拟】关于股票交易严重异常波动的公告', '16:10'],
  ['004998.XSHE', '【模拟】股票交易异常波动公告', '16:32'],
  ['309790.XSHE', '【模拟】关于公司股票交易风险提示性公告', null],
  ['605990.XSHG', '【模拟】关于股票交易异常波动的公告', '19:05'],
  ['004997.XSHE', '【模拟】关于公司股票被叠加实施退市风险警示的提示性公告', '18:20'],
  ['004997.XSHE', '【模拟】关于公司股票存在可能因股价低于面值被终止上市的第八次风险提示公告', null],
  ['920999.BJSE', '【模拟】关于收到中国证券监督管理委员会立案告知书的公告', '20:30'],
  ['004998.XSHE', '【模拟】关于收到证监局警示函的公告', null],
  ['689990.XSHG', '【模拟】关于上海证券交易所监管问询函的回复公告', '17:45'],
  ['689990.XSHG', '【模拟】会计师事务所关于上海证券交易所监管问询函的回复', '17:45'],
  ['689990.XSHG', '【模拟】律师事务所关于监管问询函的专项核查意见', '17:45'],
  ['605990.XSHG', '【模拟】股票停牌一个交易日公告', '11:35'],
  ['309790.XSHE', '【模拟】关于筹划重大资产重组的停牌公告', null],
  ['004998.XSHE', '【模拟】关于股票复牌暨风险提示的公告', '08:05'],
  ['920999.BJSE', '【模拟】关于股票交易停牌核查结果暨复牌的风险提示公告', '21:50'],
  ['309790.XSHE', '【模拟】关于申请撤销其他风险警示的公告', '18:05'],
  ['605990.XSHG', '【模拟】关于控股股东增持公司股份计划实施完毕的公告', '15:30'],
  ['689990.XSHG', '【模拟】持股 5%以上股东减持股份结果公告', null],
  ['309790.XSHE', '【模拟】关于董事、高级管理人员减持股份计划的预披露公告', '18:42'],
  ['159999', '【模拟】关于基金管理人增持本基金份额的公告', '17:05'],
  [
    '920999.BJSE',
    '【模拟】关于控股股东暨实际控制人、董事长、总经理之一致行动人增持公司股份计划实施进展暨合计持股比例触及1%的整数倍并取得股票增持专项贷款承诺函的提示性公告',
    '19:48',
  ],
  ['004997.XSHE', '【模拟】关于控股股东自愿承诺不减持公司股份的公告', null],
]

/** 不该进提醒的（归 other）：审核问询函、最近五年、监管协议、停牌前一个交易日。 */
const TRAPS: readonly [string, string][] = [
  ['689990.XSHG', '【模拟】关于向特定对象发行股票申请文件的审核问询函的回复'],
  ['605990.XSHG', '【模拟】关于最近五年被证券监管部门和交易所采取监管措施或处罚及整改情况的公告'],
  ['004998.XSHE', '【模拟】关于签订募集资金三方监管协议的公告'],
  ['309790.XSHE', '【模拟】关于发行股份购买资产停牌前一个交易日前十大股东持股情况的公告'],
]

const PEAK_HOLDINGS = '【模拟】关于持股 5%以上股东减持股份计划的预披露公告'
const FILLER = [
  '【模拟】关于召开临时股东大会的通知',
  '【模拟】关于回购股份进展的公告',
  '【模拟】关于使用闲置募集资金进行现金管理的进展公告',
  '【模拟】董事会决议公告',
]
/* oxlint-enable katana-i18n/no-cjk-literal */

const BEIJING = 8 * 3_600_000
const DAY = 86_400_000
const CODES = Object.keys(NAMES)
/**
 * 每天的其余公告（归 other）几条：交易日 600 条只写日子的加 200 条带时刻的，非交易日 300 条只写日子的（周五晚上披露的记到周六，同真实）。
 * 周一盘前「上周五 15:00 以来」约 1400 条（47 页），在页数上限以内；高峰日另加 2600 条，当天就超过上限的 3000 条。数是自定的，只为造出两种情况。
 */
const FILL = { dateOnly: 600, timed: 200, holiday: 300, peak: 2600 } as const

const dayStart = (date: string) => Date.parse(`${date}T00:00:00Z`) - BEIJING
const dateOf = (at: number) => new Date(at + BEIJING).toISOString().slice(0, 10)
const at = (date: string, clock: string | null) =>
  dayStart(date) + (clock === null ? 0 : (Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))) * 60_000)

/** 这个月最后一个交易日：模拟的披露高峰。 */
function isPeak(date: string): boolean {
  if (!isTradingDay(date, 'cn')) return false
  for (let next = dayStart(date) + DAY; dateOf(next).slice(0, 7) === date.slice(0, 7); next += DAY)
    if (isTradingDay(dateOf(next), 'cn')) return false
  return true
}

type Row = DatasetRow & { id: string; time: number }

const row = (date: string, n: number, symbol: string, title: string, time: number): Row => ({
  id: `sim-${date}-${n}`,
  time,
  symbol,
  name: NAMES[symbol] ?? symbol,
  title,
  category: '01010503||010112',
  type: classifyAnnouncement(title),
  url: null,
})

/** 一天披露的全部（不管此刻），新的在前；同一刻的按编号排（固定次序，翻页才稳定）。 */
function dayRows(date: string): Row[] {
  const rows: Row[] = []
  let n = 0
  const add = (symbol: string, title: string, time: number) => rows.push(row(date, n++, symbol, title, time))
  for (const [symbol, title, clock] of DAILY) add(symbol, title, at(date, clock))
  TRAPS.forEach(([symbol, title], i) => add(symbol, title, at(date, `${String(16 + i).padStart(2, '0')}:15`)))
  const trading = isTradingDay(date, 'cn')
  const dateOnly = trading ? FILL.dateOnly : FILL.holiday
  for (let i = 0; i < dateOnly; i++) add(CODES[i % CODES.length], FILLER[i % FILLER.length], at(date, null))
  // 高峰日（模拟定期报告截止日）：另加一大块只写日子的，每 5 条里一条是减持预披露，提醒就上了五百条（界面要画得动）。
  if (isPeak(date))
    for (let i = 0; i < FILL.peak; i++)
      add(CODES[i % CODES.length], i % 5 === 0 ? PEAK_HOLDINGS : FILLER[i % FILLER.length], at(date, null))
  // 带时刻的散在 15:00–23:59（收盘后披露的多），一分钟里可能有几条。
  if (trading)
    for (let i = 0; i < FILL.timed; i++)
      add(
        CODES[(i * 3) % CODES.length],
        FILLER[(i + 1) % FILLER.length],
        at(date, null) + (15 * 60 + ((i * 7) % 540)) * 60_000,
      )
  return rows.sort((a, b) => b.time - a.time || a.id.localeCompare(b.id))
}

const HOLDINGS_TITLE = /增持|减持/

/** 取一张模拟的公告表：时间段同本机服务（announcementWindow），照页翻，表头带 coverage。 */
export async function simAnnouncements(now: number, kind: string, requested?: string): Promise<DatasetTable> {
  const window = announcementWindow(now, requested)
  if (window === null)
    throw new WireError('source_error', `${requested} 还没到，没有这一天的公告`, {
      code: 'not_ready',
      text: `${requested} 还没到`,
    })
  const days = await Promise.all(
    window.dates.map((date) => {
      // 照时点：此刻以后才披露的不给（回放时钟拨回去就看不到）。
      const upstream = dayRows(date).filter((item) => item.time <= now)
      const size = ANNOUNCEMENT_PAGE_SIZE
      return scanAnnouncements(
        async (page) => ({
          rows: upstream.slice((page - 1) * size, page * size),
          hasMore: page * size < upstream.length,
          total: upstream.length,
        }),
        window.from,
        ANNOUNCEMENT_MAX_PAGES,
      )
    }),
  )
  const { rows: all, coverage } = mergeAnnouncementDays(window, now, days)
  const rows = all.filter(
    (row) => kind === 'all' || (kind === 'reminders' ? row.type !== 'other' : HOLDINGS_TITLE.test(String(row.title))),
  )
  const table: DatasetTable & { coverage: CnAnnouncementsCoverage } = {
    dataset: 'cn.announcements',
    asOf: Math.min(now, rows[0]?.time ?? now),
    availableAt: now,
    source: {
      provider: 'sim',
      fallback: false,
      ...(coverage.complete
        ? {}
        : { incomplete: `Stopped at the page limit; checked back to ${new Date(coverage.reached).toISOString()}` }),
    },
    coverage,
    rows,
  }
  return table
}
