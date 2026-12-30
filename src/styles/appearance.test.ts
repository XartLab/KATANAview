// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vite-plus/test'
import {
  applyAppearance,
  ashareUpDown,
  decodeAppearance,
  DEFAULT_APPEARANCE,
  DEFAULT_RENDERING,
  DEFAULT_THEME,
  THEMES,
} from './appearance'

const tokensCss = readFileSync(createRequire(import.meta.url).resolve('@katana-ui/tokens/tokens.css'), 'utf8')
const tokensRaw = readFileSync(createRequire(import.meta.url).resolve('@katana-ui/tokens/tokens.json'), 'utf8')
type Token = { name: string; value: Record<string, string>; reduced?: Record<string, string> }
const tokens = (JSON.parse(tokensRaw) as { color: { tokens: Token[] } }).color.tokens

// 解出 {引用}，得到某个主题下 token 的最终值。
const value = (name: string, theme: string): string => {
  const raw = tokens.find((token) => token.name === name)!.value[theme]!
  const ref = /^\{(.+)\}$/.exec(raw)
  return ref ? value(ref[1]!, theme) : raw
}

/** 令牌表里写的引用，按生成的 CSS 写法：{status-ok} → var(--status-ok)。 */
const reference = (name: string, theme: string) =>
  tokens.find((token) => token.name === name)!.value[theme]!.replace(/^\{(.+)\}$/, 'var(--$1)')

// WCAG 相对亮度与对比度。
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
// OKLab 明度 L（Björn Ottosson 的 OKLab，线性 sRGB → LMS → 立方根）。
const oklabL = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

describe('Graphite 的色板', () => {
  it('每个主题化的颜色都有 Graphite 的值', () => {
    const missing = tokens.filter((token) => token.value.graphite === undefined).map((token) => token.name)
    expect(missing).toEqual([])
  })

  // KatanaUI #574：工作区与面板同底，分隔层、工具栏、浮层各有自己的中性色。
  it('Graphite 的工作区与面板同底，浮层高于工具栏，分隔层与面板有明度差', () => {
    const level = (id: string) => oklabL(value(id, 'graphite'))
    expect(level('bg-100')).toBe(level('bg-300'))
    expect(level('bg-200') - level('bg-300')).toBeGreaterThanOrEqual(0.03)
    expect(level('bg-400')).toBeGreaterThan(level('bg-200'))
    expect(level('bg-000') - level('bg-300')).toBeGreaterThanOrEqual(0.03)
  })
  it('Graphite 的五个中性底色跟工作台设计系统一致', () => {
    expect(['bg-000', 'bg-100', 'bg-200', 'bg-300', 'bg-400'].map((id) => value(id, 'graphite'))).toEqual([
      '#222222',
      '#000000',
      '#0f0f0f',
      '#000000',
      '#131313',
    ])
  })

  it('文字层在面板主体（bg-300）上 ≥ 12 / 8 / 5：1，装饰层不到 4.5', () => {
    const plate = value('bg-300', 'graphite')
    expect(contrast(value('ink-100', 'graphite'), plate)).toBeGreaterThanOrEqual(12)
    expect(contrast(value('ink-200', 'graphite'), plate)).toBeGreaterThanOrEqual(8)
    expect(contrast(value('ink-300', 'graphite'), plate)).toBeGreaterThanOrEqual(5)
    expect(contrast(value('ink-400', 'graphite'), plate)).toBeLessThan(4.5)
  })

  it('减少透明度下玻璃变成不透明的 bg-400', () => {
    for (const name of ['glass-bg', 'glass-edge']) {
      expect(tokens.find((token) => token.name === name)!.reduced?.graphite).toBeDefined()
    }
    expect(tokens.find((token) => token.name === 'glass-bg')!.reduced!.graphite).toBe('{bg-400}')
  })
})

describe('applyAppearance', () => {
  const fakeRoot = () => {
    const root = {
      dataset: {} as Record<string, string | undefined>,
      style: { removeProperty: () => '', setProperty: () => undefined, colorScheme: '' },
      ownerDocument: { querySelector: () => null },
    }
    return root as unknown as HTMLElement
  }
  // getComputedStyle 在 node 里没有：只测不碰它的部分
  globalThis.getComputedStyle = (() => ({ getPropertyValue: () => '' })) as unknown as typeof getComputedStyle

  it('主题写到 data-theme；设置里的开关或系统的偏好，任一开着就 data-transparency=reduced', () => {
    const root = fakeRoot()
    applyAppearance(
      root,
      { ...DEFAULT_APPEARANCE, theme: 'graphite', updownChoice: 'intl', reduceTransparency: false },
      false,
    )
    expect(root.dataset.theme).toBe('graphite')
    expect(root.dataset.transparency).toBeUndefined()
    applyAppearance(
      root,
      { ...DEFAULT_APPEARANCE, theme: 'graphite', updownChoice: 'intl', reduceTransparency: true },
      false,
    )
    expect(root.dataset.transparency).toBe('reduced')
    applyAppearance(
      root,
      { ...DEFAULT_APPEARANCE, theme: 'console', updownChoice: 'intl', reduceTransparency: false },
      true,
    )
    expect(root.dataset.theme).toBe('console')
    expect(root.dataset.transparency).toBe('reduced')
  })

  it('文字缩放写到 --k-text-scale；不认识的渲染设置退回默认', () => {
    const written: string[][] = []
    const root = fakeRoot()
    root.style.setProperty = (name: string, value: string | null) => void written.push([name, value ?? ''])
    applyAppearance(root, { ...DEFAULT_APPEARANCE, textScale: 1.25 }, false)
    expect(written).toContainEqual(['--k-text-scale', '1.25'])
    expect(decodeAppearance({ frameCap: 75, textScale: '2', snapText: false })).toMatchObject({
      frameCap: 0,
      textScale: 1,
      snapText: false,
    })
  })

  it('涨跌颜色写到 data-updown', () => {
    const root = fakeRoot()
    applyAppearance(
      root,
      { ...DEFAULT_APPEARANCE, theme: 'console', updownChoice: 'cn', reduceTransparency: false },
      false,
    )
    expect(root.dataset.updown).toBe('cn')
    applyAppearance(
      root,
      { ...DEFAULT_APPEARANCE, theme: 'console', updownChoice: 'intl', reduceTransparency: false },
      false,
    )
    expect(root.dataset.updown).toBe('intl')
  })

  it('没选过涨跌颜色：整个界面绿涨红跌，A 股看板那一块自己写红涨绿跌；选过的哪里都照选的', () => {
    const root = fakeRoot()
    applyAppearance(
      root,
      { theme: 'graphite', updownChoice: 'auto', reduceTransparency: false, palette: null, ...DEFAULT_RENDERING },
      false,
    )
    expect(root.dataset.updown).toBe('intl')
    expect([ashareUpDown('auto'), ashareUpDown('intl'), ashareUpDown('cn')]).toEqual(['cn', undefined, undefined])
  })
})

describe('红涨绿跌的 token（@katana-ui/tokens 的 tokens.css）', () => {
  // KatanaUI 0.8.0 把根节点与局部覆盖合并在同一条规则里，仍逐个核对完整选择器。
  const rules = [...tokensCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  const block = (selector: string) => {
    const match = rules.find(([, selectors]) => selectors!.split(',').some((part) => part.trim() === selector))
    expect(match, `${selector} 这一块不在 tokens.css 里`).toBeDefined()
    return match![2]!
  }

  // 默认主题 Graphite 在 :root，Console 是 [data-theme='console'] 的覆盖块（KatanaUI#58）。
  it("data-updown='cn' 把 pnl-up / pnl-down 对调，Console 下也一样", () => {
    for (const selector of [
      ":root[data-updown='cn']",
      ":root[data-theme='console'][data-updown='cn']",
      ":root [data-updown='cn']",
      ":root[data-theme='console'] [data-updown='cn']",
    ]) {
      const body = block(selector)
      const theme = selector.includes('console') ? 'console' : 'graphite'
      expect(body).toContain(`--pnl-up: ${reference('pnl-down', theme)};`)
      expect(body).toContain(`--pnl-down: ${reference('pnl-up', theme)};`)
    }
  })

  it('面积版和发散色阶的深浅档跟着对调，每个主题用自己的色值', () => {
    expect(block(":root[data-updown='cn']")).toContain(`--pnl-up-area: ${value('pnl-down-area', 'graphite')};`)
    expect(block(":root[data-updown='cn']")).toContain(`--div-pos-200: ${value('div-neg-200', 'graphite')};`)
    expect(block(":root[data-theme='console'][data-updown='cn']")).toContain(
      `--div-pos-200: ${value('div-neg-200', 'console')};`,
    )
  })

  it('表示错误、危险的 signal-red 不跟着换', () => {
    for (const selector of [":root[data-updown='cn']", ":root[data-theme='console'][data-updown='cn']"]) {
      expect(block(selector)).not.toMatch(/--signal-(red|green):/)
    }
  })
})

describe('涨跌色不写死绿红', () => {
  const files = [...readdirSync('src/styles'), ...readdirSync('src/ui')]
    .filter((name) => name.endsWith('.css') && name !== 'tokens.css')
    .map((name) => (readdirSync('src/ui').includes(name) ? `src/ui/${name}` : `src/styles/${name}`))

  it('表示涨跌、买卖方向的规则（is-up、is-down、is-buy、is-sell、k-flash-up/down）读 --pnl-*，不直接读 --signal-green / --signal-red', () => {
    const offenders: string[] = []
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      for (const [, selector, body] of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const direction = /\.is-(up|down|buy|sell)\b|k-flash-(up|down)|^\s*(0%|100%)/.test(selector!)
        if (direction && /var\(--signal-(green|red)\)/.test(body!)) offenders.push(`${file}: ${selector!.trim()}`)
      }
    }
    expect(offenders).toEqual([])
  })
})

describe('浅色主题 Paper（#2734）', () => {
  it('设置里能选 Paper，存档里的 paper 读回来还是 paper', () => {
    expect(THEMES.map(([id]) => id)).toContain('paper')
    const saved = JSON.parse(JSON.stringify({ ...DEFAULT_APPEARANCE, theme: 'paper' })) as unknown
    expect(decodeAppearance(saved).theme).toBe('paper')
    // KatanaUI 里还有、应用没开放的主题读回来回默认，不会套上没走查过的配色。
    expect(decodeAppearance({ theme: 'midnight' }).theme).toBe(DEFAULT_THEME)
  })

  it('tokens.css 有 Paper 的主题块与红涨绿跌块', () => {
    expect(tokensCss).toContain(":root[data-theme='paper'] {")
    expect(tokensCss).toContain(":root[data-theme='paper'][data-updown='cn']")
  })

  // bg-000 是地面（面板之间的缝），不放正文；ink-300 在它上面只有 4.07:1，列进了 PR 的「应改 KatanaUI tokens」。
  it('正文三档文字在 Paper 放文字的各层底色（bg-100 到 bg-400）上对比度 ≥ 4.5:1', () => {
    for (const ink of ['ink-100', 'ink-200', 'ink-300']) {
      for (const layer of ['bg-200', 'bg-300', 'bg-400']) {
        expect(contrast(value(ink, 'paper'), value(layer, 'paper')), `${ink} on ${layer}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})

describe('样式不写死黑白（#2734）', () => {
  const files = [...readdirSync('src/styles'), ...readdirSync('src/ui')]
    .filter((name) => name.endsWith('.css'))
    .map((name) => (readdirSync('src/ui').includes(name) ? `src/ui/${name}` : `src/styles/${name}`))

  it('白色 / 黑色透明度、#000、#fff 改读 token；按定义就是黑白的（遮罩、取色器、白高光）上一行注释写明「不随主题换」或「白高光」', () => {
    const offenders: string[] = []
    for (const file of files) {
      const lines = readFileSync(file, 'utf8').split('\n')
      for (const [index, line] of lines.entries()) {
        if (/^\s*(\/\*|\*)/.test(line)) continue
        if (
          !/rgba?\(\s*(255,\s*255,\s*255|0,\s*0,\s*0)\b|rgb\(\s*(255 255 255|0 0 0)\b|#000\b|#fff\b|#000000\b|#ffffff\b/i.test(
            line,
          )
        )
          continue
        const above = lines.slice(Math.max(0, index - 3), index).join('\n')
        if (/不随主题换|白高光/.test(above)) continue
        offenders.push(`${file}:${index + 1}: ${line.trim()}`)
      }
    }
    expect(offenders).toEqual([])
  })
})

describe('快捷买卖钮与下单提交钮同一套买卖色（#3343）', () => {
  // 取某个选择器那条规则里 property 的值；同一选择器可能在几处出现，全部收上来。
  const declared = (file: string, selector: string, property: string) =>
    [
      ...readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .matchAll(/([^{};]+)\{([^{}]*)\}/g),
    ]
      .filter(([, selectors]) => selectors!.split(',').some((part) => part.trim() === selector))
      .flatMap(([, , body]) => [...body!.matchAll(new RegExp(`(?:^|;)\\s*${property}:\\s*([^;]+)`, 'g'))])
      .map(([, found]) => found!.trim())

  it('买是 --bid、卖是 --ask，不用涨跌色', () => {
    const chart = 'src/styles/replay-trading.css'
    expect(declared(chart, '.kc-trade-tile', '--tile')).toEqual(['var(--bid)'])
    expect(declared(chart, '.kc-trade-tile.is-sell', '--tile')).toEqual(['var(--ask)'])
    expect(declared(chart, '.k-btn.kc-ot-submit.is-buy', '--ot-side')).toEqual(['var(--bid)'])
    expect(declared(chart, '.k-btn.kc-ot-submit.is-sell', '--ot-side')).toEqual(['var(--ask)'])
    const desk = 'src/styles/desk-ticket.css'
    expect(declared(desk, '& .kc-ot-submit.is-buy', 'background')).toEqual(['var(--bid)'])
    expect(declared(desk, '& .kc-ot-submit.is-sell', 'background')).toEqual(['var(--ask)'])
  })

  it('涨跌颜色的覆盖块不改 --bid / --ask', () => {
    const blocks = [...tokensCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selectors]) =>
      selectors!.includes('data-updown'),
    )
    expect(blocks.length).toBeGreaterThan(0)
    for (const [, , body] of blocks) expect(body).not.toMatch(/--(bid|ask):/)
  })
})
