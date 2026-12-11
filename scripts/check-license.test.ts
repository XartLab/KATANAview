// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  addHeader,
  check,
  fixHeader,
  hasHeader,
  headerFor,
  headerProblem,
  licenseOf,
  packageLicenseText,
  scanFiles,
} from './check-license.mjs'

describe('源码头', () => {
  it('按扩展名选注释写法，不认的扩展名不要求头', () => {
    expect(headerFor('a/b.ts')).toBe('// SPDX-License-Identifier: AGPL-3.0-only')
    expect(headerFor('a/b.mjs')).toBe('// SPDX-License-Identifier: AGPL-3.0-only')
    expect(headerFor('a/b.css')).toBe('/* SPDX-License-Identifier: AGPL-3.0-only */')
    expect(headerFor('a/b.py')).toBe('# SPDX-License-Identifier: AGPL-3.0-only')
    expect(headerFor('a/b.sh')).toBe('# SPDX-License-Identifier: AGPL-3.0-only')
    expect(headerFor('a/b.html')).toBe('<!-- SPDX-License-Identifier: AGPL-3.0-only -->')
    expect(headerFor('a/b.json')).toBeNull()
    expect(headerFor('a/b.md')).toBeNull()
  })

  it('加在文件最前面；#! 行在前时加在它后面；已经有就原样返回', () => {
    expect(addHeader('a.ts', 'export {}\n')).toBe('// SPDX-License-Identifier: AGPL-3.0-only\nexport {}\n')
    expect(addHeader('a.mjs', '#!/usr/bin/env node\nconsole.log(1)\n')).toBe(
      '#!/usr/bin/env node\n// SPDX-License-Identifier: AGPL-3.0-only\nconsole.log(1)\n',
    )
    const done = '/* SPDX-License-Identifier: AGPL-3.0-only */\nbody{}\n'
    expect(addHeader('a.css', done)).toBe(done)
    expect(addHeader('a.json', '{}')).toBe('{}')
    expect(addHeader('a.sh', '#!/bin/sh\necho 1\n')).toBe(
      '#!/bin/sh\n# SPDX-License-Identifier: AGPL-3.0-only\necho 1\n',
    )
    expect(addHeader('a.html', '<!doctype html>\n<html></html>\n')).toBe(
      '<!doctype html>\n<!-- SPDX-License-Identifier: AGPL-3.0-only -->\n<html></html>\n',
    )
  })

  it('只认前三行：正文里提到这个标识不算有头', () => {
    expect(hasHeader('// SPDX-License-Identifier: AGPL-3.0-only\nx')).toBe(true)
    expect(hasHeader('#!/usr/bin/env node\n// SPDX-License-Identifier: AGPL-3.0-only\nx')).toBe(true)
    expect(hasHeader('a\nb\nc\n// SPDX-License-Identifier: AGPL-3.0-only\n')).toBe(false)
  })

  it('搬进来的第三方源码认它自己的许可证', () => {
    expect(licenseOf('packages/chart/src/studies/pine/vendor/standard/sma.ts')).toBe('MIT')
    expect(licenseOf('packages/chart/src/studies/pine/adapter.ts')).toBe('AGPL-3.0-only')
    expect(hasHeader('// SPDX-License-Identifier: MIT\nx', 'MIT')).toBe(true)
    expect(hasHeader('// SPDX-License-Identifier: MIT\nx')).toBe(false)
  })

  it('锦鲤池搬来的文件认自定义的 LicenseRef 标识，同目录外的自写文件仍是 AGPL', () => {
    expect(licenseOf('src/ui/koi-pond/vendor/world.ts')).toBe('LicenseRef-KoiPond-Attribution')
    expect(licenseOf('src/ui/koi-pond/KoiPond.tsx')).toBe('AGPL-3.0-only')
    expect(
      hasHeader('// SPDX-License-Identifier: LicenseRef-KoiPond-Attribution\nx', 'LicenseRef-KoiPond-Attribution'),
    ).toBe(true)
  })
})

describe('按包定许可证：PACKAGE_LICENSES 里的包认 MIT（packages/ui 已搬到 KatanaUI，这里用它的旧路径当例子），其余 AGPL-3.0-only（#1876）', () => {
  it('PACKAGE_LICENSES 里的包认 MIT，包外与别的包认 AGPL', () => {
    expect(licenseOf('packages/ui/src/katana/led.tsx')).toBe('MIT')
    expect(licenseOf('packages/ui/gallery/main.tsx')).toBe('MIT')
    expect(licenseOf('packages/chart/src/index.ts')).toBe('AGPL-3.0-only')
    expect(licenseOf('src/ui/Button.tsx')).toBe('AGPL-3.0-only')
    expect(licenseOf('scripts/check-license.mjs')).toBe('AGPL-3.0-only')
  })

  it('反例一：包外的文件写 MIT 头就红', () => {
    expect(headerProblem('src/ui/Button.tsx', '// SPDX-License-Identifier: MIT\nx\n')).toBe('wrong')
    expect(headerProblem('packages/chart/src/a.ts', '// SPDX-License-Identifier: MIT\nx\n')).toBe('wrong')
    expect(headerProblem('src/ui/Button.tsx', '// SPDX-License-Identifier: AGPL-3.0-only\nx\n')).toBeNull()
  })

  it('反例二：包里的文件写 AGPL 头就红', () => {
    expect(headerProblem('packages/ui/src/katana/led.tsx', '// SPDX-License-Identifier: AGPL-3.0-only\nx\n')).toBe(
      'wrong',
    )
    expect(headerProblem('packages/ui/src/theme/led.css', '/* SPDX-License-Identifier: AGPL-3.0-only */\nx\n')).toBe(
      'wrong',
    )
    expect(headerProblem('packages/ui/src/katana/led.tsx', '// SPDX-License-Identifier: MIT\nx\n')).toBeNull()
  })

  it('没有头是 missing，不是 wrong；第三方目录里写错的头也只报 wrong 之外的 missing，--fix 不碰', () => {
    expect(headerProblem('packages/ui/src/katana/led.tsx', 'x\n')).toBe('missing')
    expect(headerProblem('src/ui/Button.tsx', 'x\n')).toBe('missing')
    const vendored = 'packages/chart/src/studies/pine/vendor/standard/sma.ts'
    const text = '// SPDX-License-Identifier: AGPL-3.0-only\nx\n'
    expect(headerProblem(vendored, text)).toBe('missing')
    expect(fixHeader(vendored, text)).toBe(text)
  })

  it('--fix：包里写错的 AGPL 头改写成 MIT（注释写法不变），包外写错的 MIT 头改回 AGPL', () => {
    expect(fixHeader('packages/ui/src/a.ts', '// SPDX-License-Identifier: AGPL-3.0-only\nexport {}\n')).toBe(
      '// SPDX-License-Identifier: MIT\nexport {}\n',
    )
    expect(fixHeader('packages/ui/src/a.css', '/* SPDX-License-Identifier: AGPL-3.0-only */\nbody{}\n')).toBe(
      '/* SPDX-License-Identifier: MIT */\nbody{}\n',
    )
    expect(
      fixHeader(
        'packages/ui/gallery/a.html',
        '<!doctype html>\n<!-- SPDX-License-Identifier: AGPL-3.0-only -->\n<p></p>\n',
      ),
    ).toBe('<!doctype html>\n<!-- SPDX-License-Identifier: MIT -->\n<p></p>\n')
    expect(
      fixHeader('packages/ui/src/a.mjs', '#!/usr/bin/env node\n// SPDX-License-Identifier: AGPL-3.0-only\nx\n'),
    ).toBe('#!/usr/bin/env node\n// SPDX-License-Identifier: MIT\nx\n')
    expect(fixHeader('src/ui/Button.tsx', '// SPDX-License-Identifier: MIT\nexport {}\n')).toBe(
      '// SPDX-License-Identifier: AGPL-3.0-only\nexport {}\n',
    )
  })

  it('--fix：补缺的头也按所在的包写（包里补 MIT，包外补 AGPL）；写对的原样不动；正文里的标识不被误改', () => {
    expect(fixHeader('packages/ui/src/a.ts', 'export {}\n')).toBe('// SPDX-License-Identifier: MIT\nexport {}\n')
    expect(fixHeader('src/a.ts', 'export {}\n')).toBe('// SPDX-License-Identifier: AGPL-3.0-only\nexport {}\n')
    const right = '// SPDX-License-Identifier: MIT\nx\n'
    expect(fixHeader('packages/ui/src/a.ts', right)).toBe(right)
    const late = 'a\nb\nc\n// SPDX-License-Identifier: AGPL-3.0-only\n'
    expect(fixHeader('packages/ui/src/a.ts', late)).toBe(`// SPDX-License-Identifier: MIT\n${late}`)
  })

  it('--fix：AGPL AND MIT 这类组合头不当成写错来改（包外的 AGPL 文件带第三方出处）', () => {
    const text = '// SPDX-License-Identifier: AGPL-3.0-only AND MIT\nx\n'
    expect(headerProblem('packages/market/src/a.ts', text)).toBeNull()
    expect(fixHeader('packages/market/src/a.ts', text)).toBe(text)
    expect(headerProblem('packages/ui/src/a.ts', text)).toBe('missing')
  })

  it('scanFiles：不带 --fix 只报告（分成缺头与写错），带 --fix 就地改写', () => {
    const files = new Map([
      ['packages/ui/src/a.ts', '// SPDX-License-Identifier: AGPL-3.0-only\nx\n'],
      ['packages/ui/src/b.ts', 'x\n'],
      ['packages/ui/src/c.ts', '// SPDX-License-Identifier: MIT\nx\n'],
      ['src/d.ts', '// SPDX-License-Identifier: MIT\nx\n'],
    ])
    const read = (file: string) => files.get(file) ?? ''
    const report = scanFiles([...files.keys()], { read, write: () => {}, fix: false })
    expect(report).toEqual({ missing: ['packages/ui/src/b.ts'], wrong: ['packages/ui/src/a.ts', 'src/d.ts'] })

    const written = new Map<string, string>()
    const fixed = scanFiles([...files.keys()], {
      read,
      write: (file: string, text: string) => written.set(file, text),
      fix: true,
    })
    expect(fixed).toEqual({ missing: [], wrong: [] })
    expect(Object.fromEntries(written)).toEqual({
      'packages/ui/src/a.ts': '// SPDX-License-Identifier: MIT\nx\n',
      'packages/ui/src/b.ts': '// SPDX-License-Identifier: MIT\nx\n',
      'src/d.ts': '// SPDX-License-Identifier: AGPL-3.0-only\nx\n',
    })
  })
})

describe('check：package.json 的 license 与每个包的 LICENSE', () => {
  const roots: string[] = []
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })

  function repo(uiLicense: string, uiText: string, chartLicense = 'AGPL-3.0-only') {
    const root = mkdtempSync(join(tmpdir(), 'check-license-'))
    roots.push(root)
    const agpl = 'AGPL TEXT\n'
    writeFileSync(join(root, 'LICENSE'), agpl)
    writeFileSync(join(root, 'package.json'), JSON.stringify({ license: 'AGPL-3.0-only' }))
    for (const [name, license, text] of [
      ['ui', uiLicense, uiText],
      ['chart', chartLicense, agpl],
    ]) {
      mkdirSync(join(root, 'packages', name), { recursive: true })
      writeFileSync(join(root, 'packages', name, 'package.json'), JSON.stringify({ license }))
      writeFileSync(join(root, 'packages', name, 'LICENSE'), text)
    }
    return root
  }

  const mit = packageLicenseText('ui', '')

  it('MIT 全文带版权行，且不是 license-list-data 里的占位符', () => {
    expect(mit).toContain('MIT License')
    expect(mit).toContain('Copyright (c) 2026 Curry')
    expect(mit).not.toContain('<year>')
  })

  it('ui 是 MIT 加 MIT 全文，别的包 AGPL 加跟根目录相同的 LICENSE：没有问题', () => {
    expect(check(repo('MIT', mit))).toEqual([])
  })

  it('ui 的 license 还写 AGPL、LICENSE 还是 AGPL 全文，就红', () => {
    const problems = check(repo('AGPL-3.0-only', 'AGPL TEXT\n'))
    expect(problems.some((line) => line.includes('packages/ui/package.json') && line.includes('MIT'))).toBe(true)
    expect(problems.some((line) => line.includes('packages/ui/LICENSE') && line.includes('MIT 全文'))).toBe(true)
  })

  it('别的包写成 MIT 就红', () => {
    const problems = check(repo('MIT', mit, 'MIT'))
    expect(problems.some((line) => line.includes('packages/chart/package.json'))).toBe(true)
  })

  it('volume-field 的 LICENSE 是上游的 MIT 原文：跟 upstream/LICENSE 逐字节相同才过', () => {
    const root = repo('MIT', mit)
    const dir = join(root, 'packages', 'volume-field')
    mkdirSync(join(dir, 'upstream'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ license: 'MIT' }))
    const upstream = 'MIT License\n\nCopyright (c) 2026 XartLab\n'
    writeFileSync(join(dir, 'upstream', 'LICENSE'), upstream)
    writeFileSync(join(dir, 'LICENSE'), upstream)
    expect(check(root)).toEqual([])
    writeFileSync(join(dir, 'LICENSE'), mit)
    expect(check(root).some((line) => line.includes('packages/volume-field/LICENSE'))).toBe(true)
  })
})
