// SPDX-License-Identifier: AGPL-3.0-only
import { connectHost } from '@katana/widget-sdk/client'

// 夹具部件：连上后抛一个没人接的错。用 queueMicrotask 而不是 setTimeout：浏览器测试装了 page.clock，
// 它替换的 setTimeout 会把回调里抛的错吞成一条 console.error，页面收不到 error 事件。

void connectHost().then(() => {
  queueMicrotask(() => {
    throw new Error('夹具部件故意抛错')
  })
})
