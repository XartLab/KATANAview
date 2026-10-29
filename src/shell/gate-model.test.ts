// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import type { LocalServiceState } from '../connections/local-service'
import type { ServiceLinkState } from '../connections/service-link'
import { activateLocale } from '../i18n/i18n'
import { addressOf, describeGate } from './gate-model'

const UP_LINK: ServiceLinkState = { status: 'up', version: '1.2.3' }
const URL = 'http://127.0.0.1:7731'

describe('开屏页：本机服务状态 → 面板怎么写、鱼演哪一出', () => {
  // 文案走 lingui，要先定语言；这些断言写的是源语言（简体中文）。
  beforeAll(() => activateLocale('zh-CN'))

  it('正在找：一句话、没有读数、鱼演检查中的心跳', () => {
    const view = describeGate({ status: 'checking' }, { status: 'idle' }, null)
    expect(view).toMatchObject({ kind: 'checking', mood: 'checking', led: 'on', title: '正在找本机服务', retry: false })
    expect(view.readout).toBeNull()
    expect(view.command).toBeNull()
  })

  it('已连接：绿灯、地址与延迟两格读数、鱼游近绕圈', () => {
    const view = describeGate({ status: 'connected', version: '1.2.3', latencyMs: 12.4 }, UP_LINK, URL)
    expect(view).toMatchObject({ kind: 'connected', mood: 'connected', led: 'ok', title: '已连接本机服务' })
    expect(view.readout).toEqual({ address: '127.0.0.1:7731', latencyMs: 12.4 })
    expect(view.retry).toBe(false)
  })

  it('中途断了：「本机服务断了」加原因，给重试与怎么再起服务，鱼沉底聚拢', () => {
    const state: LocalServiceState = { status: 'disconnected', message: '本机服务已退出', wasConnected: true }
    const view = describeGate(state, { status: 'idle' }, null)
    expect(view).toMatchObject({ kind: 'disconnected', mood: 'disconnected', led: 'danger', title: '本机服务断了' })
    expect(view.detail).toBe('本机服务已退出')
    expect(view.retry).toBe(true)
    expect(view.command).toBe('katana-console')
    expect(view.readout).toBeNull()
  })

  it('从没连上过：同样沉底聚拢，但说「连不上」、灯是黄的', () => {
    const state: LocalServiceState = { status: 'disconnected', message: '连不上本机服务', wasConnected: false }
    expect(describeGate(state, { status: 'idle' }, null)).toMatchObject({
      kind: 'disconnected',
      mood: 'disconnected',
      led: 'warn',
      title: '连不上本机服务',
      retry: true,
    })
  })

  it('401 没登记：靠连接层的标记认，不看 message 的字；不是故障，鱼平常游，给命令不给重试', () => {
    const state: LocalServiceState = {
      status: 'disconnected',
      message: '随便一句什么，不含「登记」二字',
      wasConnected: false,
      unregistered: true,
    }
    const view = describeGate(state, { status: 'idle' }, null)
    expect(view).toMatchObject({
      kind: 'unregistered',
      mood: 'unregistered',
      title: '这个浏览器还没登记',
      retry: false,
    })
    expect(view.command).toBe('katana-console')
    // 同样的 message 没有标记就是普通断开：证明认的是标记。
    expect(describeGate({ ...state, unregistered: undefined }, { status: 'idle' }, null).kind).toBe('disconnected')
  })

  it('没有本机服务：空态、下载与启动说明，鱼平常游', () => {
    const view = describeGate({ status: 'absent' }, { status: 'idle' }, null)
    expect(view).toMatchObject({ kind: 'absent', mood: 'absent', led: 'off', title: '没有本机服务', retry: false })
    expect(view.readout).toBeNull()
  })

  it('链路版本不符：服务连着但行情通道说对不上，写出原因，鱼平常游，读数照给', () => {
    const link: ServiceLinkState = { status: 'incompatible', message: '服务 5，界面 4' }
    const view = describeGate({ status: 'connected', version: '1.2.3', latencyMs: 3 }, link, URL)
    expect(view).toMatchObject({ kind: 'incompatible', mood: 'absent', led: 'danger', detail: '服务 5，界面 4' })
    expect(view.readout?.address).toBe('127.0.0.1:7731')
  })

  it('地址只留 主机:端口', () => {
    expect(addressOf('http://127.0.0.1:7731/')).toBe('127.0.0.1:7731')
  })
})

describe('开屏页文案的英文', () => {
  beforeAll(() => activateLocale('en'))
  afterAll(() => activateLocale('zh-CN'))

  it('有英文译文，不是中文原样', () => {
    const view = describeGate({ status: 'disconnected', message: 'x', wasConnected: true }, { status: 'idle' }, null)
    expect(view.title).toBe('Local service disconnected')
  })
})
