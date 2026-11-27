// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { tradeEntry, tradeEntryText } from './no-account'

beforeAll(() => activateLocale('zh-CN'))

describe('下单面板空态：「连接交易账户」走不走得通（#1667）', () => {
  it('服务没连上：禁用，写原因', () => {
    const entry = tradeEntry(false, [{ source: 'paper' }])
    expect(entry.open).toBe(false)
    expect(entry.open ? '' : entry.reason).toContain('本机服务没连上')
  })
  it('交易库被别的服务进程占着：禁用，写原因', () => {
    const entry = tradeEntry(true, [{ source: 'paper' }], 'disabled')
    expect(entry.open).toBe(false)
    expect(entry.open ? '' : entry.reason).toContain('占着交易的数据目录')
  })
  it('连上了但只有回放场所：禁用，写没有装配账户', () => {
    const entry = tradeEntry(true, [{ source: 'replay' }])
    expect(entry.open).toBe(false)
    expect(entry.open ? '' : entry.reason).toContain('没有装配可下单的账户')
  })
  it('有模拟盘场所：开着，写它解锁什么（开模拟盘账户、不用真钱）', () => {
    const entry = tradeEntry(true, [{ source: 'replay' }, { source: 'paper' }])
    expect(entry).toEqual({ open: true, paper: true, exchange: false })
    expect(tradeEntryText(entry as Extract<typeof entry, { open: true }>)).toContain('模拟盘账户')
  })
  it('有交易所场所：开着，写连接交易所的模拟盘账户', () => {
    const entry = tradeEntry(true, [{ source: 'replay' }, { source: 'okx' }])
    expect(entry).toEqual({ open: true, paper: false, exchange: true })
    expect(tradeEntryText(entry as Extract<typeof entry, { open: true }>)).toContain('交易所的模拟盘账户')
  })
})
