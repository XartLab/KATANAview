// SPDX-License-Identifier: AGPL-3.0-only
// 把账户通道的连接（OKX、QMT 两个管理器各一份）并成监控要的那个形状：每条连接的 id、通道现状、用户有没有把它连上、给人看的原因。
import { textOf, type Text } from '@katanaview/market/wire/message'
import type { AccountConnectionInfo } from './monitor.ts'

type Channel = {
  connections(): readonly { id: string; link: string; connected: boolean; reason?: Text }[]
  watch(listener: () => void): () => void
}

export function accountsOf(...channels: readonly (Channel | null | undefined)[]): {
  list(): AccountConnectionInfo[]
  watch(listener: () => void): () => void
} {
  const present = channels.filter((channel): channel is Channel => channel != null)
  return {
    list: () =>
      present.flatMap((channel) =>
        channel.connections().map((item) => ({
          id: item.id,
          link: item.link,
          connected: item.connected,
          ...(item.reason === undefined ? {} : { reason: textOf(item.reason) }),
        })),
      ),
    watch(listener) {
      const stops = present.map((channel) => channel.watch(listener))
      return () => {
        for (const stop of stops) stop()
      }
    },
  }
}
