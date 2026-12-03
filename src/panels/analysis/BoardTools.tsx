// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { LayoutGrid, Plus } from 'lucide-react'
import type { PanelContext } from '../kit/types'
import { setBoardUi, useBoardUi } from './board-ui'

// 看板在工具条上的两个按钮：添加组件（开组件库）、编辑布局（每格露出换位、加页签、移除）。
// 照复盘吧看盘工作台右上角的「编辑布局」与编辑时的「添加模块」（84x.cn，2026-11-11 读自页面）。
export function BoardTools({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const id = ctx.instance.id
  const ui = useBoardUi(id)
  return (
    <>
      <button
        type="button"
        className={`kc-tool${ui.library ? ' is-on' : ''}`}
        aria-label={t`添加组件`}
        aria-pressed={ui.library !== null}
        title={t({ message: '从组件库往看板里加一格', context: 'tooltip' })}
        onClick={() => setBoardUi(id, { library: ui.library ? null : {} })}
      >
        <Plus aria-hidden="true" />
      </button>
      <button
        type="button"
        className={`kc-tool${ui.edit ? ' is-on' : ''}`}
        aria-label={t`编辑布局`}
        aria-pressed={ui.edit}
        title={
          ui.edit
            ? t({ message: '完成布局', context: 'tooltip' })
            : t({ message: '换位置、加页签、移除格子', context: 'tooltip' })
        }
        onClick={() => setBoardUi(id, { edit: !ui.edit })}
      >
        <LayoutGrid aria-hidden="true" />
      </button>
    </>
  )
}
