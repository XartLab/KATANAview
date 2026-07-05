// lib/terminal-theme 单测：兜底值契约 + 涨跌语义映射（反接回归）+ 主题事件订阅。
// vitest 跑在 node 环境（无 DOM），用 stubGlobal 模拟 document/getComputedStyle/window。
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  THEME_FALLBACK,
  cssVar,
  readTermTheme,
  subscribeTermThemeChange,
} from './terminal-theme'

function stubCssVars(vars: Record<string, string>) {
  vi.stubGlobal('document', { documentElement: {} })
  vi.stubGlobal('getComputedStyle', () => ({
    getPropertyValue: (name: string) => vars[name] ?? '',
  }))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('THEME_FALLBACK 契约', () => {
  it('结构完整：up/down/text/grid/primary 五键齐全且为非空字符串', () => {
    expect(Object.keys(THEME_FALLBACK).sort()).toEqual(['down', 'grid', 'primary', 'text', 'up'])
    for (const v of Object.values(THEME_FALLBACK)) {
      expect(typeof v).toBe('string')
      expect(v).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })

  it('兜底取多数副本共识值（up=绿 down=红，与默认彭博主题同向）', () => {
    expect(THEME_FALLBACK.up).toBe('#26a69a')
    expect(THEME_FALLBACK.down).toBe('#ef5350')
    expect(THEME_FALLBACK.text).toBe('#9598a1')
    expect(THEME_FALLBACK.grid).toBe('#2a2e39')
    expect(THEME_FALLBACK.primary).toBe('#8ab4f8')
  })
})

describe('cssVar', () => {
  it('无 DOM 环境（SSR/node）返回空串不抛错', () => {
    expect(cssVar('--term-up')).toBe('')
  })

  it('有 DOM 时读取根元素变量并 trim', () => {
    stubCssVars({ '--term-up': '  #4ee38a  ' })
    expect(cssVar('--term-up')).toBe('#4ee38a')
  })
})

describe('readTermTheme 涨跌语义映射（反接回归）', () => {
  it('up 永远来自 --term-up，down 永远来自 --term-down，严禁反接', () => {
    // 用哨兵值验证映射方向：若有人把 up 接到 --term-down（或反之）此测试必红
    stubCssVars({
      '--term-up': 'UP_SENTINEL',
      '--term-down': 'DOWN_SENTINEL',
      '--term-chart-text': 'TEXT_SENTINEL',
      '--term-chart-grid': 'GRID_SENTINEL',
      '--md-sys-color-primary': 'PRIMARY_SENTINEL',
    })
    const t = readTermTheme()
    expect(t.up).toBe('UP_SENTINEL')
    expect(t.down).toBe('DOWN_SENTINEL')
    expect(t.text).toBe('TEXT_SENTINEL')
    expect(t.grid).toBe('GRID_SENTINEL')
    expect(t.primary).toBe('PRIMARY_SENTINEL')
  })

  it('CN 主题（涨红跌绿）下 up 取到红、down 取到绿 —— 颜色由主题决定而非代码', () => {
    stubCssVars({ '--term-up': '#ef5350', '--term-down': '#26a69a' })
    const t = readTermTheme()
    expect(t.up).toBe('#ef5350')
    expect(t.down).toBe('#26a69a')
  })

  it('变量缺失时逐键落回 THEME_FALLBACK', () => {
    stubCssVars({ '--term-up': '#4ee38a' }) // 只有 up 有值
    const t = readTermTheme()
    expect(t.up).toBe('#4ee38a')
    expect(t.down).toBe(THEME_FALLBACK.down)
    expect(t.text).toBe(THEME_FALLBACK.text)
    expect(t.grid).toBe(THEME_FALLBACK.grid)
    expect(t.primary).toBe(THEME_FALLBACK.primary)
  })

  it('完全无 DOM 时返回整套兜底', () => {
    expect(readTermTheme()).toEqual(THEME_FALLBACK)
  })
})

describe('subscribeTermThemeChange 主题事件订阅', () => {
  it('terminal-theme-change 触发回调；退订后不再触发', () => {
    const et = new EventTarget()
    vi.stubGlobal('window', et)
    const onChange = vi.fn()
    const unsubscribe = subscribeTermThemeChange(onChange)

    et.dispatchEvent(new Event('terminal-theme-change'))
    expect(onChange).toHaveBeenCalledTimes(1)

    unsubscribe()
    et.dispatchEvent(new Event('terminal-theme-change'))
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('不响应无关事件', () => {
    const et = new EventTarget()
    vi.stubGlobal('window', et)
    const onChange = vi.fn()
    subscribeTermThemeChange(onChange)
    et.dispatchEvent(new Event('resize'))
    expect(onChange).not.toHaveBeenCalled()
  })
})
