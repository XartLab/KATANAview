// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { ArrowUpToLine, Download, Settings } from 'lucide-react'
import { LEVEL_NAMES, LOG_LEVELS, isFeedSource, log, type LogLevel } from '../../logging/log'
import { downloadText } from '../kit/download'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import { ToolButton } from '../kit/toolbar/PanelToolbar'
import type { FieldSpec, MenuEntry, PanelContext, PanelSpec, ToolSpec } from '../kit/types'
import { LevelToggle } from './LevelToggle'
import { LogSearch } from './LogSearch'
import { levelOptions, sourceOptions, activeLevels, exportFile, toggleLevel } from './logs-view'
import { lazyBody, lazyDialog } from '../kit/lazy-body'

const LogsSettingsDialog = lazyDialog(() => import('./LogsSettingsDialog'), 'LogsSettingsDialog')

const LogsBody = lazyBody(() => import('./LogsBody'), 'LogsBody')

// 日志：目录「工具」组的「日志」，菜单 › 帮助 › 日志 也打开它（#235）。照 ATAS X 8.0.15 Menu › Help › Logs，2026-10-11 实测（#232）：
// Time（最新的在前）、Source、Message 三列；Errors / Warnings / Info / Debug 四个级别开关、Allow auto-scrolling、
// Open logs folder、Logs settings。我们的差别：ATAS 是菜单里的浮动窗口，这里是普通面板；「打开日志目录」换成「导出」
// （日志只存在内存里）；另外补了按来源筛选和搜索消息（ATAS 没有）。
// 日志本身是整个页面共用的一份（src/logging），面板只读；下面这些显示选项才是面板自己的设置，在工具条上改，跟着面板存。

const fields: FieldSpec[] = [
  {
    key: 'levels',
    label: msg`显示的级别`,
    tab: 'view',
    type: 'multi',
    default: LOG_LEVELS.slice(),
    get options() {
      return levelOptions()
    },
  },
  { key: 'autoScroll', label: msg`自动滚动`, tab: 'view', type: 'bool', default: true },
  {
    key: 'source',
    label: msg`来源`,
    tab: 'view',
    type: 'enum',
    default: 'all',
    get options() {
      return sourceOptions()
    },
    // 行情源是服务运行时报的，存档里选着的那个在清单到之前选项里还没有：按前缀认（#1666）。
    accepts: isFeedSource,
  },
  { key: 'query', label: msg`搜索`, tab: 'view', type: 'text', default: '', maxLength: 200 },
]

const sourceName = (ctx: PanelContext) =>
  sourceOptions()
    .find(([id]) => id === ctx.settings.source)?.[1]
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 来源树缩进用的全角空格
    .replaceAll('　', '') ?? t`全部来源`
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
  // 现读：切语言后下一次读就是新的
  get label() {
    return t`显示${LEVEL_NAMES[level]}`
  },
  side: 'left',
  render: (ctx) => <LevelToggle ctx={ctx} level={level} />,
  menu: (ctx) => ({
    type: 'item',
    label: t`显示${LEVEL_NAMES[level]}`,
    checked: activeLevels(ctx).includes(level),
    onSelect: () => toggleLevel(ctx, level),
  }),
})

const tools: ToolSpec[] = [
  ...LOG_LEVELS.map(levelTool),
  {
    id: 'source',
    label: msg`来源`,
    side: 'left',
    render: (ctx) => (
      <DropdownTool
        className={`kc-tool-text${ctx.settings.source !== 'all' ? ' is-on' : ''}`}
        title={t({ message: `来源：${sourceName(ctx)}`, context: 'tooltip' })}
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
    menu: (ctx) => ({ type: 'submenu', label: t`来源`, entries: sourceEntries(ctx) }),
  },
  {
    id: 'search',
    label: msg`搜索`,
    side: 'left',
    render: (ctx) => <LogSearch ctx={ctx} />,
    // 搜索框放不下时进 ⋮ 菜单没有对应的样子：给出清空搜索。
    menu: (ctx) => ({
      type: 'item',
      label: t`清空搜索`,
      disabled: ctx.settings.query === '',
      onSelect: () => ctx.dispatch({ type: 'set', key: 'query', value: '' }),
    }),
  },
  {
    id: 'autoScroll',
    label: msg`自动滚动`,
    side: 'right',
    render: (ctx) => (
      <ToolButton
        label={t`自动滚动`}
        title={t({ message: '自动滚动：新日志来了回到最新的一行', context: 'tooltip' })}
        pressed={ctx.settings.autoScroll === true}
        onClick={() => toggleAutoScroll(ctx)}
      >
        <ArrowUpToLine />
      </ToolButton>
    ),
    menu: (ctx) => ({
      type: 'item',
      label: t`自动滚动`,
      checked: ctx.settings.autoScroll === true,
      onSelect: () => toggleAutoScroll(ctx),
    }),
  },
  {
    id: 'export',
    label: msg`导出`,
    side: 'right',
    render: () => (
      <ToolButton
        label={t`导出日志`}
        title={t({ message: '导出全部日志为文本文件', context: 'tooltip' })}
        onClick={exportLogs}
      >
        <Download />
      </ToolButton>
    ),
    menu: () => ({ type: 'item', label: t`导出日志…`, onSelect: exportLogs }),
  },
  {
    id: 'settings',
    label: msg`日志设置`,
    side: 'right',
    render: (ctx) => (
      <ToolButton label={t`日志设置`} onClick={() => ctx.openPanelDialog('settings')}>
        <Settings />
      </ToolButton>
    ),
    menu: (ctx) => ({ type: 'item', label: t`日志设置…`, onSelect: () => ctx.openPanelDialog('settings') }),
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
