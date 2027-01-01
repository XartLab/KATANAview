// SPDX-License-Identifier: AGPL-3.0-only
import { msg, plural, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Eye, EyeOff, Plus, Settings, Upload } from 'lucide-react'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import { PanelToolButton } from '../kit/toolbar/PanelToolbar'
import type { MenuEntry, PanelContext, ToolSpec } from '../kit/types'
import { readPending } from './ledger-view'
import { useLedgerRead } from './use-ledger'

// 四张表共用的工具条项：补录成交、导入 CSV；账户表的隐私开关；交易表的待确认入口和整库数据菜单。
// 行为出处：ATAS X 8.0.15 Tables › Accounts 左上的隐私开关（眼睛，隐藏金额），2026-10-11 实测（#232）。

export const addExecutionTool: ToolSpec = {
  id: 'execution',
  label: msg`补录成交`,
  side: 'right',
  render: (ctx) => (
    <PanelToolButton
      label={t`补录成交`}
      title={t({ message: '补录成交：把一笔已经发生的成交记进台账', context: 'tooltip' })}
      onClick={() => ctx.openPanelDialog('execution')}
    >
      <Plus />
    </PanelToolButton>
  ),
  menu: (ctx) => ({ type: 'item', label: t`补录成交…`, onSelect: () => ctx.openPanelDialog('execution') }),
}

export const importCsvTool: ToolSpec = {
  id: 'import',
  label: msg`导入 CSV`,
  side: 'right',
  render: (ctx) => (
    <PanelToolButton
      label={t`导入 CSV`}
      title={t({ message: '导入 CSV：从文件导入成交', context: 'tooltip' })}
      onClick={() => ctx.openPanelDialog('import')}
    >
      <Upload />
    </PanelToolButton>
  ),
  menu: (ctx) => ({ type: 'item', label: t`导入 CSV…`, onSelect: () => ctx.openPanelDialog('import') }),
}

const togglePrivacy = (ctx: PanelContext) =>
  ctx.dispatch({ type: 'set', key: 'privacy', value: ctx.settings.privacy !== true })

/** 隐私开关（眼睛）：开着时金额遮住，复制与导出的也是遮住的。 */
export const privacyTool: ToolSpec = {
  id: 'privacy',
  label: msg`隐私模式`,
  side: 'left',
  render: (ctx) => (
    <PanelToolButton
      label={t`隐私模式`}
      title={
        ctx.settings.privacy === true
          ? t({ message: '隐私模式开着：金额已隐藏，点一下显示', context: 'tooltip' })
          : t({ message: '隐私模式：点一下隐藏金额', context: 'tooltip' })
      }
      pressed={ctx.settings.privacy === true}
      onClick={() => togglePrivacy(ctx)}
    >
      {ctx.settings.privacy === true ? <EyeOff /> : <Eye />}
    </PanelToolButton>
  ),
  menu: (ctx) => ({
    type: 'item',
    label: t`隐私模式`,
    checked: ctx.settings.privacy === true,
    onSelect: () => togglePrivacy(ctx),
  }),
}

function PendingButton({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const pending = useLedgerRead(readPending)
  const count = pending.reduce((sum, entry) => sum + entry.trades.length + entry.orders.length, 0)
  if (count === 0) return null
  return (
    <PanelToolButton
      label={t`${plural(count, { other: '待确认的补录：# 笔' })}`}
      title={t({ message: 'Agent 补录了成交，等你确认', context: 'tooltip' })}
      onClick={() => ctx.openPanelDialog('pending')}
    >
      {t`待确认`}
      <span className="kc-tool-count">{count}</span>
    </PanelToolButton>
  )
}

/** Agent 补录的待确认批次（有才出现）。 */
export const pendingTool: ToolSpec = {
  id: 'pending',
  label: msg`待确认`,
  side: 'left',
  render: (ctx) => <PendingButton ctx={ctx} />,
  menu: (ctx) => ({ type: 'item', label: t`待确认的补录…`, onSelect: () => ctx.openPanelDialog('pending') }),
}

const dataEntries = (ctx: PanelContext): MenuEntry[] => [
  { type: 'item', label: t`补录成交…`, onSelect: () => ctx.openPanelDialog('execution') },
  { type: 'item', label: t`导入 CSV…`, onSelect: () => ctx.openPanelDialog('import') },
  { type: 'separator' },
  { type: 'item', label: t`整库导出…`, onSelect: () => ctx.openPanelDialog('export') },
  { type: 'item', label: t`整库导入…`, onSelect: () => ctx.openPanelDialog('restore') },
  { type: 'item', label: t`重置台账…`, onSelect: () => ctx.openPanelDialog('reset') },
]

/** 台账数据菜单：补录、导入，以及整库导出、导入、重置（交易表的工具条）。 */
export const dataTool: ToolSpec = {
  id: 'data',
  label: msg`台账`,
  side: 'right',
  render: (ctx) => (
    <DropdownTool
      className="kc-tool-text"
      title={t({ message: '台账：补录、导入、整库导出 / 导入 / 重置', context: 'tooltip' })}
      label={
        <>
          {t`台账`}
          <span className="kc-caret" aria-hidden="true">
            ▾
          </span>
        </>
      }
      entries={dataEntries(ctx)}
    />
  ),
  menu: (ctx) => ({ type: 'submenu', label: t`台账`, entries: dataEntries(ctx) }),
}

/** 空白处右键时菜单追加的项（补录、导入）。 */
export const blankEntries = (ctx: PanelContext): MenuEntry[] => [
  { type: 'item', label: t`补录成交…`, onSelect: () => ctx.openPanelDialog('execution') },
  { type: 'item', label: t`导入 CSV…`, onSelect: () => ctx.openPanelDialog('import') },
]

/** 表格设置（列的显隐、宽度、顺序）。 */
export const tableSettingsTool: ToolSpec = {
  id: 'settings',
  label: msg`设置`,
  side: 'right',
  render: (ctx) => (
    <PanelToolButton
      label={t`设置`}
      title={t({ message: '表格设置：列', context: 'tooltip' })}
      onClick={() => ctx.toggleSettings()}
    >
      <Settings />
    </PanelToolButton>
  ),
  menu: (ctx) => ({ type: 'item', label: t`设置…`, onSelect: () => ctx.toggleSettings() }),
}
