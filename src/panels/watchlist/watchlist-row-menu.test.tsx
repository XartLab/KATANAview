// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
// 载入就切到源语言（中文），文案函数才取得到字。
import '../../i18n/i18n'
import type { MenuEntry } from '../kit/types'
import type { Watchlist } from '../kit/watchlists'
import { MAX_COMPARE, rowMenuEntries } from './watchlist-row-menu'
import type { MenuModel } from './watchlist-menu-entries'

// 行右键菜单（TradingView 次序）：旗标一行七个色点 → 加到自选（勾选，菜单不关）→ 加到对比 → 笔记 → 分组 / 添加品种。

const list = (id: string, symbols: string[]): Watchlist => ({
  id,
  name: id,
  items: symbols.map((ref) => ({ type: 'symbol', ref })),
  sort: null,
})

function model(overrides: Partial<{ canOpen: boolean; dispatch: ReturnType<typeof vi.fn> }> = {}) {
  const main = list('main', ['A', 'B'])
  const other = list('other', ['A'])
  const dispatch = overrides.dispatch ?? vi.fn(() => ({ ok: true, message: '已加' }))
  const watchlistAction = vi.fn(() => ({ ok: true as const }))
  const report = vi.fn()
  const openPanelDialog = vi.fn()
  const built = {
    ctx: { dispatch, openPanelDialog },
    list: main,
    lists: [main, other],
    groups: [{ section: null, rows: ['A', 'B', 'C'].map((ref) => ({ ref, code: ref, members: [ref] })), total: 3 }],
    actions: {
      expand: (refs: readonly string[]) => [...refs],
      flag: vi.fn(),
      nudge: vi.fn(),
      addSection: vi.fn(),
      report,
    },
    block: null,
    canOpen: overrides.canOpen ?? true,
    host: { watchlistAction },
    open: vi.fn(),
    onAdd: vi.fn(),
  } as unknown as MenuModel
  return { built, dispatch, watchlistAction, report, openPanelDialog }
}

const labels = (entries: MenuEntry[]) => entries.map((entry) => (entry.type === 'separator' ? '|' : entry.label))

describe('rowMenuEntries', () => {
  it('次序：旗标、加到自选、加到对比、笔记，然后分组与添加品种', () => {
    const { built } = model()
    expect(labels(rowMenuEntries(built, ['A'])).slice(0, 8)).toEqual([
      '旗标/摘旗 A',
      '|',
      '加 A 到自选',
      '加 A 到对比',
      '给 A 写笔记',
      '|',
      '添加分组',
      '添加品种',
    ])
    const flag = rowMenuEntries(built, ['A'])[0]
    expect(flag.type === 'swatches' && flag.options).toHaveLength(7)
  })

  it('加到自选：含全部就勾着，点了去掉；缺的补进去；部分含有时写横线', () => {
    const { built, watchlistAction } = model()
    const sub = rowMenuEntries(built, ['A', 'C'])[2]
    if (sub.type !== 'submenu') throw new Error('not submenu')
    const [current, other] = sub.entries as Extract<MenuEntry, { type: 'item' }>[]
    expect(current.label).toBe('main')
    // main 含 A 不含 C：部分，不勾，带横线；点了补 C。
    expect([current.checked, current.hint, current.keepOpen]).toEqual([false, '—', true])
    current.onSelect?.()
    expect(watchlistAction).toHaveBeenLastCalledWith({ type: 'add', list: 'main', symbols: ['C'] })
    // other 只含 A：同样是部分。
    expect(other.hint).toBe('—')
    const single = rowMenuEntries(built, ['A'])[2]
    if (single.type !== 'submenu') throw new Error('not submenu')
    const mine = single.entries[0] as Extract<MenuEntry, { type: 'item' }>
    expect(mine.checked).toBe(true)
    mine.onSelect?.()
    expect(watchlistAction).toHaveBeenLastCalledWith({ type: 'remove', list: 'main', symbols: ['A'] })
  })

  it('加到对比：发 addCompare；没有图表时禁用；超过 10 个没有这一行', () => {
    const { built, dispatch, report } = model()
    const entry = rowMenuEntries(built, ['A']).find((item) => item.type === 'item' && item.label === '加 A 到对比')!
    if (entry.type !== 'item') throw new Error('not item')
    entry.onSelect?.()
    expect(dispatch).toHaveBeenCalledWith({ type: 'addCompare', symbols: ['A'] })
    expect(report).toHaveBeenCalledWith('已加', false)
    const off = model({ canOpen: false }).built
    const disabled = rowMenuEntries(off, ['A']).find((item) => item.type === 'item' && item.label === '加 A 到对比')
    expect(disabled?.type === 'item' && disabled.disabled).toBe(true)
    const many = Array.from({ length: MAX_COMPARE + 1 }, (_, i) => `S${i}`)
    expect(labels(rowMenuEntries(built, many))).not.toContain('所选加到对比')
  })

  it('多选没有笔记；新建列表带上所选品种', () => {
    const { built, openPanelDialog } = model()
    const entries = rowMenuEntries(built, ['A', 'B'])
    expect(labels(entries).some((label) => label.includes('笔记'))).toBe(false)
    const sub = entries[2]
    if (sub.type !== 'submenu') throw new Error('not submenu')
    const create = sub.entries.at(-1) as Extract<MenuEntry, { type: 'item' }>
    create.onSelect?.()
    expect(openPanelDialog).toHaveBeenCalledWith('listPrompt', { mode: 'create', symbols: ['A', 'B'] })
  })
})
