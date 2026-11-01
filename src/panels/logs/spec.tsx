// SPDX-License-Identifier: AGPL-3.0-only
import { ArrowUpToLine, Download, Settings } from 'lucide-react'
import { LEVEL_NAMES, LOG_LEVELS, log, type LogLevel } from '../../logging/log'
import { downloadText } from '../kit/download'
import { DropdownTool } from '../kit/MenuEntries'
import { ToolButton } from '../kit/PanelToolbar'
import type { FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { LevelToggle } from './LevelToggle'
import { LogsBody } from './LogsBody'
import { LogsSettingsDialog } from './LogsSettingsDialog'
import { LogSearch } from './LogSearch'
import { levelOptions, sourceOptions, activeLevels, exportFile, toggleLevel } from './logs-view'

// 日志：目录「工具」组的「日志」，菜单 › 帮助 › 日志 也打开它（#235）。照 ATAS X 8.0.15 Menu › Help › Logs，2026-10-11 实测（#232）：
// Time（最新的在前）、Source、Message 三列；Errors / Warnings / Info / Debug 四个级别开关、Allow auto-scrolling、
// Open logs folder、Logs settings。我们的差别：ATAS 是菜单里的浮动窗口，这里是普通面板；「打开日志目录」换成「导出」
// （日志只存在内存里）；另外补了按来源筛选和搜索消息（ATAS 没有）。
// 日志本身是整个页面共用的一份（src/logging），面板只读；下面这些显示选项才是面板自己的设置，在工具条上改，跟着面板存。

const fields: FieldSpec[] = [
  {
    key: 'levels',
    label: '显示的级别',
    tab: 'view',
    type: 'multi',
    default: LOG_LEVELS.slice(),
    get options() {
      return levelOptions()
    },
  },
  { key: 'autoScroll', label: '自动滚动', tab: 'view', type: 'bool', default: true },
  {
    key: 'source',
    label: '来源',
    tab: 'view',
    type: 'enum',
    default: 'all',
    get options() {
      return sourceOptions()
    },
  },
  { key: 'query', label: '搜索', tab: 'view', type: 'text', default: '', maxLength: 200 },
]

const sourceName = (ctx: PanelContext) =>
  sourceOptions()
    .find(([id]) => id === ctx.settings.source)?.[1]
    .replaceAll('　', '') ?? '全部来源'
const sourceEntries = (ctx: PanelContext): MenuEntry[] =>
  sourceOptions().map(([id, label]): MenuEntry => ({
    type: 'item',
    label,
    checked: ctx.settings.source === id,
    onSelect: () => ctx.dispatch({ type: 'set', key: 'source', value: id }),
  }))

const exportLogs = () => {
  const file = exportFile(log.entries(), Date.now())
  downloadText(file.text, file.name, 'text/plain;charset=utf-8')
}
const toggleAutoScroll = (ctx: PanelContext) =>
  ctx.dispatch({ type: 'set', key: 'autoScroll', value: ctx.settings.autoScroll !== true })

const levelTool = (level: LogLevel): ToolSpec => ({
  id: `level-${level}`,
  label: `显示${LEVEL_NAMES[level]}`,
  side: 'left',
  render: (ctx) => <LevelToggle ctx={ctx} level={level} />,
  menu: (ctx) => ({
    type: 'item',
    label: `显示${LEVEL_NAMES[level]}`,
    checked: activeLevels(ctx).includes(level),
    onSelect: () => toggleLevel(ctx, level),
  }),
})

const tools: ToolSpec[] = [
  ...LOG_LEVELS.map(levelTool),
  {
    id: 'source',
    label: '来源',
    side: 'left',
    render: (ctx) => (
      <DropdownTool
        className={`kc-tool-text${ctx.settings.source !== 'all' ? ' is-on' : ''}`}
        title={`来源：${sourceName(ctx)}`}
        label={
          <>
            {sourceName(ctx)}
            <span className="kc-caret" aria-hidden="true">
              ▾
            </span>
          </>
        }
        entries={sourceEntries(ctx)}
      />
    ),
    menu: (ctx) => ({ type: 'submenu', label: '来源', entries: sourceEntries(ctx) }),
  },
  {
    id: 'search',
    label: '搜索',
    side: 'left',
    render: (ctx) => <LogSearch ctx={ctx} />,
    // 搜索框放不下时进 ⋮ 菜单没有对应的样子：给出清空搜索。
    menu: (ctx) => ({
      type: 'item',
      label: '清空搜索',
      disabled: ctx.settings.query === '',
      onSelect: () => ctx.dispatch({ type: 'set', key: 'query', value: '' }),
    }),
  },
  {
    id: 'autoScroll',
    label: '自动滚动',
    side: 'right',
    render: (ctx) => (
      <ToolButton
        label="自动滚动"
        title="自动滚动：新日志来了回到最新的一行"
        pressed={ctx.settings.autoScroll === true}
        onClick={() => toggleAutoScroll(ctx)}
      >
        <ArrowUpToLine />
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: '自动滚动',
      checked: ctx.settings.autoScroll === true,
      onSelect: () => toggleAutoScroll(ctx),
    }),
  },
  {
    id: 'export',
    label: '导出',
    side: 'right',
    render: () => (
      <ToolButton label="导出日志" title="导出全部日志为文本文件" onClick={exportLogs}>
        <Download />
      </ToolButton>
    ),
    menu: () => ({ type: 'item', label: '导出日志…', onSelect: exportLogs }),
  },
  {
    id: 'settings',
    label: '日志设置',
    side: 'right',
    render: (ctx) => (
      <ToolButton label="日志设置" onClick={() => ctx.openPanelDialog('settings')}>
        <Settings />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: '日志设置…', onSelect: () => ctx.openPanelDialog('settings') }),
  },
]

export const logsSpec: PanelSpec = {
  kind: 'logs',
  tabs: [],
  fields,
  tools,
  Body: LogsBody,
  dialogs: { settings: LogsSettingsDialog },
  // 日志不要连接，一直在记。
  status: () => 'ready',
}
