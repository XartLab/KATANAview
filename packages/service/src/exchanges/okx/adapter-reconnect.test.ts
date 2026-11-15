// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createOkxAdapter } from './adapter.ts'
import type { OkxRest } from './rest.ts'
import type { OkxStream } from './stream.ts'
import type { OkxLinkState } from './types.ts'

// 行情连接断了又重连上才通知（仓库回补据此补断开期间的历史，决策记录 0045）：第一次连上不算，down 之后再 up 才算。

describe('OKX 行情连接的重连通知', () => {
  it('第一次连上不通知；断开后再连上通知一次；断开本身不通知', () => {
    let emit: (state: OkxLinkState) => void = () => {}
    const stream = {
      onLink(listener: (state: OkxLinkState) => void) {
        emit = listener
        return () => {}
      },
      close() {},
    } as unknown as OkxStream
    let reconnects = 0
    const adapter = createOkxAdapter({
      rest: {} as OkxRest,
      stream,
      onReconnect: () => reconnects++,
      log: () => {},
    })
    emit('up')
    expect(reconnects).toBe(0)
    emit('down')
    expect(reconnects).toBe(0)
    emit('up')
    expect(reconnects).toBe(1)
    emit('up')
    expect(reconnects).toBe(1)
    emit('down')
    emit('up')
    expect(reconnects).toBe(2)
    void adapter
  })
})
