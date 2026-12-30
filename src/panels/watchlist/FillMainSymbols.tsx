// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { mainInstruments } from '../../connections/sources/main-instruments'
import { sourceById } from '../../connections/sources/sources'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'

/** 空自选的一键填充：放入已连数据源成交额最大的几个品种。启动时就连着数据源的，自动填充轮不到，靠这个按钮。 */
export function FillMainSymbols({ listId, connections }: { listId: string; connections: readonly string[] }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const fill = async () => {
    setBusy(true)
    setFailed(false)
    for (const id of connections) {
      try {
        const directory = await sourceById(id)?.directory()
        const symbols = directory ? mainInstruments(directory.instruments, directory.quotes) : []
        if (symbols.length > 0 && host.watchlistAction({ type: 'add', list: listId, symbols }).ok) return setBusy(false)
      } catch {
        /* 这个数据源取不到目录，试下一个；都不行在下面说 */
      }
    }
    setBusy(false)
    setFailed(true)
  }
  return (
    <>
      <Button size="sm" variant="primary" disabled={busy} onClick={() => void fill()}>
        {t`放入主要品种`}
      </Button>
      {failed && <span role="alert">{t`没取到品种目录，稍后再试`}</span>}
    </>
  )
}
