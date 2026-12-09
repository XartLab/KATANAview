// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { createSourceResolver, katanauiSourcePlugin, sourceEntry, splitSpecifier } from './katanaui-source-plugin.ts'

function fakeKatanaUI(): string {
  const root = mkdtempSync(join(tmpdir(), 'katanaui-'))
  const write = (dir: string, exports: unknown) => {
    mkdirSync(join(root, dir), { recursive: true })
    writeFileSync(join(root, dir, 'package.json'), JSON.stringify({ exports }))
  }
  write('packages/react', {
    '.': { types: './lib/index.d.ts', source: './src/index.ts', default: './lib/index.js' },
    './quant/format': { source: './src/lib/chart/format/index.ts', default: './lib/x.js' },
    './ui.css': './src/ui.css',
    './only-built': { default: './lib/only.js' },
  })
  write('packages/tokens', { './tokens.css': './src/tokens.css' })
  write('packages/logos', { '.': { 'katana-source': './src/index.ts', default: './lib/index.js' } })
  return root
}

describe('katanaui-source-plugin', () => {
  it('拆导入：包名本身是 "."，子路径加 "./"；别的包不接管', () => {
    expect(splitSpecifier('@katana-ui/react')).toEqual({ name: '@katana-ui/react', subpath: '.' })
    expect(splitSpecifier('@katana-ui/react/quant/format')).toEqual({
      name: '@katana-ui/react',
      subpath: './quant/format',
    })
    expect(splitSpecifier('@katana-ui/reactive')).toBeUndefined()
    expect(splitSpecifier('react')).toBeUndefined()
  })

  it('取源码入口：字符串原样，对象取 source 或 katana-source，都没有交回默认解析', () => {
    expect(sourceEntry('./src/ui.css')).toBe('./src/ui.css')
    expect(sourceEntry({ source: './src/a.ts', default: './lib/a.js' })).toBe('./src/a.ts')
    expect(sourceEntry({ 'katana-source': './src/b.ts', default: './lib/b.js' })).toBe('./src/b.ts')
    expect(sourceEntry({ default: './lib/c.js' })).toBeUndefined()
  })

  it('解析到克隆里的源码文件', () => {
    const root = fakeKatanaUI()
    const resolve = createSourceResolver(root)
    expect(resolve('@katana-ui/react')).toBe(join(root, 'packages/react/src/index.ts'))
    expect(resolve('@katana-ui/react/quant/format')).toBe(join(root, 'packages/react/src/lib/chart/format/index.ts'))
    expect(resolve('@katana-ui/react/ui.css')).toBe(join(root, 'packages/react/src/ui.css'))
    expect(resolve('@katana-ui/tokens/tokens.css')).toBe(join(root, 'packages/tokens/src/tokens.css'))
    expect(resolve('@katana-ui/logos')).toBe(join(root, 'packages/logos/src/index.ts'))
    expect(resolve('@katana-ui/react/only-built')).toBeUndefined()
    expect(resolve('react')).toBeUndefined()
  })

  it('没设 KATANAUI_DIR 就没有插件；指错目录直接报错，不悄悄退回 git 依赖', () => {
    expect(katanauiSourcePlugin('')).toBeUndefined()
    expect(() => katanauiSourcePlugin(mkdtempSync(join(tmpdir(), 'empty-')))).toThrow(/KatanaUI 仓库根目录/)
  })
})
