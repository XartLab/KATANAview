// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { addHeader, hasHeader, headerFor, licenseOf } from './check-license.mjs'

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
