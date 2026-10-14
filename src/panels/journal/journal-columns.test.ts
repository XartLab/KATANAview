import { describe, expect, it } from 'vite-plus/test'
import type { JournalRow } from '../../ledger/journal'
import type { Playbook } from '../../ledger/types'
import { executionsColumns, journalColumns, journalColumnSpecs, ordersColumns, JOURNAL_SORT } from './journal-columns'

const row = (over: Partial<JournalRow>): JournalRow => ({
  key: 'k',
  accountId: 'a',
  accountSource: 'live',
  instrument: 'BTCUSDT.P@binance',
  closeId: 't',
  openId: null,
  direction: 'long',
  qty: '0.5',
  openPrice: '60000',
  closePrice: '60500',
  openTime: Date.UTC(2026, 9, 1),
  closeTime: Date.UTC(2026, 9, 2),
  ticks: '5000',
  pnl: '250',
  pnlCurrency: 'USDT',
  fees: [{ amount: '3', currency: 'USDT' }],
  flags: [],
  note: '',
  playbookId: null,
  notional: '0',
  notionalCurrency: 'USDT',
  ...over,
})
const playbooks = [{ id: 'p1', name: '突破' }] as Playbook[]
const columns = journalColumns({ accountName: () => '合约实盘', playbooks, act: () => ({ ok: true }) })
const col = (id: string) => columns.find((c) => c.id === id)!

describe('日志表的列', () => {
  it('每一列都有面板列配置里的定义，默认排序指着存在的列', () => {
    expect(columns.map((c) => c.id)).toEqual(journalColumnSpecs.map((s) => s.id))
    expect(columns.some((c) => c.id === JOURNAL_SORT.split(':')[0])).toBe(true)
  })
  it('三张表的列 id 不重复（它们在同一个面板的列配置里）', () => {
    const ids = [...columns, ...ordersColumns, ...executionsColumns].map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
  it('盈亏：毛 +250，佣金 3，净 +247；颜色按正负', () => {
    const r = row({})
    expect(col('journal-pnl').text(r)).toBe('+250 USDT')
    expect(col('journal-net').text(r)).toBe('+247')
    expect(col('journal-net').tone?.(r)).toBe('up')
    const loss = row({ pnl: '-400', fees: [{ amount: '4', currency: 'USDT' }] })
    // 净 −400 − 4 = −404
    expect(col('journal-net').text(loss)).toBe('−404')
    expect(col('journal-net').tone?.(loss)).toBe('down')
  })
  it('缺开仓数据：盈亏、净盈亏写破折号、排序时没有值；开仓时间排序用平仓时间', () => {
    const missing = row({ pnl: null, openTime: null, openPrice: null, flags: ['missingOpen'] })
    expect(col('journal-pnl').text(missing)).toBe('—')
    expect(col('journal-net').text(missing)).toBe('—')
    expect(col('journal-net').sort?.(missing)).toBeUndefined()
    expect(col('journal-open').sort?.(missing)).toBe(missing.closeTime)
    expect(col('journal-account').title?.(missing)).toContain('缺开仓数据')
  })
  it('方向与数量一格写：多 0.5 / 空 0.5，空头标红', () => {
    expect(col('journal-qty').text(row({}))).toBe('多 0.5')
    expect(col('journal-qty').text(row({ direction: 'short' }))).toBe('空 0.5')
    expect(col('journal-qty').tone?.(row({ direction: 'short' }))).toBe('down')
  })
  it('剧本列复制出来的是剧本名，没挂的是空', () => {
    expect(col('journal-playbook').text(row({ playbookId: 'p1' }))).toBe('突破')
    expect(col('journal-playbook').text(row({}))).toBe('')
  })
})
