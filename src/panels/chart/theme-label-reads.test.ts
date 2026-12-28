// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

// 主题的标签底与字色（crosshairLabel / crosshairLabelText）不能直接拿来写字：两个可能是同一个颜色（#2991 的白底白字出过四处）。
// 画标签、写字走图表包 render/canvas.ts 的 paintLabelBox / labelColors / themeInk。这里扫源码，多出一处读取就红。

const ROOT = resolve(import.meta.dirname, '../../..')
const ALLOWED = [
  // 上面那几个函数自己。
  'packages/chart/src/render/canvas.ts',
]
// `colors.` 开头的才是图表颜色；settings.crosshairLabelText 是用户单独设的轴标签字色。
const READ = /colors\??\.crosshairLabel(Text)?\b|\{[^{}]*\bcrosshairLabel(Text)?\b[^{}:]*\}\s*=/

const sources = (dir: string) =>
  readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
    .map((name) => `${dir}/${name.replaceAll('\\', '/')}`)
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))

describe('主题标签色的读取', () => {
  it('只在画标签的函数里', () => {
    const found = ['src', 'packages/chart/src']
      .flatMap(sources)
      .filter((name) => !ALLOWED.includes(name) && READ.test(readFileSync(join(ROOT, name), 'utf8')))
    expect(found, '改用 @katanaview/chart 的 paintLabelBox（图表包内还有 labelColors、themeInk）').toEqual([])
  })
})
