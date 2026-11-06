// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { parseHostMessage } from '@katanaview/service/protocol'
import { parseResolveProxy, watchSystemProxy } from './system-proxy.ts'

describe('resolveProxy 的返回串翻成代理地址', () => {
  it.each([
    ['DIRECT', null],
    ['PROXY 127.0.0.1:7890', 'http://127.0.0.1:7890'],
    ['HTTPS proxy.example:443', 'https://proxy.example:443'],
    ['SOCKS5 127.0.0.1:7891', 'socks5h://127.0.0.1:7891'],
    ['SOCKS 127.0.0.1:1080', 'socks4://127.0.0.1:1080'],
    ['SOCKS4 127.0.0.1:1080', 'socks4://127.0.0.1:1080'],
    ['proxy 127.0.0.1:7890', 'http://127.0.0.1:7890'],
    ['  PROXY   127.0.0.1:7890  ', 'http://127.0.0.1:7890'],
    ['PROXY [::1]:7890', 'http://[::1]:7890'],
  ])('%s', (input, expected) => {
    expect(parseResolveProxy(input)).toBe(expected)
  })

  it('多项取第一项；第一项是 DIRECT 就直连，不往后找', () => {
    expect(parseResolveProxy('PROXY a.example:1; SOCKS5 b.example:2; DIRECT')).toBe('http://a.example:1')
    expect(parseResolveProxy('SOCKS5 b.example:2;PROXY a.example:1')).toBe('socks5h://b.example:2')
    expect(parseResolveProxy('DIRECT; PROXY a.example:1')).toBeNull()
  })

  it.each([
    '',
    'PROXY',
    'PROXY :7890',
    'PROXY host',
    'PROXY host:abc',
    'PROXY user:pw@host:80',
    'PROXY host:80/path',
    'QUIC host:1',
    'garbage',
  ])('看不懂的直连，不猜：%j', (input) => {
    expect(parseResolveProxy(input)).toBeNull()
  })

  it('翻出来的地址服务认（交给服务的消息解析不会作废）', () => {
    for (const input of ['PROXY 127.0.0.1:7890', 'HTTPS p.example:443', 'SOCKS5 127.0.0.1:1', 'SOCKS 127.0.0.1:1'])
      expect(parseHostMessage({ type: 'system-proxy', url: parseResolveProxy(input) }), input).not.toBeNull()
  })
})

describe('定时问系统', () => {
  function rig(answers: Array<string | Error>) {
    const timers: Array<() => void> = []
    const changes: Array<string | null> = []
    let index = 0
    const resolve = vi.fn(async () => {
      const answer = answers[Math.min(index++, answers.length - 1)]!
      if (answer instanceof Error) throw answer
      return answer
    })
    const watcher = watchSystemProxy({
      resolve,
      onChange: (proxy) => changes.push(proxy),
      setTimer: (run) => timers.push(run),
      clearTimer: () => {},
    })
    return {
      watcher,
      changes,
      resolve,
      tick: async () => {
        timers[0]!()
        await Promise.resolve()
        await Promise.resolve()
        await Promise.resolve()
      },
    }
  }

  it('第一次问只记下，不通知（起点由 init 带）；变了才通知，没变不通知', async () => {
    const { watcher, changes } = rig([
      'PROXY 127.0.0.1:7890',
      'PROXY 127.0.0.1:7890',
      'DIRECT',
      'DIRECT',
      'SOCKS5 127.0.0.1:1',
    ])
    expect(await watcher.refresh()).toBe('http://127.0.0.1:7890')
    expect(changes).toEqual([])
    await watcher.refresh()
    expect(changes).toEqual([])
    await watcher.refresh()
    expect(changes).toEqual([null])
    await watcher.refresh()
    expect(changes).toEqual([null])
    await watcher.refresh()
    expect(changes).toEqual([null, 'socks5h://127.0.0.1:1'])
    expect(watcher.last).toBe('socks5h://127.0.0.1:1')
  })

  it('问不出来算没变，不当成直连', async () => {
    const { watcher, changes } = rig(['PROXY 127.0.0.1:7890', new Error('boom'), 'PROXY 127.0.0.1:7890'])
    await watcher.refresh()
    expect(await watcher.refresh()).toBe('http://127.0.0.1:7890')
    await watcher.refresh()
    expect(changes).toEqual([])
  })

  it('同时来几次只问一次；定时器到点就问', async () => {
    const { watcher, resolve, tick } = rig(['DIRECT'])
    await Promise.all([watcher.refresh(), watcher.refresh()])
    expect(resolve).toHaveBeenCalledTimes(1)
    await tick()
    expect(resolve).toHaveBeenCalledTimes(2)
  })
})
