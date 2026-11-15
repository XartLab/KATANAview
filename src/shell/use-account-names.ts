// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect } from 'react'
import { buildAccountNames, setAccountNames } from '../connections/account-names'
import type { Connection } from '../connections/connection'
import type { ConnectionRows } from '../connections/connection-vault'

/** 把「交易所账户 → 连接名」放给面板读（连接改名、服务报了 uid、服务断了都重算；服务断了没有行，退回台账里的名字）。 */
export function useAccountNamePublisher(connections: readonly Connection[], rows: ConnectionRows | null): void {
  useEffect(() => {
    setAccountNames(buildAccountNames(connections, rows?.rows ?? []))
  }, [connections, rows])
}
