// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { canvasFont } from './canvas-font'

const stub = (vars: Record<string, string>) =>
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: (name: string) => ` ${vars[name] ?? ''} ` }))

describe('canvasFont：画布的字取字号表的档与字体角色', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('字号读 --text-档-size，字体读 --font-角色', () => {
    stub({ '--text-data-size': '12px', '--font-sans': '"Inter Variable", sans-serif' })
    expect(canvasFont({} as Element, 'data', 'sans')).toBe('12px "Inter Variable", sans-serif')
    stub({ '--text-caption-size': '11px', '--font-mono': '"JetBrains Mono", monospace' })
    expect(canvasFont({} as Element, 'caption', 'mono')).toBe('11px "JetBrains Mono", monospace')
  })

  it('数字是用户在设置里调的字号：只取字体角色', () => {
    stub({ '--font-sans': 'Inter, sans-serif' })
    expect(canvasFont({} as Element, 14, 'sans')).toBe('14px Inter, sans-serif')
  })

  it('变量没读到（样式还没加载）时字体回退到通用族，字号回退到数据档', () => {
    stub({})
    expect(canvasFont({} as Element, 'data', 'mono')).toBe('12px monospace')
    expect(canvasFont({} as Element, 'data', 'sans')).toBe('12px sans-serif')
  })
})
