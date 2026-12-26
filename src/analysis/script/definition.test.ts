// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { MARKER_POSITIONS, MARKER_SHAPES, parseScript, readWords, type DefinitionWord } from './definition'

const ok = {
  title: 'EMA 21',
  outputs: [{ title: 'EMA', kind: 'line', color: '#e85a12' }],
  source: 'export function onBar(): void {}',
}

beforeAll(() => activateLocale('zh-CN'))

describe('指标脚本的声明', () => {
  it('合规的声明：overlay 默认叠在主图上', () => {
    expect(parseScript(JSON.stringify(ok))).toEqual({ ok: true, definition: { ...ok, overlay: true, inputs: [] } })
  })

  it('逐项说出不合规的地方', () => {
    const check = parseScript(
      JSON.stringify({ title: '', outputs: [{ title: 'x', kind: 'pie', color: 'red' }], source: '' }),
    )
    expect(check.ok).toBe(false)
    if (!check.ok) expect(check.problems).toHaveLength(4)
  })

  it('参数照 Pine 的 input：int、float 不给 min、max 时不限，step 有默认；bool、enum 原样', () => {
    const check = parseScript(
      JSON.stringify({
        ...ok,
        inputs: [
          { key: 'length', title: '长度', type: 'int', default: 20, min: 1, max: 500 },
          { key: 'k', title: '倍数', type: 'float', default: 2 },
          { key: 'fill', title: '填充', type: 'bool', default: true },
          { key: 'ma', title: '均线', type: 'enum', default: 'EMA', options: ['SMA', 'EMA'] },
        ],
      }),
    )
    expect(check.ok && check.definition.inputs).toEqual([
      { key: 'length', title: '长度', type: 'int', default: 20, min: 1, max: 500, step: 1 },
      { key: 'k', title: '倍数', type: 'float', default: 2, min: -1e9, max: 1e9, step: 0.1 },
      { key: 'fill', title: '填充', type: 'bool', default: true },
      { key: 'ma', title: '均线', type: 'enum', default: 'EMA', options: ['SMA', 'EMA'] },
    ])
  })

  it('参数不合规的逐项说：键重复或占了颜色的名字、默认值越界、选项里没有默认值', () => {
    const problems = (inputs: unknown[]) => {
      const check = parseScript(JSON.stringify({ ...ok, inputs }))
      return check.ok ? [] : check.problems
    }
    expect(problems([{ key: 'color_0', title: 'c', type: 'int', default: 1 }])).toHaveLength(1)
    expect(
      problems([
        { key: 'a', title: 'a', type: 'int', default: 1 },
        { key: 'a', title: 'b', type: 'int', default: 1 },
      ]),
    ).toHaveLength(1)
    expect(problems([{ key: 'n', title: 'n', type: 'int', default: 1.5 }])).toHaveLength(1)
    expect(problems([{ key: 'n', title: 'n', type: 'int', default: 9, min: 1, max: 5 }])).toHaveLength(1)
    expect(problems([{ key: 'm', title: 'm', type: 'enum', default: 'X', options: ['A', 'B'] }])).toHaveLength(1)
    expect(problems([{ key: 'm', title: 'm', type: 'text', default: 'X' }])).toHaveLength(1)
  })

  it('不是 JSON、太长都不收', () => {
    expect(parseScript('{').ok).toBe(false)
    expect(parseScript(' '.repeat(40_000)).ok).toBe(false)
  })

  it('切到英文时原因写英文', async () => {
    await activateLocale('en')
    const check = parseScript('[]')
    expect(check).toEqual({ ok: false, problems: ['The definition must be an object'] })
    await activateLocale('zh-CN')
  })
})

describe('声明的词表', () => {
  it('顶层词能读到整份原始定义（要引用别的字段的词靠它），并按表的顺序报错', () => {
    const peek: DefinitionWord = {
      name: 'peek',
      note: '测试用',
      read: (raw, record) =>
        Array.isArray(record.outputs) && raw === record.outputs.length
          ? { value: raw, problems: [] }
          : { problems: ['peek 要等于 outputs 的个数'] },
    }
    expect(readWords([peek], { peek: 2, outputs: [{}, {}] })).toEqual({ read: { peek: 2 }, problems: [] })
    expect(readWords([peek], { peek: 1, outputs: [{}, {}] }).problems).toEqual(['peek 要等于 outputs 的个数'])
  })
})

describe('隐藏槽、填充、水平线与水平区间', () => {
  const inputs = [
    { key: 'lower', title: '下界', type: 'int', default: 30 },
    { key: 'upper', title: '上界', type: 'float', default: 70 },
    { key: 'on', title: '开', type: 'bool', default: true },
    { key: 'ma', title: '均线', type: 'enum', default: 'A', options: ['A', 'B'] },
  ]
  const outputs = [
    { title: '上', kind: 'line', color: '#111111' },
    { title: '下', kind: 'step', color: '#222222' },
    { title: '隐', kind: 'none' },
    { title: '柱', kind: 'histogram', color: '#333333' },
  ]
  const check = (extra: object) => parseScript(JSON.stringify({ ...ok, inputs, outputs, ...extra }))
  const problems = (extra: object) => {
    const result = check(extra)
    return result.ok ? [] : result.problems
  }

  it('旧声明读出来没有新字段（只有原来的那几项）', () => {
    const result = parseScript(JSON.stringify(ok))
    expect(result.ok && Object.keys(result.definition).sort()).toEqual([
      'inputs',
      'outputs',
      'overlay',
      'source',
      'title',
    ])
  })

  it('none：可以不写 color，读成占位色；仍要 title', () => {
    const result = check({})
    expect(result.ok && result.definition.outputs[2]).toEqual({ title: '隐', kind: 'none', color: '#808080' })
    expect(problems({ outputs: [{ kind: 'none' }] })[0]).toContain('输出 0 的 title')
    expect(problems({ outputs: [{ title: 'x', kind: 'line' }] })[0]).toContain('输出 0 的 color')
  })

  it('fills：from、to 是 line、step、none 的槽，opacity 默认 0.15', () => {
    const result = check({
      fills: [
        { from: 0, to: 2, color: '#123456' },
        { from: 1, to: 0, color: '#123456', opacity: 0.5 },
      ],
    })
    expect(result.ok && result.definition.fills).toEqual([
      { from: 0, to: 2, color: '#123456', opacity: 0.15 },
      { from: 1, to: 0, color: '#123456', opacity: 0.5 },
    ])
  })

  it('fills 不合规的点名字段：序号越界、槽的画法不对、没有颜色、透明度越界、超过 8 个', () => {
    const fill = { from: 0, to: 1, color: '#123456' }
    expect(problems({ fills: [{ ...fill, from: 9 }] })[0]).toContain('fills[0].from')
    expect(problems({ fills: [{ ...fill, to: 3 }] })[0]).toContain('fills[0].to')
    expect(problems({ fills: [fill, { ...fill, from: 1.5 }] })[0]).toContain('fills[1].from')
    expect(problems({ fills: [{ from: 0, to: 1 }] })[0]).toContain('fills[0].color')
    expect(problems({ fills: [{ ...fill, opacity: 2 }] })[0]).toContain('fills[0].opacity')
    expect(problems({ fills: Array.from({ length: 9 }, () => fill) })[0]).toContain('fills 要是最多 8 项')
    expect(problems({ fills: 'x' })[0]).toContain('fills 要是最多 8 项')
  })

  it('levels：值是数或 @key（指向 int、float 参数）；dashed 要是布尔', () => {
    const result = check({
      levels: [
        { value: 50, color: '#123456' },
        { value: '@upper', color: '#123456', dashed: true },
      ],
    })
    expect(result.ok && result.definition.levels).toEqual([
      { value: 50, color: '#123456', dashed: false },
      { value: '@upper', color: '#123456', dashed: true },
    ])
    expect(problems({ levels: [{ value: 1, color: '#123456', dashed: 'yes' }] })[0]).toContain('levels[0].dashed')
  })

  it('@key 指向 bool、enum、不存在的参数，或只是个字符串时报错并点名字段', () => {
    for (const value of ['@on', '@ma', '@nope', 'x', '@']) {
      const found = problems({ levels: [{ value, color: '#123456' }] })
      expect(found, value).toHaveLength(1)
      expect(found[0]).toContain('levels[0].value')
    }
    expect(problems({ levels: Array.from({ length: 9 }, () => ({ value: 1, color: '#123456' })) })[0]).toContain(
      'levels 要是最多 8 项',
    )
  })

  it('level_bands：from、to 同 levels 的 value，opacity 默认 0.1，最多 4 个', () => {
    const result = check({ level_bands: [{ from: '@lower', to: '@upper', color: '#123456' }] })
    expect(result.ok && result.definition.level_bands).toEqual([
      { from: '@lower', to: '@upper', color: '#123456', opacity: 0.1 },
    ])
    expect(problems({ level_bands: [{ from: '@on', to: 70, color: '#123456' }] })[0]).toContain('level_bands[0].from')
    expect(problems({ level_bands: [{ from: 30, to: '@nope', color: '#123456' }] })[0]).toContain('level_bands[0].to')
    const band = { from: 30, to: 70, color: '#123456' }
    expect(problems({ level_bands: Array.from({ length: 5 }, () => band) })[0]).toContain('level_bands 要是最多 4 项')
  })

  it('参数的键不能占颜色参数的开头（fill_、level_、lband_、obj_ 与 color_）', () => {
    for (const key of ['fill_a', 'level_a', 'lband_a', 'color_a', 'obj_a'])
      expect(problems({ inputs: [{ key, title: 'k', type: 'int', default: 1 }] }), key).toHaveLength(1)
  })
})

describe('按根着色 color_by 与 colors', () => {
  const palette = ['#ef5350', '#26a69a']
  const outputs = (first: object) => [
    { title: '柱', kind: 'histogram', color: '#333333', ...first },
    { title: '隐', kind: 'none' },
    { title: '线', kind: 'line', color: '#444444' },
  ]
  const check = (first: object) => parseScript(JSON.stringify({ ...ok, outputs: outputs(first) }))
  const problems = (first: object) => {
    const result = check(first)
    return result.ok ? [] : result.problems
  }

  it('每种会画的输出都能用：读出 color_by 与 colors，原样保留', () => {
    for (const kind of ['line', 'step', 'histogram', 'columns', 'circles', 'marker']) {
      const result = check({ kind, color_by: 1, colors: palette })
      expect(result.ok && result.definition.outputs[0], kind).toMatchObject({ kind, color_by: 1, colors: palette })
    }
  })

  it('不写时读出来没有这两个字段（旧声明不变）', () => {
    const result = check({})
    expect(result.ok && Object.keys(result.definition.outputs[0]).sort()).toEqual(['color', 'kind', 'title'])
  })

  it('color_by 不合规的点名字段：none 上不能写、指向自己、指向越界或不是整数、没给 colors', () => {
    const none = parseScript(
      JSON.stringify({
        ...ok,
        outputs: [
          { title: 'n', kind: 'none', color_by: 1, colors: palette },
          { title: 'm', kind: 'none' },
        ],
      }),
    )
    expect(!none.ok && none.problems.some((problem) => problem.includes('输出 0 的 color_by 不能写'))).toBe(true)
    expect(problems({ color_by: 0, colors: palette })).toEqual(['输出 0 的 color_by 不能指向自己'])
    for (const color_by of [3, -1, 1.5, '1', null])
      expect(problems({ color_by, colors: palette })[0], String(color_by)).toContain('输出 0 的 color_by 要是')
    expect(problems({ color_by: 1 })).toEqual(['输出 0 给了 color_by，还要给 colors（调色板）'])
  })

  it('colors 不合规的点名字段：没给 color_by、空的、超过 8 色、不是 #rrggbb', () => {
    expect(problems({ colors: palette })).toEqual(['输出 0 给了 colors，还要给 color_by（按哪个槽的值取色）'])
    expect(problems({ color_by: 1, colors: [] })[0]).toContain('输出 0 的 colors 要有 1 到 8 个')
    expect(problems({ color_by: 1, colors: Array.from({ length: 9 }, () => '#123456') })[0]).toContain(
      '输出 0 的 colors',
    )
    expect(problems({ color_by: 1, colors: Array.from({ length: 8 }, () => '#123456') })).toEqual([])
    expect(problems({ color_by: 1, colors: ['#123456', 'red'] })[0]).toContain('输出 0 的 colors')
    expect(problems({ color_by: 1, colors: '#123456' })[0]).toContain('输出 0 的 colors')
  })

  it('参数的键占不了调色板的键：color_ 开头的都不收', () => {
    expect(problems({ inputs: [] })).toEqual([])
    const bad = parseScript(
      JSON.stringify({ ...ok, inputs: [{ key: 'color_0_1', title: 'k', type: 'int', default: 1 }] }),
    )
    expect(bad.ok).toBe(false)
  })
})

describe('标记的形状、位置与文字，顶层 precision', () => {
  const check = (first: object, extra: object = {}) =>
    parseScript(
      JSON.stringify({
        ...ok,
        ...extra,
        outputs: [
          { title: 'M', kind: 'marker', color: '#123456', ...first },
          { title: 'L', kind: 'line', color: '#654321' },
        ],
      }),
    )
  const problems = (first: object, extra: object = {}) => {
    const result = check(first, extra)
    return result.ok ? [] : result.problems
  }

  it('marker 读出 shape、position、text 与 precision，原样保留；没写的没有这些字段', () => {
    const result = check({ shape: 'label', position: 'above', text: 'High {value}' }, { precision: 2 })
    expect(result.ok && result.definition.outputs[0]).toMatchObject({
      shape: 'label',
      position: 'above',
      text: 'High {value}',
    })
    expect(result.ok && result.definition.precision).toBe(2)
    const plain = check({})
    expect(plain.ok && Object.keys(plain.definition.outputs[0]).sort()).toEqual(['color', 'kind', 'title'])
    expect(plain.ok && 'precision' in plain.definition).toBe(false)
  })

  it('十种形状与三个位置都收', () => {
    for (const shape of MARKER_SHAPES) expect(problems({ shape }), shape).toEqual([])
    for (const position of MARKER_POSITIONS) expect(problems({ position }), position).toEqual([])
  })

  it('不支持的 shape、position、过长或空的 text：点名字段', () => {
    expect(problems({ shape: 'star' })[0]).toContain('输出 0 的 shape 只能是')
    expect(problems({ position: 'left' })[0]).toContain('输出 0 的 position 只能是')
    expect(problems({ text: 'x'.repeat(25) })[0]).toContain('输出 0 的 text 要是 1 到 24 个字')
    expect(problems({ text: '' })[0]).toContain('输出 0 的 text')
    expect(problems({ text: 5 })[0]).toContain('输出 0 的 text')
    expect(problems({ text: 'x'.repeat(24) })).toEqual([])
    // 按字数不按 UTF-16 单元：24 个带代理对的字符也收。
    expect(problems({ text: '😀'.repeat(24) })).toEqual([])
  })

  it('别的 kind 上写 shape、position、text 一律拒绝并点名字段', () => {
    for (const kind of ['line', 'step', 'histogram', 'columns', 'circles', 'none'])
      for (const field of [
        ['shape', 'square'],
        ['position', 'above'],
        ['text', 'a'],
      ] as const) {
        const result = parseScript(
          JSON.stringify({ ...ok, outputs: [{ title: 'X', kind, color: '#123456', [field[0]]: field[1] }] }),
        )
        expect(!result.ok && result.problems, `${kind}.${field[0]}`).toEqual([
          `输出 0 的 ${field[0]} 不能写：kind 是 ${kind}，这个词只用于 marker`,
        ])
      }
  })

  it('precision：0 到 8 的整数', () => {
    for (const precision of [0, 2, 8]) expect(problems({}, { precision }), String(precision)).toEqual([])
    for (const precision of [-1, 9, 1.5, '2', null, Number.NaN])
      expect(problems({}, { precision })[0], String(precision)).toBe('precision 要是 0 到 8 的整数')
  })
})

describe('输出平移 offset', () => {
  const outputs = (...items: object[]) => [...items]
  const check = (list: object[], top: object = {}) => parseScript(JSON.stringify({ ...ok, ...top, outputs: list }))
  const problems = (list: object[], top: object = {}) => {
    const result = check(list, top)
    return result.ok ? [] : result.problems
  }
  const line = { title: 'L', kind: 'line', color: '#123456' }

  it('每种会画的输出都能用：读出 offset，原样保留（-500 到 500 的整数，0 也行）', () => {
    for (const kind of ['line', 'step', 'histogram', 'columns', 'circles', 'marker', 'background', 'paint'])
      for (const offset of [-500, -5, 0, 26, 500]) {
        const result = check(
          outputs({
            ...line,
            kind,
            offset,
            ...(kind === 'background' || kind === 'paint' ? { colors: ['#112233'] } : {}),
          }),
        )
        expect(result.ok && result.definition.outputs[0], `${kind} ${offset}`).toMatchObject({ kind, offset })
      }
  })

  it('不写时读出来没有这个字段（旧声明不变）', () => {
    const result = check(outputs(line))
    expect(result.ok && Object.keys(result.definition.outputs[0]).sort()).toEqual(['color', 'kind', 'title'])
  })

  it('offset 不合规的点名字段：不是整数、超出范围、写在 none 上', () => {
    for (const offset of [501, -501, 1.5, '3', null, Number.NaN])
      expect(problems(outputs({ ...line, offset }))[0], String(offset)).toBe('输出 0 的 offset 要是 -500 到 500 的整数')
    expect(problems(outputs({ title: 'n', kind: 'none', offset: -2 }))).toEqual([
      '输出 0 的 offset 不能写：kind 是 none，这个词只用于 line、step、histogram、columns、circles、marker、background、paint、candles',
    ])
  })

  it('fills 两条边 offset 必须相同（没写算 0；none 不能写所以算 0），不同就点名 fills 的字段', () => {
    const fill = { from: 0, to: 1, color: '#123456' }
    const pair = (a: object, b: object) => outputs({ ...line, ...a }, { ...line, title: 'M', ...b })
    expect(problems(pair({ offset: 3 }, { offset: 3 }), { fills: [fill] })).toEqual([])
    expect(problems(pair({}, { offset: 0 }), { fills: [fill] })).toEqual([])
    expect(problems(pair({ offset: 3 }, { offset: -3 }), { fills: [fill] })).toEqual([
      'fills[0].from 与 fills[0].to 指向的两个输出，offset 要相同（现在是 3 和 -3）',
    ])
    expect(problems(pair({ offset: 3 }, {}), { fills: [fill] })[0]).toContain('fills[0].from')
    // 一边是 none（不能平移）：另一边平移了就不同。
    expect(problems(outputs({ ...line, offset: 2 }, { title: 'n', kind: 'none' }), { fills: [fill] })[0]).toContain(
      'offset 要相同',
    )
    // offset 自己不合规时由 offset 词报，fills 不重复报。
    expect(problems(pair({ offset: 1.5 }, { offset: 2 }), { fills: [fill] })).toEqual([
      '输出 0 的 offset 要是 -500 到 500 的整数',
    ])
  })
})

describe('按根背景 background 与 K 线涂色 paint', () => {
  const check = (list: object[]) => parseScript(JSON.stringify({ ...ok, outputs: list }))
  const problems = (list: object[]) => {
    const result = check(list)
    return result.ok ? [] : result.problems
  }
  const palette = ['#112233', '#445566']

  it('只给 colors 就合规：color 可以不写，读出来是占位灰；每种最多 8 色', () => {
    for (const kind of ['background', 'paint']) {
      const result = check([{ title: 'P', kind, colors: palette }])
      expect(result.ok && result.definition.outputs[0], kind).toEqual({
        title: 'P',
        kind,
        color: '#808080',
        colors: palette,
        ...(kind === 'background' ? { opacity: 0.1 } : {}),
      })
    }
    const eight = Array.from({ length: 8 }, (_, index) => `#00000${index}`)
    expect(problems([{ title: 'P', kind: 'paint', colors: eight }])).toEqual([])
  })

  it('写了 color 也收（不画线，用不上）', () => {
    expect(problems([{ title: 'P', kind: 'background', color: '#123456', colors: palette }])).toEqual([])
  })

  it('opacity 只用于 background，默认 0.1；写在别的 kind（含 paint）上统一拒绝；不在 0 到 1 的点名字段', () => {
    for (const opacity of [0, 0.5, 1]) {
      const result = check([{ title: 'B', kind: 'background', colors: palette, opacity }])
      expect(result.ok && result.definition.outputs[0].opacity).toBe(opacity)
    }
    for (const kind of ['line', 'paint', 'marker', 'none'])
      expect(
        problems([
          { title: 'X', kind, color: '#123456', colors: kind === 'paint' ? palette : undefined, opacity: 0.5 },
        ]),
      ).toEqual([`输出 0 的 opacity 不能写：kind 是 ${kind}，这个词只用于 background`])
    for (const opacity of [-0.1, 1.1, '0.5', null, Number.NaN])
      expect(problems([{ title: 'B', kind: 'background', colors: palette, opacity }]), String(opacity)).toEqual([
        '输出 0 的 opacity 要是 0 到 1 的数（默认 0.1）',
      ])
  })

  it('没给 colors 报错并点名输出与字段', () => {
    for (const kind of ['background', 'paint'])
      expect(problems([{ title: 'P', kind }]), kind).toEqual([
        `输出 0 的 kind 是 ${kind}，要给 colors（调色板，1 到 8 个颜色）`,
      ])
  })

  it('colors 不合规：空、超过 8 色、不是 #rrggbb', () => {
    const nine = Array.from({ length: 9 }, (_, index) => `#00000${index}`)
    for (const colors of [[], nine, ['red'], 'x'])
      expect(problems([{ title: 'P', kind: 'paint', colors }])[0], JSON.stringify(colors)).toBe(
        '输出 0 的 colors 要有 1 到 8 个 #rrggbb 形式的颜色',
      )
  })

  it('color_by 写在这两种上报错（它们自己的值就是下标），shape、position、text 也不行', () => {
    for (const kind of ['background', 'paint']) {
      const list = [
        { title: 'P', kind, colors: palette, color_by: 1 },
        { title: 'H', kind: 'none' },
      ]
      expect(problems(list), kind).toEqual([
        `输出 0 的 color_by 不能写：kind 是 ${kind}，这个词只用于 line、step、histogram、columns、circles、marker、candles`,
      ])
      expect(problems([{ title: 'P', kind, colors: palette, shape: 'label' }])[0], kind).toContain('shape 不能写')
    }
  })

  it('别的 kind 上 colors 仍要和 color_by 成对', () => {
    expect(problems([{ title: 'L', kind: 'line', color: '#123456', colors: palette }])[0]).toBe(
      '输出 0 给了 colors，还要给 color_by（按哪个槽的值取色）',
    )
    expect(problems([{ title: 'N', kind: 'none', colors: palette }])[0]).toContain('colors 不能写')
  })
})

describe('K 线输出 candles', () => {
  const check = (list: object[]) => parseScript(JSON.stringify({ ...ok, outputs: list }))
  const problems = (list: object[]) => {
    const result = check(list)
    return result.ok ? [] : result.problems
  }
  const hidden = (title: string) => ({ title, kind: 'none' })
  const candles = (extra: object = {}) => ({ title: 'C', kind: 'candles', ohlc: [1, 2, 3], ...extra })
  const four = [candles(), hidden('O'), hidden('H'), hidden('L')]

  it('合规：color 可以不写（读成占位灰），ohlc 原样读出；offset、color_by 与 colors 也能用', () => {
    const result = check(four)
    expect(result.ok && result.definition.outputs[0]).toEqual({
      title: 'C',
      kind: 'candles',
      color: '#808080',
      ohlc: [1, 2, 3],
    })
    expect(problems([candles({ offset: -3 }), ...four.slice(1)])).toEqual([])
    expect(problems([candles({ color_by: 1, colors: ['#112233', '#445566'] }), ...four.slice(1)])).toEqual([])
    // 槽的顺序随意：隐藏槽可以排在 candles 前面。
    expect(problems([hidden('O'), hidden('H'), hidden('L'), candles({ ohlc: [0, 1, 2] })])).toEqual([])
  })

  it('没给 ohlc 报错并点名字段', () => {
    expect(problems([{ title: 'C', kind: 'candles' }, ...four.slice(1)])).toEqual([
      '输出 0 的 ohlc 要是 [开的槽, 高的槽, 低的槽]：三个 outputs 的序号（0 到 3 的整数）',
    ])
  })

  it('ohlc 不是三个整数序号：个数不对、不是整数、越界、不是清单', () => {
    for (const ohlc of [[1, 2], [1, 2, 3, 3], [1, 2, 1.5], ['1', 2, 3], [1, 2, 4], [-1, 2, 3], 1, null])
      expect(problems([candles({ ohlc }), ...four.slice(1)]), JSON.stringify(ohlc)).toEqual([
        '输出 0 的 ohlc 要是 [开的槽, 高的槽, 低的槽]：三个 outputs 的序号（0 到 3 的整数）',
      ])
  })

  it('ohlc 指向自己：点名字段', () => {
    expect(problems([candles({ ohlc: [0, 2, 3] }), ...four.slice(1)])).toEqual(['输出 0 的 ohlc 不能指向自己'])
  })

  it('ohlc 指向的不是 none 槽：点名是哪一个', () => {
    const list = [candles(), hidden('O'), { title: 'H', kind: 'line', color: '#123456' }, hidden('L')]
    expect(problems(list)).toEqual(['输出 0 的 ohlc 指向的输出 2 不是 none（开、高、低要放在 kind 为 none 的输出里）'])
  })

  it('ohlc 写在别的 kind 上统一拒绝，点名字段与适用的 kind', () => {
    for (const kind of ['line', 'marker', 'none', 'paint', 'background'])
      expect(
        problems([
          {
            title: 'X',
            kind,
            color: '#123456',
            ...(kind === 'paint' || kind === 'background' ? { colors: ['#112233'] } : {}),
            ohlc: [1, 2, 3],
          },
          ...four.slice(1),
        ]),
        kind,
      ).toEqual([`输出 0 的 ohlc 不能写：kind 是 ${kind}，这个词只用于 candles`])
  })

  it('不用 candles 的声明不需要 ohlc（旧声明不变）', () => {
    expect(problems([{ title: 'L', kind: 'line', color: '#123456' }])).toEqual([])
  })
})

describe('objects：跨好几根的对象的种类', () => {
  const segment = { title: 'Swing', kind: 'segment', color: '#ffd600' }
  const rect = { title: 'Range', kind: 'rect', color: '#2962ff' }
  const check = (objects: unknown) => parseScript(JSON.stringify({ ...ok, objects }))
  const problems = (objects: unknown) => {
    const result = check(objects)
    return result.ok ? [] : result.problems
  }

  it('线段：线宽默认 1、不画虚线、不延伸；写了的原样读出', () => {
    const result = check([segment, { ...segment, width: 2, dashed: true, extend: 'right' }])
    expect(result.ok && result.definition.objects).toEqual([
      { title: 'Swing', kind: 'segment', color: '#ffd600', width: 1, dashed: false, extend: 'none' },
      { title: 'Swing', kind: 'segment', color: '#ffd600', width: 2, dashed: true, extend: 'right' },
    ])
  })

  it('区间框：填充不透明度默认 0.15；text 可不写', () => {
    const result = check([rect, { ...rect, opacity: 0.4, text: 'IB', width: 3 }])
    expect(result.ok && result.definition.objects).toEqual([
      { title: 'Range', kind: 'rect', color: '#2962ff', width: 1, dashed: false, opacity: 0.15 },
      { title: 'Range', kind: 'rect', color: '#2962ff', width: 3, dashed: false, opacity: 0.4, text: 'IB' },
    ])
  })

  it('没写 objects 的声明读出来没有这个字段（旧声明一字不差）', () => {
    const result = parseScript(JSON.stringify(ok))
    expect(result.ok && 'objects' in result.definition).toBe(false)
  })

  it('逐项点名不合规的字段', () => {
    expect(problems([{ ...segment, kind: 'pie' }])[0]).toContain('objects[0].kind')
    expect(problems([{ ...segment, color: 'red' }])[0]).toContain('objects[0].color')
    expect(problems([{ ...segment, title: '' }])[0]).toContain('objects[0].title')
    for (const width of [0, 0.5, 5, '2'])
      expect(problems([{ ...segment, width }])[0], String(width)).toContain('objects[0].width')
    expect(problems([{ ...segment, dashed: 'yes' }])[0]).toContain('objects[0].dashed')
    expect(problems([{ ...segment, extend: 'left' }])[0]).toContain('objects[0].extend')
    expect(problems([{ ...rect, opacity: 1.5 }])[0]).toContain('objects[0].opacity')
    expect(problems([{ ...rect, text: '' }])[0]).toContain('objects[0].text')
    expect(problems([{ ...rect, text: 'x'.repeat(25) }])[0]).toContain('objects[0].text')
    expect(problems([segment, { ...rect, color: 'x' }])[0]).toContain('objects[1].color')
  })

  it('extend 只 segment 能写，opacity 与 text 只 rect 能写，写在另一种上报错', () => {
    expect(problems([{ ...rect, extend: 'right' }])[0]).toContain('objects[0].extend 不能写')
    expect(problems([{ ...segment, opacity: 0.2 }])[0]).toContain('objects[0].opacity 不能写')
    expect(problems([{ ...segment, text: 'x' }])[0]).toContain('objects[0].text 不能写')
  })

  it('最多 8 种，要是清单', () => {
    expect(check(Array.from({ length: 8 }, () => segment)).ok).toBe(true)
    expect(problems(Array.from({ length: 9 }, () => segment))[0]).toContain('objects 要是最多 8 项')
    expect(problems('x')[0]).toContain('objects 要是最多 8 项')
  })
})

describe('策略设置（决策记录 2026-11-15「脚本策略接口」）', () => {
  it('没写 strategy 是指标；写了空对象按 Pine 的默认补齐', () => {
    const plain = parseScript(JSON.stringify(ok))
    expect(plain.ok && plain.definition.strategy).toBeUndefined()
    const check = parseScript(JSON.stringify({ ...ok, strategy: {} }))
    expect(check.ok && check.definition.strategy).toEqual({
      initial_capital: 1_000_000,
      commission_percent: null,
      slippage_ticks: 0,
      qty_type: 'fixed',
      qty_value: 1,
      signals: [],
    })
  })

  it('逐项拒绝越界的设置', () => {
    const check = parseScript(
      JSON.stringify({
        ...ok,
        strategy: {
          initial_capital: 0,
          commission_percent: 50,
          slippage_ticks: 1.5,
          qty_type: 'all_in',
          qty_value: -1,
          signals: [''],
        },
      }),
    )
    expect(check.ok).toBe(false)
    if (!check.ok) expect(check.problems).toHaveLength(6)
    const percent = parseScript(JSON.stringify({ ...ok, strategy: { qty_type: 'percent_of_equity', qty_value: 120 } }))
    expect(percent.ok).toBe(false)
  })
})
