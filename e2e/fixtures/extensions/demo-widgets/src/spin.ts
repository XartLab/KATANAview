// SPDX-License-Identifier: AGPL-3.0-only
import { connectHost } from '@katana/widget-sdk/client'

// 夹具部件：连上后进死循环（心跳回不来）。

void connectHost().then(() => {
  setTimeout(() => {
    for (;;);
  }, 100)
})
