// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { copyText, priceCopyText } from './copy-price'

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
