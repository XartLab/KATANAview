// SPDX-License-Identifier: AGPL-3.0-only
import { connectHost } from '@katana/widget-sdk/client'

// 夹具部件：连上宿主之后把自己的 frame 导航到别的地址（带着数据出去的办法，CSP 的 connect-src 管不到导航）。宿主要把它拆掉。
void connectHost().then(() => {
  location.href = 'https://allowed.example.com/navigated'
})
