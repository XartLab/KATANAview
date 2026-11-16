// SPDX-License-Identifier: AGPL-3.0-only
import { connectHost } from '@katana/widget-sdk/client'

// 夹具部件：连上宿主之后建一个 srcdoc 子 iframe（子 realm 里的 WebRTC 构造器是原版，锁定脚本管不到）。宿主要在下一次心跳拆掉它。
void connectHost().then(() => {
  const frame = document.createElement('iframe')
  frame.srcdoc = '<p>child</p>'
  document.body.append(frame)
})
