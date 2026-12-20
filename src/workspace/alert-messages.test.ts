// SPDX-License-Identifier: AGPL-3.0-only
import { MAX_ACTIVE_ALERTS } from '@katanaview/alerts'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { monitorClient } from '../connections/service/monitor'
import { createFakeAlertService } from '../connections/service/test-alert-service'
import { activateLocale } from '../i18n/i18n'
import { createConsoleController } from './store'

// 告警包（不引 Lingui）返回的失败原因是消息描述符（#1537），经本机服务带回页面；控制器这一侧按当前界面语言翻。
const controller = () => {
  const data = new Map<string, string>()
  return createConsoleController({
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  })
}
const bad = { type: 'create', symbol: 'SIM1USDT-PERP.SIM', condition: 'above', price: 0 } as const

beforeAll(() => activateLocale('zh-CN'))
afterEach(() => {
  vi.restoreAllMocks()
  return activateLocale('zh-CN')
})
const serve = () => {
  const fake = createFakeAlertService()
  vi.spyOn(monitorClient, 'act').mockImplementation(fake.act)
  vi.spyOn(monitorClient, 'alerts').mockImplementation(fake.read)
}

describe('告警文字跟界面语言', () => {
  it('中文界面显示中文源文，切到英文显示英文，切回来又是中文', async () => {
    serve()
    const api = controller()
    expect(await api.alertAction(bad)).toEqual({ ok: false, message: '价格要大于 0' })
    await activateLocale('en')
    const english = await api.alertAction(bad)
    expect(english).toEqual({ ok: false, message: 'Price must be greater than 0' })
    expect(JSON.stringify(english)).not.toMatch(/[一-鿿]/)
    await activateLocale('zh-CN')
    expect(await api.alertAction(bad)).toEqual({ ok: false, message: '价格要大于 0' })
  })

  it('带数字的提示把数字填进去（两种语言）', async () => {
    serve()
    const api = controller()
    const fill = async () => {
      for (let n = 0; n < MAX_ACTIVE_ALERTS; n++)
        await api.alertAction({ type: 'create', symbol: 'SIM1USDT-PERP.SIM', condition: 'above', price: 100 + n })
      return api.alertAction({ type: 'create', symbol: 'SIM1USDT-PERP.SIM', condition: 'above', price: 1 })
    }
    expect(await fill()).toEqual({ ok: false, message: `最多同时 ${MAX_ACTIVE_ALERTS} 条生效的提醒，先停掉或删掉几条` })
    await activateLocale('en')
    const message = await api.alertAction({ type: 'create', symbol: 'SIM1USDT-PERP.SIM', condition: 'above', price: 1 })
    expect(message).toEqual({
      ok: false,
      message: `At most ${MAX_ACTIVE_ALERTS} alerts can be active at once; stop or delete some first`,
    })
  })
})
