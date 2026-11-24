// SPDX-License-Identifier: AGPL-3.0-only
import { decodeBootstrap } from '@katana/widget-sdk'

// 夹具部件：连宿主的握手都不做（不发 hello），直接往宿主刷 penpal 协议的消息。握手之前的洪泛也要被闸住。
const bootstrap = decodeBootstrap(location.hash)
if (bootstrap) {
  const message = { namespace: 'penpal', channel: bootstrap.channel, type: 'SYN', participantId: 'flood' }
  const send = () => {
    for (let i = 0; i < 500; i++) window.parent.postMessage(message, bootstrap.hostOrigin)
    setTimeout(send, 0)
  }
  send()
}
