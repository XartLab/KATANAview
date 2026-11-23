// SPDX-License-Identifier: AGPL-3.0-only
// 订阅被拒时给用户看的话（ServedStatusListener 的原因）：消息描述符，界面按语言翻。
import type { Message } from '@katanaview/market/wire/message'

export const feedText = {
  notAlpaca(ref: string): Message {
    return /*i18n*/ { id: 'service.alpaca.notAlpaca', message: '不是 Alpaca 的品种：{ref}', values: { ref } }
  },
  liveIntervals(interval: string): Message {
    return /*i18n*/ {
      id: 'service.alpaca.liveIntervals',
      message: 'Alpaca 的实时柱只有 1 分钟和日线：{interval}',
      values: { interval },
    }
  },
  liveUnaligned(interval: string): Message {
    return /*i18n*/ {
      id: 'service.alpaca.liveUnaligned',
      message: 'Alpaca 的 {interval} 线这一版没有实时（柱的起点与 Alpaca 的历史还没核对），历史照常',
      values: { interval },
    }
  },
  quotesStale(why: string): Message {
    return /*i18n*/ {
      id: 'service.alpaca.quotesStale',
      message: 'Alpaca 自选行情中断了，价格不再更新（{why}）',
      values: { why },
    }
  },
}
