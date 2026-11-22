// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { exportedNames, parseSpecifiers, rewriteSource } from './wire-subpaths.mjs'

const names = new Map([
  ['Dataset', 'dataset'],
  ['isDataset', 'dataset'],
  ['PROTOCOL_VERSION', 'protocol'],
  ['CnPool', 'cn/pools'],
  ['Bar', 'datafeed'],
])

describe('wire-subpaths 改写', () => {
  it('按名字所属的模块拆成几行，类型与值导入分开，type / as 原样保留', () => {
    const before = `import { type Dataset, isDataset, PROTOCOL_VERSION as V } from '@katanaview/market/wire'\nimport type { CnPool, Bar } from '@katanaview/market/wire'\n`
    expect(rewriteSource(before, names)).toBe(
      [
        `import { type Dataset, isDataset } from '@katanaview/market/wire/dataset'`,
        `import { PROTOCOL_VERSION as V } from '@katanaview/market/wire/protocol'`,
        `import type { CnPool } from '@katanaview/market/wire/cn/pools'`,
        `import type { Bar } from '@katanaview/market/wire/datafeed'`,
        '',
      ].join('\n'),
    )
  })

  it('同一模块同一种的多条语句合成一行，换行与周围的代码不动', () => {
    const before = `import { a } from './a'\nimport { Dataset } from '@katanaview/market/wire'\nimport { b } from './b'\nimport { isDataset } from '@katanaview/market/wire'\nconst x = 1\n`
    expect(rewriteSource(before, names)).toBe(
      `import { a } from './a'\nimport { Dataset, isDataset } from '@katanaview/market/wire/dataset'\nimport { b } from './b'\nconst x = 1\n`,
    )
  })

  it('照原样保留引号与分号，export-from 也改', () => {
    expect(rewriteSource(`import { Dataset } from "@katanaview/market/wire";`, names)).toBe(
      `import { Dataset } from "@katanaview/market/wire/dataset";`,
    )
    expect(rewriteSource(`export { PROTOCOL_VERSION } from '@katanaview/market/wire'`, names)).toBe(
      `export { PROTOCOL_VERSION } from '@katanaview/market/wire/protocol'`,
    )
  })

  it('幂等，也不碰 import * 与别的包', () => {
    const text = `import * as wire from '@katanaview/market/wire'\nimport { x } from '@katanaview/market'\nimport { Dataset } from '@katanaview/market/wire/dataset'\n`
    expect(rewriteSource(text, names)).toBe(text)
    const once = rewriteSource(`import { Dataset, Bar } from '@katanaview/market/wire'\n`, names)
    expect(rewriteSource(once, names)).toBe(once)
  })

  it('认不出的名字、清单里有注释都报错，不猜', () => {
    expect(() => rewriteSource(`import { Nope } from '@katanaview/market/wire'`, names, 'a.ts')).toThrow(/a\.ts.*Nope/)
    expect(() => parseSpecifiers('a, // 注释\n b', 'a.ts')).toThrow(/注释/)
  })
})

describe('wire 导出表', () => {
  const files: Record<string, string> = {
    'index.ts': `export * from './a.ts'\nexport * from './sub/index.ts'\nexport type { Only } from './b.ts'\nexport type { Bar } from 'other-pkg'\n`,
    'a.ts': `export const one = 1\nexport type Two = number\nexport async function three() {}\n`,
    'b.ts': `export type Only = 1\nexport type Hidden = 2\n`,
    'sub/index.ts': `export * from './c.ts'\n`,
    'sub/c.ts': `export function four() {}\nexport { five as six }\nconst five = 5\n`,
  }
  const read = (file: string) => files[file] ?? ''

  it('顺着 export * 与 export { } from 找到声明的模块，别的包转出的名字算转出它的文件', () => {
    expect(Object.fromEntries(exportedNames('index.ts', read))).toEqual({
      one: 'a',
      Two: 'a',
      three: 'a',
      four: 'sub/c',
      six: 'sub/c',
      Only: 'b',
      Bar: 'index',
    })
  })

  it('真实的总出口：每个名字都解得出来', () => {
    const real = exportedNames('index.ts')
    expect(real.size).toBeGreaterThan(300)
    expect(real.get('Datafeed')).toBe('datafeed')
    expect(real.get('PROTOCOL_VERSION')).toBeDefined()
  })
})
