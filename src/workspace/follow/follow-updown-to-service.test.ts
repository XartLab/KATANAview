// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { MonitorResult } from '../../connections/service/monitor'
import type { ServiceEndpoint } from '../../connections/service/local-service'
import type { StoragePort } from '../model'
import { createConsoleController } from '../store'
import { followUpdownToService } from './follow-updown-to-service'

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

describe('涨跌约定同步给本机服务（#3089）', () => {
  it('连上服务时发一次；改了再发；别的偏好变了不重发；服务换了再发；连不上的下次连上补发；停了就不再发', async () => {
    const controller = createConsoleController(memory())
    let endpoint: ServiceEndpoint | null = null
    let notify = () => {}
    const sent: string[] = []
    let answer: MonitorResult = { ok: true, value: { ok: true } }
    const push = (updown: string) => {
      sent.push(updown)
      return Promise.resolve(answer)
    }
    const service = {
      endpoint: () => endpoint,
      subscribe: (listener: () => void) => {
        notify = listener
        return () => {
          notify = () => {}
        }
      },
    }
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
    const stop = followUpdownToService(controller, push, service)
    expect(sent).toEqual([])
    endpoint = { url: 'http://127.0.0.1:1', token: 'a' }
    notify()
    expect(sent).toEqual(['intl'])
    controller.setAppearance({ updownChoice: 'cn' })
    controller.setAppearance({ theme: 'console' })
    expect(sent).toEqual(['intl', 'cn'])
    endpoint = { url: 'http://127.0.0.1:2', token: 'b' }
    answer = { ok: false, error: 'offline' }
    notify()
    await flush()
    expect(sent).toEqual(['intl', 'cn', 'cn'])
    answer = { ok: true, value: { ok: true } }
    notify()
    expect(sent).toEqual(['intl', 'cn', 'cn', 'cn'])
    notify()
    expect(sent).toHaveLength(4)
    stop()
    controller.setAppearance({ updownChoice: 'intl' })
    expect(sent).toHaveLength(4)
  })
})
