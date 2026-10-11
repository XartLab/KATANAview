import { describe, expect, it } from 'vite-plus/test'
import type { LedgerAction, LedgerResult } from '../../ledger/actions'
import type { JournalRow } from '../../ledger/journal'
import { D } from '../../ledger/num'
import {
  annualDaysOf,
  codeOf,
  DEFAULT_SORT,
  exchangeOf,
  filterOf,
  formatAmount,
  formatDateTime,
  formatDuration,
  formatPnl,
  formatRatio,
  fromDateTimeInput,
  NEW_ACCOUNT,
  orderDirection,
  orderPrice,
  performanceBars,
  pickStats,
  planExecution,
  pnlClass,
  runExecution,
  sortRows,
  toDateTimeInput,
  type ExecutionForm,
} from './journal-view'

const row = (key: string, openTime: number | null, closeTime: number, pnl: string | null): JournalRow => ({
  key,
  accountId: 'a',
  instrument: 'BTC@x',
  closeId: key,
  openId: null,
  direction: 'long',
  qty: '1',
  openPrice: null,
  closePrice: '1',
  openTime,
  closeTime,
  ticks: null,
  pnl,
  pnlCurrency: 'USDT',
  fees: [],
  flags: [],
  note: '',
  playbookId: null,
  notional: '0',
  notionalCurrency: 'USDT',
})

const form = (over: Partial<ExecutionForm> = {}): ExecutionForm => ({
  account: 'acc1',
  newAccountName: '',
  newAccountCurrency: '',
  instrument: 'BTCUSDT@binance',
  kind: 'spot',
  base: '',
  quote: '',
  tickSize: '',
  contractSize: '',
  qtyStep: '',
  time: '2026-10-08T10:30:00',
  side: 'buy',
  price: '100.5',
  qty: '2',
  fee: '',
  feeCurrency: '',
  note: '',
  ...over,
})
const known = {
  accountIds: new Set(['acc1']),
  instruments: new Map([['BTCUSDT@binance', { ref: 'BTCUSDT@binance' }]]),
}

describe('设置 → 过滤', () => {
  it('缺省是全部时间、没有任何过滤', () => {
    expect(filterOf({})).toEqual({ period: 'all', from: '', to: '', account: '', instrument: '', playbook: '' })
  })
  it('认得合法的区间，不认得的退回全部', () => {
    expect(filterOf({ period: '7d', account: 'a1' }).period).toBe('7d')
    expect(filterOf({ period: 'week' }).period).toBe('all')
  })
  it('年化天数：默认 252，限制在 1..366', () => {
    expect(annualDaysOf({})).toBe(252)
    expect(annualDaysOf({ annualDays: 365 })).toBe(365)
    expect(annualDaysOf({ annualDays: 0 })).toBe(252)
    expect(annualDaysOf({ annualDays: 9999 })).toBe(366)
  })
})

describe('数字与时间的写法', () => {
  it('千分位、去掉末尾的零、负号用减号', () => {
    expect(formatAmount('1234567.5000')).toBe('1,234,567.5')
    expect(formatAmount('-3')).toBe('−3')
    expect(formatAmount(null)).toBe('—')
    expect(formatAmount('1.23456', 2)).toBe('1.23')
  })
  it('盈亏：正数带加号，零不带，颜色类对应', () => {
    expect(formatPnl('12.5')).toBe('+12.5')
    expect(formatPnl('-3')).toBe('−3')
    expect(formatPnl('0')).toBe('0')
    expect(pnlClass('12.5')).toBe('is-up')
    expect(pnlClass('-1')).toBe('is-down')
    expect(pnlClass('0')).toBe('')
    expect(pnlClass(null)).toBe('')
  })
  it('比率：两位、无穷大、没有', () => {
    expect(formatRatio(1.386)).toBe('1.39')
    expect(formatRatio(Number.POSITIVE_INFINITY)).toBe('∞')
    expect(formatRatio(null)).toBe('—')
  })
  it('时长最多两级', () => {
    // 93 600 000 ms = 26 小时 = 1 天 2 小时
    expect(formatDuration(93_600_000)).toBe('1 天 2 小时')
    // 11 100 000 ms = 185 分 = 3 小时 5 分
    expect(formatDuration(11_100_000)).toBe('3 小时 5 分')
    expect(formatDuration(30_000)).toBe('30 秒')
    expect(formatDuration(null)).toBe('—')
  })
  it('本地时间来回转换，不合法的日期是 null', () => {
    const t = new Date(2026, 9, 8, 10, 30, 5).getTime()
    expect(formatDateTime(t)).toBe('2026-10-08 10:30:05')
    expect(toDateTimeInput(t)).toBe('2026-10-08T10:30:05')
    expect(fromDateTimeInput('2026-10-08T10:30:05')).toBe(t)
    expect(fromDateTimeInput('2026-10-08T10:30')).toBe(new Date(2026, 9, 8, 10, 30).getTime())
    expect(fromDateTimeInput('2026-02-30T10:30')).toBeNull()
    expect(fromDateTimeInput('')).toBeNull()
  })
  it('品种 ref 拆开数据源', () => {
    expect(exchangeOf('BTCUSDT.P@binance')).toBe('binance')
    expect(codeOf('BTCUSDT.P@binance')).toBe('BTCUSDT.P')
    expect(exchangeOf('600519')).toBe('')
  })
  it('委托的方向与价格列（ATAS：没有的那个写 0）', () => {
    expect(orderDirection({ side: 'buy', type: 'limit' })).toBe('买入限价')
    expect(orderPrice({ price: '100', stopPrice: null })).toBe('100 / 0')
  })
})

describe('日志表排序', () => {
  const rows = [row('a', 100, 300, '5'), row('b', 200, 250, '-2'), row('c', null, 400, null)]
  it('默认按开仓时间新的在前；缺开仓时间的用平仓时间', () => {
    // 开仓序：c 用 400、b 200、a 100
    expect(sortRows(rows, DEFAULT_SORT).map((r) => r.key)).toEqual(['c', 'b', 'a'])
  })
  it('按平仓时间正序', () => {
    expect(sortRows(rows, { key: 'close', dir: 'asc' }).map((r) => r.key)).toEqual(['b', 'a', 'c'])
  })
  it('按盈亏：缺数据的当最小', () => {
    expect(sortRows(rows, { key: 'pnl', dir: 'desc' }).map((r) => r.key)).toEqual(['a', 'b', 'c'])
  })
  it('不改输入', () => {
    const copy = [...rows]
    sortRows(rows, { key: 'close', dir: 'asc' })
    expect(rows).toEqual(copy)
  })
})

describe('选币种', () => {
  it('设置里选的优先，不在了就用第一组', () => {
    const groups = [{ currency: 'USDT' }, { currency: 'CNY' }] as never[]
    expect(pickStats(groups, 'CNY')?.currency).toBe('CNY')
    expect(pickStats(groups, 'EUR')?.currency).toBe('USDT')
    expect(pickStats([], 'CNY')).toBeNull()
  })
})

describe('补录表单 → 台账动作', () => {
  it('已有账户与品种：只剩一笔成交，手续费为零不写', () => {
    const r = planExecution(form({ fee: '0' }), known)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.plan.instrument).toBeNull()
    expect(r.plan.newAccount).toBeNull()
    expect(r.plan.trade).toMatchObject({ side: 'buy', qty: '2', price: '100.5', fees: [] })
    expect(r.plan.trade.time).toBe(new Date(2026, 9, 8, 10, 30).getTime())
  })
  it('手续费要有币种', () => {
    const r = planExecution(form({ fee: '0.1' }), known)
    expect(r).toEqual({ ok: false, message: '手续费要写币种' })
    const ok = planExecution(form({ fee: '0.1', feeCurrency: 'USDT' }), known)
    expect(ok.ok && ok.plan.trade.fees).toEqual([{ kind: 'commission', amount: '0.1', currency: 'USDT' }])
  })
  it('新品种要填基础币与计价币，空的规格补默认', () => {
    expect(planExecution(form({ instrument: 'ETHUSDT@binance' }), known).ok).toBe(false)
    const r = planExecution(form({ instrument: 'ETHUSDT@binance', base: 'ETH', quote: 'USDT' }), known)
    expect(r.ok && r.plan.instrument).toMatchObject({
      ref: 'ETHUSDT@binance',
      tickSize: '0',
      contractSize: '1',
      qtyStep: '0',
    })
  })
  it('拒绝：没选账户、价格或数量不是正数、时间不合法、新账户缺名字', () => {
    expect(planExecution(form({ account: 'nope' }), known).ok).toBe(false)
    expect(planExecution(form({ price: '0' }), known).ok).toBe(false)
    expect(planExecution(form({ price: '1e3' }), known).ok).toBe(false)
    expect(planExecution(form({ qty: '-1' }), known).ok).toBe(false)
    expect(planExecution(form({ time: '' }), known).ok).toBe(false)
    expect(planExecution(form({ account: NEW_ACCOUNT }), known).ok).toBe(false)
  })
  it('按顺序做：账户 → 品种 → 成交，返回新建的账户', () => {
    const r = planExecution(
      form({
        account: NEW_ACCOUNT,
        newAccountName: '实盘',
        newAccountCurrency: 'USDT',
        instrument: 'ETH@x',
        base: 'ETH',
        quote: 'USDT',
      }),
      known,
    )
    if (!r.ok) throw new Error(r.message)
    const seen: string[] = []
    const out = runExecution(r.plan, (action: LedgerAction): LedgerResult => {
      seen.push(action.type)
      return action.type === 'account.create' ? { ok: true, id: 'new1' } : { ok: true }
    })
    expect(seen).toEqual(['account.create', 'instrument.upsert', 'trade.add'])
    expect(out.created).toBe('new1')
  })
  it('账户建好但成交被拒：停在那里，仍告诉调用方新账户是哪个', () => {
    const r = planExecution(form({ account: NEW_ACCOUNT, newAccountName: '实盘', newAccountCurrency: 'USDT' }), known)
    if (!r.ok) throw new Error(r.message)
    const out = runExecution(r.plan, (action) =>
      action.type === 'account.create' ? { ok: true, id: 'new1' } : { ok: false, message: '价位不对' },
    )
    expect(out.result).toEqual({ ok: false, message: '价位不对' })
    expect(out.created).toBe('new1')
  })
})

describe('绩效曲线的条', () => {
  const DAY = 86_400_000
  const points = [
    { time: 10 * DAY, day: 'd1', equity: D('3') },
    { time: 11 * DAY, day: 'd2', equity: D('1') },
  ]
  it('累计：前一天补 0 起点，之后每天一个点', () => {
    expect(performanceBars(points, 'cumulative').map((b) => [b.time / DAY, b.close])).toEqual([
      [9, 0],
      [10, 3],
      [11, 1],
    ])
  })
  it('每日：柱从 0 到当天净盈亏（3，然后 1−3=−2）', () => {
    const bars = performanceBars(points, 'daily')
    expect(bars.map((b) => b.close)).toEqual([3, -2])
    expect(bars[1]).toMatchObject({ open: 0, high: 0, low: -2 })
  })
  it('没有成交就没有条', () => {
    expect(performanceBars([], 'cumulative')).toEqual([])
  })
})
