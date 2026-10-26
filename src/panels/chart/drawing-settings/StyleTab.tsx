// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/style-tab.tsx 的 styleTab 改写，取自 28b5ede（2026-10-22）。
// 样式页：这种工具的各行按 STYLE_ROWS 的次序（表里没有的工具只有一行「线」）。

import { StyleRow } from './StyleRow'
import { styleRowsFor } from './kind-config'
import { useSettings } from './settings-context'

export function StyleTab() {
  const { kind } = useSettings()
  return (
    <>
      {styleRowsFor(kind).map((id) => (
        <StyleRow key={id} id={id} />
      ))}
    </>
  )
}
