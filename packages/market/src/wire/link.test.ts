// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createLinkCore } from './link.ts'
import type { WireError } from './protocol.ts'

function setup() {
  const sent: string[] = []
  const core = createLinkCore((text) => sent.push(text))
  const log: string[] = []
  const errors: WireError[] = []
  const handlers = {
    data: (body: unknown) => log.push(`data:${JSON.stringify(body)}`),
    status: (live: boolean) => log.push(`status:${live}`),
    done: () => log.push('done'),
    error: (error: WireError) => {
      log.push(`error:${error.code}`)
      errors.push(error)
    },
  }
  return { core, sent, log, errors, handlers }
}

describe('链路核心', () => {
  it('断着时开通道：异步以 disconnected 结束，什么都不发', async () => {
    const { core, sent, log, handlers } = setup()
    core.link.open('bars.get', { source: 's', symbol: 'x', interval: 'M1', limit: 1 }, handlers)
    expect(log).toEqual([])
    await Promise.resolve()
    expect(log).toEqual(['error:disconnected'])
    expect(sent).toEqual([])
  })

  it('通道 id 递增；data、status、done 按 id 分发；结束后在途的帧忽略；已结束的通道 close 不再发帧', () => {
    const { core, sent, log, handlers } = setup()
    core.up()
    const first = core.link.open('sources.watch', {}, handlers)
    core.link.open('sources.watch', {}, handlers)
    expect(sent.map((text) => JSON.parse(text).id)).toEqual(['1', '2'])
    core.receive('{"type":"data","id":"1","body":[1]}')
    core.receive('{"type":"status","id":"2","live":true}')
    core.receive('{"type":"done","id":"1"}')
    core.receive('{"type":"data","id":"1","body":[2]}')
    expect(log).toEqual(['data:[1]', 'status:true', 'done'])
    first.close()
    expect(sent).toHaveLength(2)
  })

  it('close 发 close 帧，且只发一次；之后的帧忽略', () => {
    const { core, sent, log, handlers } = setup()
    core.up()
    const channel = core.link.open('sources.watch', {}, handlers)
    channel.close()
    channel.close()
    expect(sent.map((text) => JSON.parse(text).type)).toEqual(['open', 'close'])
    core.receive('{"type":"data","id":"1","body":1}')
    expect(log).toEqual([])
  })

  it('断线：所有通道以 disconnected 结束，状态通知 down；重连通知 up；hello 记下版本', () => {
    const { core, log, errors, handlers } = setup()
    const states: string[] = []
    core.link.onState((state) => states.push(state))
    core.up()
    core.receive('{"type":"hello","protocol":2,"version":"0.0.1"}')
    expect(core.hello()).toEqual({ protocol: 2, version: '0.0.1' })
    core.link.open('sources.watch', {}, handlers)
    core.link.open('sources.watch', {}, handlers)
    core.down()
    expect(log).toEqual(['error:disconnected', 'error:disconnected'])
    expect(errors[0].message).toBe('本机服务已断开')
    expect(core.hello()).toBeNull()
    core.up()
    expect(states).toEqual(['up', 'down', 'up'])
  })

  it('error 帧带代码与原因', () => {
    const { core, errors, handlers } = setup()
    core.up()
    core.link.open('trades.get', { source: 's', symbol: 'x', limit: 1 }, handlers)
    core.receive(
      '{"type":"error","id":"1","code":"unsupported","message":"没有","reason":{"code":"tier_insufficient","text":"套餐不够"}}',
    )
    expect(errors[0]).toMatchObject({ code: 'unsupported', reason: { code: 'tier_insufficient', text: '套餐不够' } })
  })
})
