// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi, beforeAll } from 'vite-plus/test'
import { copyImage, copyText, priceCopyText } from './copy-price'
import { activateLocale } from '../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

describe('复制价格的文本', () => {
  it('按品种的小数位补足位数，不带千分位，不写科学计数', () => {
    expect(priceCopyText(100.5, 2)).toBe('100.50')
    expect(priceCopyText(66543.2, 1)).toBe('66543.2')
    expect(priceCopyText(66543, 0)).toBe('66543')
    expect(priceCopyText(0.00000123, 8)).toBe('0.00000123')
  })
})

describe('写剪贴板', () => {
  it('写成功', async () => {
    const written: string[] = []
    const result = await copyText('100.50', { writeText: async (text) => void written.push(text) })
    expect(result).toEqual({ ok: true })
    expect(written).toEqual(['100.50'])
  })

  it('浏览器拒绝：返回原因，不抛、不静默', async () => {
    const denied = await copyText('1', {
      writeText: async () => {
        throw new DOMException('denied', 'NotAllowedError')
      },
    })
    expect(denied).toEqual({ ok: false, message: '价格没复制：浏览器没有给剪贴板权限' })
    const broken = await copyText('1', {
      writeText: async () => {
        throw new Error('boom')
      },
    })
    expect(broken).toEqual({ ok: false, message: '价格没复制：写剪贴板出错了' })
  })

  it('没有剪贴板接口：返回原因', async () => {
    const result = await copyText('1', null)
    expect(result.ok).toBe(false)
  })
})

describe('往剪贴板写图片（截图的「复制图片」）', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })
  const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })

  it('写成功：剪贴板里是一项 image/png', async () => {
    class FakeItem {
      readonly items: Record<string, Blob>
      constructor(items: Record<string, Blob>) {
        this.items = items
      }
    }
    vi.stubGlobal('ClipboardItem', FakeItem)
    const written: unknown[] = []
    const result = await copyImage(png, { write: async (items) => void written.push(...items) })
    expect(result).toEqual({ ok: true })
    expect(written).toHaveLength(1)
    expect((written[0] as FakeItem).items['image/png']).toBe(png)
  })

  it('浏览器没有图片剪贴板（没有 ClipboardItem 或没有剪贴板）：提示改用下载', async () => {
    vi.stubGlobal('ClipboardItem', undefined)
    const result = await copyImage(png, { write: async () => {} })
    expect(result).toEqual({ ok: false, message: '图片没复制：这个浏览器不能往剪贴板写图片，请用「下载图片」' })
    expect((await copyImage(png, null)).ok).toBe(false)
  })

  it('浏览器拒绝：返回原因并提示下载', async () => {
    vi.stubGlobal('ClipboardItem', class {})
    const result = await copyImage(png, {
      write: async () => {
        throw new DOMException('denied', 'NotAllowedError')
      },
    })
    expect(result).toEqual({ ok: false, message: '图片没复制：浏览器没有给剪贴板权限，请用「下载图片」' })
  })
})
