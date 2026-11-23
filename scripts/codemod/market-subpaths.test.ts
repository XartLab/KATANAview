// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { exportedNames, rewriteSource } from './barrel-subpaths.mjs'
import { marketNames } from './market-subpaths.mjs'

const BARREL = '@katanaview/market'
const names = new Map([
  ['Instrument', 'catalog'],
  ['withDerivatives', 'with-derivatives'],
  ['isMessage', 'wire/message'],
  ['Bar', 'datafeed'],
])

describe('market-subpaths 改写', () => {
  it('根出口按名字所属的模块拆成几行，wire/message 落在已有的 wire 子路径上', () => {
    const before = `import { type Instrument, withDerivatives } from '@katanaview/market'\nimport type { Bar } from '@katanaview/market'\nimport { isMessage } from '@katanaview/market'\n`
    expect(rewriteSource(before, names, BARREL)).toBe(
      [
        `import { type Instrument } from '@katanaview/market/catalog'`,
        `import { withDerivatives } from '@katanaview/market/with-derivatives'`,
        `import type { Bar } from '@katanaview/market/datafeed'`,
        `import { isMessage } from '@katanaview/market/wire/message'`,
        '',
      ].join('\n'),
    )
  })

  it('幂等，也不碰子路径、wire 出口与 sim', () => {
    const text = `import { a } from '@katanaview/market/catalog'\nimport { b } from '@katanaview/market/wire'\nimport { c } from '@katanaview/market/sim'\nimport * as m from '@katanaview/market'\n`
    expect(rewriteSource(text, names, BARREL)).toBe(text)
    const once = rewriteSource(`import { Instrument, Bar } from '@katanaview/market'\n`, names, BARREL)
    expect(rewriteSource(once, names, BARREL)).toBe(once)
  })

  it('没写扩展名的相对导出也能解，目录要落到 index.ts', () => {
    const files: Record<string, string> = {
      'index.ts': `export * from './a'\nexport * from './dir'\nexport { two } from './b'\n`,
      'a.ts': `export const one = 1\n`,
      'b.ts': `export const two = 2\nexport const hidden = 3\n`,
      'dir/index.ts': `export const three = 3\n`,
    }
    expect(Object.fromEntries(exportedNames('index.ts', (file) => files[file]))).toEqual({
      one: 'a',
      two: 'b',
      three: 'dir/index',
    })
  })
})

describe('市场包根出口的导出表', () => {
  const real = marketNames()

  it('每个名字都解得出来，行情类型有自己的模块', () => {
    expect(real.size).toBeGreaterThan(100)
    expect(real.get('Bar')).toBe('datafeed')
    expect(real.get('isMessage')).toBe('wire/message')
  })

  it('每个名字所属的模块都是 packages/market/src 下真有的文件，子路径 @katanaview/market/<模块> 经 package.json 的 ./* 接得上', () => {
    const src = join(import.meta.dirname, '../../packages/market/src')
    const files = new Set(
      readdirSync(src, { recursive: true, encoding: 'utf8' }).map((file) => file.replaceAll('\\', '/')),
    )
    for (const module of new Set(real.values())) expect(files.has(`${module}.ts`), module).toBe(true)
    // 开发用 exports 由 packages/market/vite.config.ts 的 customExports 写进 package.json（`vp pack` 会按它重写）。
    const { exports } = JSON.parse(readFileSync(join(src, '../package.json'), 'utf8'))
    expect(exports['./*']).toBe('./src/*.ts')
    expect(exports['./wire/*']).toBe('./src/wire/*.ts')
  })
})
