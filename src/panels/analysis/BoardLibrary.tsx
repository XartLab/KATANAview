// SPDX-License-Identifier: AGPL-3.0-only
import { SearchField } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import { useId, useState } from 'react'
import { BUILT_IN_TOOLS } from '../../analysis/tools'
import { TOOL_CATEGORIES, toolCategory } from '../../analysis/tool-meta'

// 看板的组件库：靠右的一条，列出能放进格子的分析工具，可按名字或描述搜；点一个就加进看板。
// 照复盘吧看盘工作台「添加模块」的抽屉（84x.cn，2026-11-11 读自页面：右侧一条、顶上搜索、每项名字加一行描述）。
// 现在列的是内置分析工具；复盘吧那边 276 个组件里我们还没有的，等数据源接上、工具做出来就自然出现在这里。
// 按分类分组（#2194，学 OpenBB Workspace 的组件库按 category 分组；分类表在 analysis/tool-meta.ts）：A 股的工具各归一类，别的收在最后的「通用」。
export function BoardLibrary({
  used,
  into,
  onAdd,
  onClose,
}: {
  /** 已经在看板里的工具编号（往一格里叠页签时是那一格已有的）：标出来，不拦着再加。 */
  used: ReadonlySet<string>
  /** 要叠进去的那一格的名字；没有就是新开一格。 */
  into?: string
  onAdd: (tool: string) => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const [query, setQuery] = useState('')
  const listId = useId()
  const needle = query.trim().toLowerCase()
  // 还没接数据源的组件也能搜到，但不能添加到看板。
  const tools = BUILT_IN_TOOLS.filter(
    (tool) => needle === '' || `${tool.name} ${tool.description}`.toLowerCase().includes(needle),
  )
  const groups = [
    ...TOOL_CATEGORIES.map((category) => ({
      id: category.id as string,
      name: category.name(),
      tools: tools.filter((tool) => toolCategory(tool.id) === category.id),
    })),
    { id: 'general', name: t`通用`, tools: tools.filter((tool) => toolCategory(tool.id) === undefined) },
  ].filter((group) => group.tools.length > 0)
  return (
    <aside
      className="kc-board-library"
      aria-label={t`组件库`}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key !== 'Escape') return
        event.stopPropagation()
        onClose()
      }}
    >
      <header className="kc-board-library-head">
        <b>{into ? t`加页签到「${into}」` : t`添加组件`}</b>
        <span className="kc-board-library-count">{tools.length}</span>
        <button type="button" className="kc-board-ctl" aria-label={t`关闭组件库`} onClick={onClose}>
          <X aria-hidden="true" />
        </button>
      </header>
      <SearchField
        size="sm"
        className="kc-board-library-search w-auto"
        value={query}
        label={t`搜索组件`}
        placeholder={t`搜索组件名或描述`}
        labels={{ clear: t`清空搜索` }}
        aria-controls={listId}
        // 抽屉是用户点「添加组件」打开的，下一步就是搜，焦点直接进搜索框。
        autoFocus
        onValueChange={setQuery}
      />
      <div id={listId} className="kc-board-library-list">
        {groups.map((group) => (
          <section key={group.id} className="kc-board-library-group" aria-label={group.name}>
            <h3 className="kc-board-library-group-name">{group.name}</h3>
            <ul>
              {group.tools.map((tool) => (
                <li key={tool.id}>
                  <button
                    type="button"
                    className="kc-board-library-item"
                    disabled={tool.pending}
                    onClick={() => onAdd(tool.id)}
                  >
                    <b>{tool.name}</b>
                    {used.has(tool.id) ? <em>{t`已在看板里`}</em> : null}
                    <span>{tool.description}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {tools.length === 0 ? <p className="kc-board-library-empty">{t`没有匹配的组件`}</p> : null}
      </div>
    </aside>
  )
}
