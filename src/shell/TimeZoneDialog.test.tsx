import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import type { StoragePort } from '../workspace/model'
import { createConsoleController } from '../workspace/store'
import { ZoneList } from './TimeZoneDialog'

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

describe('菜单 › 时区（选全局显示时区）', () => {
  it('分「常用」和「按偏移排」两组，常用在前；每行「(UTC+8) 上海」；选中的一行（且只有一行）用 ✓', () => {
    const controller = createConsoleController(memory())
    const html = renderToStaticMarkup(<ZoneList controller={controller} />)
    expect(html.indexOf('常用')).toBeGreaterThan(-1)
    expect(html.indexOf('常用')).toBeLessThan(html.indexOf('按偏移排'))
    expect(html).toContain('(UTC+8) 上海')
    expect(html).toContain('(UTC-')
    // 常用里先是本地、UTC，然后才是上海
    expect(html.indexOf('本地</b>')).toBeLessThan(html.indexOf('>UTC<'))
    expect(html.indexOf('>UTC<')).toBeLessThan(html.indexOf('上海</b>'))
    // 默认本地：✓ 在本地那行
    expect(html.match(/✓/g)).toHaveLength(1)
    expect(html).toMatch(/✓<\/span><b>\(UTC[^)]*\) 本地<\/b>/)
    // 不再用橙点 / 状态灯表示选中
    expect(html).not.toContain('kc-tm-dot')
    expect(html).not.toContain('k-led')

    controller.setDisplayZone('America/New_York')
    const next = renderToStaticMarkup(<ZoneList controller={controller} />)
    expect(next.match(/✓/g)).toHaveLength(1)
    expect(next).toMatch(/✓<\/span><b>\(UTC-[45]\) 纽约<\/b>/)
  })
})
