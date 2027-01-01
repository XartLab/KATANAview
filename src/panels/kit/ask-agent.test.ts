// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { PanelHost } from './host'
import {
  agentReady,
  askAgent,
  askAgentEntry,
  draftFor,
  draftInput,
  focusAgentInput,
  isAskAgentKey,
  panelQuestion,
  postDraft,
  takeDraft,
} from './ask-agent'
import { isTextEntry } from '../../hotkeys/match'
import type { PanelContext, ShellDialog } from './types'

// 「问 Agent」（#786）：快捷键只在不打字时触发；没连 Agent 时打开连接里的 Agent 一栏，不报错；摘要文字的短暂通道。

const key = (target: unknown, init: Partial<KeyboardEvent> = {}) =>
  ({
    key: 'i',
    code: 'KeyI',
    shiftKey: false,
    altKey: false,
    ctrlKey: true,
    metaKey: false,
    target,
    ...init,
  }) as unknown as Parameters<typeof isAskAgentKey>[0]
const node = (tagName: string, extra: Record<string, unknown> = {}) => ({ tagName, ...extra }) as unknown as EventTarget

beforeAll(() => activateLocale('zh-CN'))
afterAll(() => activateLocale('zh-CN'))

describe('Ctrl+I 在文字输入框里不触发', () => {
  beforeEach(() => {
    vi.stubGlobal('navigator', { platform: 'Linux' })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('图表、表格、页面本身上按 Ctrl+I 是「问 Agent」', () => {
    expect(isAskAgentKey(key(node('DIV')))).toBe(true)
    expect(isAskAgentKey(key(node('CANVAS')))).toBe(true)
    expect(isAskAgentKey(key(null))).toBe(true)
  })

  it('输入框、文本域（对话输入框本身是文本域）、下拉、可编辑区域里不触发，不打断打字', () => {
    expect(isAskAgentKey(key(node('TEXTAREA')))).toBe(false)
    expect(isAskAgentKey(key(node('INPUT')))).toBe(false)
    expect(isAskAgentKey(key(node('SELECT')))).toBe(false)
    expect(isAskAgentKey(key(node('DIV', { isContentEditable: true })))).toBe(false)
    expect(isAskAgentKey(key(node('SPAN', { closest: () => ({}) })))).toBe(false)
    expect(isTextEntry(node('BUTTON', { closest: () => null }))).toBe(false)
  })

  it('只认表里的键：没按 Ctrl、按了别的字母都不是；macOS 上是 ⌘I', () => {
    expect(isAskAgentKey(key(node('DIV'), { ctrlKey: false }))).toBe(false)
    expect(isAskAgentKey(key(node('DIV'), { key: 'k', code: 'KeyK' }))).toBe(false)
    expect(isAskAgentKey(key(node('DIV'), { ctrlKey: true, shiftKey: true }))).toBe(false)
    vi.stubGlobal('navigator', { platform: 'MacIntel' })
    expect(isAskAgentKey(key(node('CANVAS')))).toBe(false)
    expect(isAskAgentKey(key(node('CANVAS'), { ctrlKey: false, metaKey: true }))).toBe(true)
    expect(isAskAgentKey(key(node('TEXTAREA'), { ctrlKey: false, metaKey: true }))).toBe(false)
  })
})

function hostOf(connected: 'sim' | 'openalice' | null) {
  const asked: (string | null)[] = []
  const host = {
    store: { get: () => ({ prefs: { agent: { connected, url: 'http://127.0.0.1:47331' } } }) },
    askAgent: (text: string | null) => {
      asked.push(text)
      return { ok: true } as const
    },
  } as unknown as Pick<PanelHost, 'store' | 'askAgent'>
  return { host, asked }
}

describe('菜单项', () => {
  it('三处右键菜单用同一个名字与键，点了调用给的动作', () => {
    let called = 0
    const entry = askAgentEntry(() => (called += 1))
    expect(entry).toMatchObject({ type: 'item', label: '问 Agent', keys: 'Mod+I' })
    if (entry.type === 'item') entry.onSelect()
    expect(called).toBe(1)
  })
})

describe('askAgent', () => {
  it('连着 Agent：交给宿主，原样带上摘要文字（null 是只打开对话面板）', () => {
    const { host, asked } = hostOf('sim')
    const dialogs: ShellDialog[] = []
    expect(askAgent(host, (dialog) => dialogs.push(dialog), '[图表] x').ok).toBe(true)
    askAgent(host, (dialog) => dialogs.push(dialog), null)
    expect(asked).toEqual(['[图表] x', null])
    expect(dialogs).toEqual([])
  })

  it('没连 Agent：打开连接窗的 Agent 一栏，不交给宿主、不报错', () => {
    const { host, asked } = hostOf(null)
    const dialogs: ShellDialog[] = []
    expect(askAgent(host, (dialog) => dialogs.push(dialog), '[图表] x')).toEqual({ ok: true })
    expect(dialogs).toEqual([{ type: 'connections', page: 'agent' }])
    expect(asked).toEqual([])
  })

  it('agentReady：连着才算；顶栏的唤起入口靠它决定清不清输入框', () => {
    expect(agentReady(hostOf('sim').host)).toBe(true)
    expect(agentReady(hostOf(null).host)).toBe(false)
  })
})

describe('指着面板问 Agent', () => {
  const ctx = (kind: string) =>
    ({
      workspaceId: 'ws-2',
      instance: { id: 'w7', kind, symbol: 'BTCUSDT-PERP.OKX', group: 'A', title: '不传用户自定义标题' },
      settings: { timeframe: 'H1', account: '不传账户设置' },
    }) as unknown as PanelContext

  it('同组换品种后，草稿仍然指向原工作区和选中时的合约；不复制整个面板设置', () => {
    const chart = ctx('chart')
    const picked = panelQuestion(chart, '09:00 开 123.45')
    chart.instance.symbol = 'BTCUSDT.BINANCE'
    postDraft('chat', picked)
    const draft = draftFor('chat')!
    expect(draft.text).toContain('ws-2')
    expect(draft.text).toContain('w7')
    expect(draft.text).toContain('BTCUSDT-PERP.OKX')
    expect(draft.text).toContain('09:00 开 123.45')
    expect(draft.text).not.toMatch(/BINANCE|不传/)
    takeDraft('chat', draft.id)
  })

  it('账户级表不把联动品种当成交品种；选区文字只带定位引用，不另带权限目标', () => {
    const trade = panelQuestion(ctx('trades'), '卖出 ETHUSDT.P')
    expect(trade).not.toContain('BTCUSDT')
    expect(trade).toContain('卖出 ETHUSDT.P')
    expect(trade).toContain('ws-2')
    const book = panelQuestion(ctx('orderBook'), '订单簿')
    expect(book).toContain('订单簿')
    expect(book).toContain('ws-2')
  })
})

describe('摘要文字的短暂通道', () => {
  it('留给哪个面板就只有它读得到；取走后没有了', () => {
    postDraft('w1', 'a')
    expect(draftFor('w1')?.text).toBe('a')
    expect(draftFor('w2')).toBeNull()
    takeDraft('w1', draftFor('w1')!.id)
    expect(draftFor('w1')).toBeNull()
  })

  it('同一面板先后问两次：两段文字都留着', () => {
    postDraft('compare', '成交')
    postDraft('compare', 'K 线')
    const draft = draftFor('compare')!
    expect(draft.text).toBe('成交\nK 线')
    takeDraft('compare', draft.id)
  })
  it('同一段文字再问一次是新的一份；拿着旧 id 来取不会取走新的', () => {
    postDraft('w1', 'a')
    const first = draftFor('w1')!
    postDraft('w1', 'a')
    const second = draftFor('w1')!
    expect(second.id).not.toBe(first.id)
    takeDraft('w1', first.id)
    expect(draftFor('w1')).toEqual(second)
    takeDraft('w1', second.id)
    expect(draftFor('w1')).toBeNull()
  })
})

describe('扩展部件来的话', () => {
  it('扩展标明来源，选区和扩展都不覆盖用户已经写的内容', () => {
    expect(draftInput('我先写了一句', { text: '看看这个', source: 'Movers' })).toBe(
      '我先写了一句\n[来自扩展 Movers] 看看这个',
    )
    expect(draftInput('', { text: '看看这个', source: 'Movers' })).toBe('[来自扩展 Movers] 看看这个')
    expect(draftInput('旧的', { text: '[图表] x', source: null })).toBe('旧的\n[图表] x')
  })
  it('草稿带着来源', () => {
    postDraft('w9', '文字', 'Movers')
    expect(draftFor('w9')).toMatchObject({ text: '文字', source: 'Movers' })
    takeDraft('w9', draftFor('w9')!.id)
  })
})

// 呼出键打开面板后把光标放进对话输入框（#2378）：「功能不在就会失败」——把 focusAgentInput 里的 input.focus() 去掉，下面两条红。
describe('focusAgentInput', () => {
  const stubDom = (inputs: () => unknown[]) => {
    vi.stubGlobal('document', { querySelectorAll: () => inputs() })
    const frames: (() => void)[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback))
    return frames
  }

  it('输入框已经在：聚焦第一个看得见的（藏起来的标签页里的不算）', () => {
    const hidden = { offsetParent: null, focus: vi.fn() }
    const shown = { offsetParent: {}, focus: vi.fn() }
    const frames = stubDom(() => [hidden, shown])
    focusAgentInput()
    expect(shown.focus).toHaveBeenCalledOnce()
    expect(hidden.focus).not.toHaveBeenCalled()
    expect(frames).toHaveLength(0)
    vi.unstubAllGlobals()
  })

  it('面板刚加、输入框还没渲染出来：等下一帧再找，找到就聚焦；一直没有最多等 20 帧', () => {
    const late = { offsetParent: {}, focus: vi.fn() }
    let present = false
    const frames = stubDom(() => (present ? [late] : []))
    focusAgentInput()
    expect(frames).toHaveLength(1)
    present = true
    frames.shift()?.()
    expect(late.focus).toHaveBeenCalledOnce()

    present = false
    frames.length = 0
    focusAgentInput()
    for (let step = 0; step < 40 && frames.length > 0; step++) frames.shift()?.()
    expect(frames).toHaveLength(0)
    vi.unstubAllGlobals()
  })
})
