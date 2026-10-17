// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { parseHostMessage, parseServiceMessage } from './protocol.ts'

describe('主进程与服务进程的消息', () => {
  it('init 要有 token、来源清单和版本，别的字段不收', () => {
    expect(
      parseHostMessage({ type: 'init', token: 't', allowedOrigins: ['katana://app'], version: '1', extra: 1 }),
    ).toEqual({
      type: 'init',
      token: 't',
      allowedOrigins: ['katana://app'],
      version: '1',
    })
    for (const bad of [
      { type: 'init', token: 't', allowedOrigins: 'katana://app', version: '1' },
      { type: 'init', token: 1, allowedOrigins: [], version: '1' },
      { type: 'init', token: 't', allowedOrigins: [1], version: '1' },
      { type: 'init', token: 't', allowedOrigins: [] },
      { type: 'other' },
      'init',
      null,
    ])
      expect(parseHostMessage(bad)).toBeNull()
    expect(parseHostMessage({ type: 'shutdown' })).toEqual({ type: 'shutdown' })
  })

  it('ready 的端口要是 1–65535 的整数', () => {
    expect(parseServiceMessage({ type: 'ready', port: 5000 })).toEqual({ type: 'ready', port: 5000 })
    for (const bad of [
      { type: 'ready', port: 0 },
      { type: 'ready', port: 65_536 },
      { type: 'ready', port: 1.5 },
      { type: 'ready', port: '1' },
      { type: 'ready' },
      { type: 'x' },
      null,
    ])
      expect(parseServiceMessage(bad)).toBeNull()
  })
})
