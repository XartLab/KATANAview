// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { BOARD_GROUPS, BUILT_IN_BOARDS, parseBoard } from '../../analysis/board'
import type { PanelContext } from '../kit/types'

// 看板的文头左半（#1801，工业文档的终端方言，docs/design/board-visual-language.md），放在面板工具条的最左边
// （用户 2026-11-12：文头单占一行浪费屏幕，并进工具条那一行）。分两项，好让窄的时候先收不要紧的（spec.tsx 的 fold）：
// - org：机构记号、发文机构「KATANA 交易台」、这张单属于哪一组（盘前准备、盘中盯盘……）；
// - name：反白的单名，留到最后才收。
// 右半的单号、交易日、时刻是 BoardFields。

export function BoardTitle({ ctx, part }: { ctx: PanelContext; part: 'org' | 'name' }) {
  const { t } = useLingui()
  const raw = ctx.settings.board
  const preset = useMemo(() => parseBoard(raw)?.preset, [raw])
  const built = BUILT_IN_BOARDS.find((item) => item.id === preset)
  if (part === 'name') return built ? <span className="kc-board-title">{built.name}</span> : null
  const group = built ? BOARD_GROUPS.find((item) => item.id === built.group)?.name() : undefined
  return (
    <span className="kc-board-titlebar">
      <span className="kc-board-mark" aria-hidden="true" />
      <b className="kc-board-org">{t`KATANA 交易台`}</b>
      {group ? <span className="kc-board-dept">{group}</span> : null}
    </span>
  )
}
