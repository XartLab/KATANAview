// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { ChatRequest } from '../../connections/agent/chat-backend'
import { i18n } from '../../i18n/i18n'
import type { KeyEventLike } from '../../hotkeys/match'
import { RequestCard } from './RequestCard'
import {
  cardKey,
  OTHER,
  progressOf,
  queueOf,
  rowsOf,
  skipQueue,
  takesFocus,
  type CardEffect,
  type KeyTarget,
} from './request-card-model'

// 提问卡（#1071）。结构用 react-dom/server 渲染出来断言；键盘与排队是纯逻辑（request-card-model），
// 这里的 press 把「按键 → 效果 → onRespond」接起来，等于组件里 onKeyDown 做的事。浏览器里的真按键见 e2e/alice-session.spec.ts。

const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const question = (id: string, extra: Partial<ChatRequest> = {}): ChatRequest => ({
  id,
  kind: 'question',
  title: `问题 ${id}`,
  options: [
    { id: `${id}-1`, label: '第一项', tone: 'neutral' },
    { id: `${id}-2`, label: '第二项', tone: 'neutral' },
    { id: `${id}-3`, label: '第三项', tone: 'neutral' },
  ],
  createdAt: 0,
  ...extra,
})
const permission: ChatRequest = {
  id: 'p',
  kind: 'permission',
  title: '读取自选',
  options: [
    { id: 'allow', label: '允许', tone: 'allow' },
    { id: 'deny', label: '拒绝', tone: 'deny' },
  ],
  createdAt: 0,
}

const key = (name: string, extra: Partial<KeyEventLike> = {}): KeyEventLike => ({
  key: name,
  code: name.length === 1 ? `Key${name.toUpperCase()}` : name,
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  ...extra,
})

/** 一张卡上按一串键：选中的状态自己记，回车产生的回答交给 onRespond，跟组件里一样。 */
function press(request: ChatRequest, keys: readonly string[], target: KeyTarget, onRespond = vi.fn()) {
  let selected: string | null = null
  const effects: (CardEffect | null)[] = []
  for (const name of keys) {
    const effect = cardKey(key(name), target, request, selected)
    effects.push(effect)
    if (effect?.type === 'select') selected = effect.id
    else if (effect?.type === 'send') onRespond(request.id, effect.optionId)
  }
  return { selected, effects, onRespond }
}

const render = (requests: readonly ChatRequest[]) =>
  renderToStaticMarkup(<RequestCard requests={requests} onRespond={async () => {}} />)

describe('键位标', () => {
  it('每个选项前一个方形键位标，依次是 A B C，不可读屏', () => {
    const html = render([question('q')])
    const keys = [...html.matchAll(/<kbd class="kc-chat-request-key" aria-hidden="true">(\w)<\/kbd>/g)].map((m) => m[1])
    expect(keys).toEqual(['A', 'B', 'C'])
  })

  it('权限卡的两个按钮也有键位标', () => {
    const html = render([permission])
    expect([...html.matchAll(/kc-chat-request-key[^>]*>(\w)</g)].map((m) => m[1])).toEqual(['A', 'B'])
  })
})

describe('按键', () => {
  it('按 B 选中第二个选项，回车把它的 id 交给 onRespond', () => {
    const { effects, selected, onRespond } = press(question('q'), ['b', 'Enter'], 'card')
    expect(effects[0]).toEqual({ type: 'select', id: 'q-2' })
    expect(selected).toBe('q-2')
    expect(onRespond).toHaveBeenCalledExactlyOnceWith('q', 'q-2')
  })

  it('没选就回车什么也不发', () => {
    const { onRespond } = press(question('q'), ['Enter'], 'card')
    expect(onRespond).not.toHaveBeenCalled()
  })

  it('焦点在输入框里，字母是打字：不选选项，回车也不由卡来发', () => {
    const { effects, onRespond } = press(question('q', { allowText: true }), ['b', 'Enter'], 'text')
    expect(effects).toEqual([null, null])
    expect(onRespond).not.toHaveBeenCalled()
  })

  it('焦点在某个按钮上，回车留给按钮自己（点下去就是回答它）', () => {
    expect(cardKey(key('Enter'), 'button', question('q'), 'q-2')).toBeNull()
  })

  it('带 Ctrl 的字母不是选项键；超出选项数的字母不选', () => {
    expect(cardKey(key('b', { ctrlKey: true }), 'card', question('q'), null)).toBeNull()
    expect(cardKey(key('d'), 'card', question('q'), null)).toBeNull()
  })

  it('选中「其他…」后回车是去输入框写，不发空回答', () => {
    const request = question('q', { allowText: true })
    expect(cardKey(key('d'), 'card', request, null)).toEqual({ type: 'select', id: OTHER })
    expect(cardKey(key('Enter'), 'card', request, OTHER)).toEqual({ type: 'edit' })
  })
})

describe('「其他…」', () => {
  it('只在提问且 allowText 时多一行', () => {
    expect(render([question('q', { allowText: true })])).toContain('其他…')
    expect(render([question('q')])).not.toContain('其他…')
    expect(render([{ ...permission, allowText: true }])).not.toContain('其他…')
    expect(rowsOf(question('q', { allowText: true })).map((row) => row.kind)).toEqual([
      'option',
      'option',
      'option',
      'other',
    ])
  })

  it('没有选项的自由文本提问：输入框直接摆着，没有「其他…」这一行', () => {
    const html = render([question('q', { allowText: true, options: [] })])
    expect(html).not.toContain('其他…')
    expect(html).toContain('aria-label="你的回答"')
  })

  it('选项没选「其他…」时输入框不出现；保密的用密码框', () => {
    expect(render([question('q', { allowText: true })])).not.toContain('<input')
    expect(render([question('q', { allowText: true, options: [], secret: true })])).toContain('type="password"')
  })
})

describe('先跳过', () => {
  it('排队 2 题以上的提问才有', () => {
    expect(render([question('a'), question('b')])).toContain('先跳过')
  })

  it('权限卡没有，排了几个也没有', () => {
    expect(render([permission, question('b')])).not.toContain('先跳过')
    expect(render([permission])).not.toContain('先跳过')
  })

  it('只剩 1 题时没有', () => {
    expect(render([question('a')])).not.toContain('先跳过')
  })

  it('跳过只挪位置，不动快照：这一题到队尾，再跳一次又到队尾', () => {
    const all = [question('a'), question('b'), question('c')]
    const skipped = skipQueue([], 'a')
    expect(queueOf(all, [], skipped).map((r) => r.id)).toEqual(['b', 'c', 'a'])
    expect(queueOf(all, [], skipQueue(skipped, 'b')).map((r) => r.id)).toEqual(['c', 'a', 'b'])
  })
})

describe('计数', () => {
  it('卡头写第 n 题，共 N 题；只有 1 题时不写', () => {
    expect(render([question('a'), question('b'), question('c')])).toContain('第 1 题，共 3 题')
    expect(render([question('a')])).not.toContain('共')
  })

  it('答掉一题、快照少了一题以后，仍是「第 2 题，共 N 题」', () => {
    const before = [question('a'), question('b'), question('c')]
    // 刚答完 a，快照还没追上：a 还在里面。
    const stale = queueOf(before, ['a'], [])
    expect(progressOf(1, stale.length)).toEqual({ n: 2, total: 3 })
    // 快照追上了：a 没了。
    const fresh = queueOf(before.slice(1), ['a'], [])
    expect(progressOf(1, fresh.length)).toEqual({ n: 2, total: 3 })
  })

  it('先跳过不算答了：跳过后仍是第 1 题，共 N 题', () => {
    const all = [question('a'), question('b')]
    expect(progressOf(0, queueOf(all, [], skipQueue([], 'a')).length)).toEqual({ n: 1, total: 2 })
  })
})

describe('焦点：人在输入框里打字时卡不抢焦点', () => {
  /** 卡出现时的焦点决定 + 之后按的键：卡没拿到焦点，按键就到不了卡（键盘处理挂在卡上），所以 onRespond 不会被调用。 */
  const typeAfterAppear = (request: ChatRequest, nothingFocused: boolean) => {
    const onRespond = vi.fn()
    if (takesFocus(request, nothingFocused)) press(request, ['a', 'Enter'], 'card', onRespond)
    return onRespond
  }

  it('对话输入框聚焦（空着）时来一张权限卡，按 a、Enter 不会批准', () => {
    expect(typeAfterAppear(permission, false)).not.toHaveBeenCalled()
  })

  it('同样场景来一张提问卡，也不抢', () => {
    expect(typeAfterAppear(question('q'), false)).not.toHaveBeenCalled()
  })

  it('权限卡什么都没聚焦时也不自己拿焦点；提问卡这时才拿', () => {
    expect(takesFocus(permission, true)).toBe(false)
    expect(takesFocus(question('q'), true)).toBe(true)
  })
})
