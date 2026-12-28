// SPDX-License-Identifier: AGPL-3.0-only
import { newConnection, startsConnected, type Connection } from '../../connections/connect/connection'
import type { ConsoleController } from '../store'

/**
 * 单测里「已连上本机服务」的控制器（#1688）：连接列表在服务里，没连服务时 connectionAction 不改。
 * 发送口什么也不做（界面里已经照动作改了一份，服务的回答在这里就是它自己），列表一开始是 initial（默认是服务给全新安装的那一行：币安公开行情）。
 */
export function withServiceConnections<T extends ConsoleController>(
  controller: T,
  initial: Connection[] = [binancePublic()],
): T {
  controller.receiveConnections(initial)
  controller.setConnectionSender(() => {})
  return controller
}

function binancePublic(): Connection {
  const connection = newConnection({ id: 'binance-public', provider: 'binance' })
  return { ...connection, on: startsConnected(connection) }
}
