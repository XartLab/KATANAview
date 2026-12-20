// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../../i18n/i18n'
import { dataUrlBlob, IMAGE_MAX_BYTES, IMAGE_STORE_MAX, imageBudget, imageFileProblem } from './drawing-images'

// 2×2 的 PNG。
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg=='

describe('图片图形的存法', () => {
  beforeAll(() => activateLocale('zh-CN'))

  it('图片名是 data URL，读时解成原来的文件', async () => {
    const blob = dataUrlBlob(PNG)
    expect(blob.type).toBe('image/png')
    expect((await blob.arrayBuffer()).byteLength).toBeGreaterThan(20)
  })

  it('不是我们存的格式一律读不出：网址、别的类型、脚本', () => {
    for (const bad of [
      'https://example.com/a.png',
      'data:text/html;base64,PGI+',
      'data:image/svg+xml;base64,PHN2Zz4=',
      'a.png',
    ])
      expect(() => dataUrlBlob(bad)).toThrow()
  })

  it('选文件先查类型与 2MB', () => {
    expect(imageFileProblem({ type: 'image/png', size: 10 })).toBeNull()
    expect(imageFileProblem({ type: 'image/gif', size: 10 })).toContain('JPG')
    expect(imageFileProblem({ type: 'image/png', size: IMAGE_MAX_BYTES + 1 })).toContain('2MB')
  })

  it('存档剩多少地方就收多大的图：不超过单张上限，满了是 0', () => {
    expect(imageBudget(undefined, 300_000)).toBe(IMAGE_STORE_MAX)
    expect(imageBudget({ AAPL: [{ pad: 'x'.repeat(180_000) }] }, 300_000)).toBeLessThan(IMAGE_STORE_MAX)
    expect(imageBudget({ AAPL: [{ pad: 'x'.repeat(180_000) }] }, 300_000)).toBeGreaterThan(100_000)
    expect(imageBudget({ AAPL: [{ pad: 'x'.repeat(299_000) }] }, 300_000)).toBe(0)
  })
})
