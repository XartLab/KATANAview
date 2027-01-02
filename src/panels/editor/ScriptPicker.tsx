// SPDX-License-Identifier: AGPL-3.0-only
import { Popover, PopoverContent, PopoverTrigger, SearchField } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { ChevronDown, ChevronLeft } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { pineFile, searchSavedScripts, type SavedScript } from '../../analysis/script/library'
import { usePanelHost } from '../kit/host'
import { scriptStarters } from '../kit/script-starters'
import { ScriptImports, scriptKind } from '../kit/ScriptImports'
import type { EditorCommand } from './EditorCommands'
import { useEditorView } from './editor-view'
import { RowButton } from './RowButton'

/** 名单最上面那一组列几个最近打开过的。 */
const RECENT = 5
const FILE_COMMANDS = ['history', 'copy', 'rename-file', 'export', 'remove']
type Row = { id: string; name: string; note?: string; pick: () => void }

/** 顶栏左边的脚本名：点开是最近用过的和全部脚本，能搜、能挑个起点新建、能导入（照 TradingView 的脚本名菜单）。 */
export function ScriptPicker({
  files,
  selected,
  commands,
  open,
  onError,
}: {
  files: SavedScript[]
  selected: SavedScript | undefined
  /** 编辑器的命令；菜单里列对这份脚本能做的那几条。 */
  commands: readonly EditorCommand[]
  open: (id: string) => void
  onError: (message: string) => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const { recent } = useEditorView()
  const [shown, setShown] = useState(false)
  const [starting, setStarting] = useState(false)
  const [query, setQuery] = useState('')
  const pick = (id: string) => {
    setShown(false)
    open(id)
  }
  const start = async (source: string) => {
    const result = await host.scriptLibraryAction(pineFile(source, t`未命名`))
    if (!result.ok) onError(result.message)
    else if (result.id) pick(result.id)
  }
  const actions = FILE_COMMANDS.flatMap((id) => commands.find((command) => command.id === id) ?? [])
  const starters = useMemo(() => scriptStarters(), [])
  const needle = query.trim().toLowerCase()
  const row = (file: SavedScript): Row => ({ id: file.id, name: file.name, pick: () => pick(file.id) })
  const found = searchSavedScripts(files, query)
  const used = needle ? [] : recent.slice(0, RECENT).flatMap((id) => files.find((file) => file.id === id) ?? [])
  const begin = (kind: 'strategy' | 'indicator') =>
    starters
      .filter((item) => item.kind === kind && `${item.name} ${item.note}`.toLowerCase().includes(needle))
      .map((item) => ({ id: item.id, name: item.name, note: item.note, pick: () => void start(item.code) }))
  const groups: [string, Row[]][] = starting
    ? [
        [t`策略`, begin('strategy')],
        [t`指标`, begin('indicator')],
      ]
    : [
        [t`最近用过`, files.length > RECENT ? used.map(row) : []],
        [t`策略`, found.filter((file) => scriptKind(file) === 'strategy').map(row)],
        [t`指标`, found.filter((file) => scriptKind(file) === 'indicator').map(row)],
        [t`草稿`, found.filter((file) => scriptKind(file) === 'draft').map(row)],
      ]
  const list: ReactNode = groups.map(
    ([title, rows]) =>
      rows.length > 0 && (
        <section key={title}>
          <h3>{title}</h3>
          {rows.map((item) => (
            <RowButton key={item.id} aria-current={item.id === selected?.id ? 'true' : undefined} onClick={item.pick}>
              {item.name}
              {item.note && <small>{item.note}</small>}
            </RowButton>
          ))}
        </section>
      ),
  )
  return (
    <Popover
      open={shown}
      onOpenChange={(next) => {
        setShown(next)
        setStarting(false)
        setQuery('')
      }}
    >
      <PopoverTrigger className="kc-editor-name" aria-label={t`我的脚本`}>
        <b>{selected?.name ?? t`选择脚本`}</b>
        <ChevronDown aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="start" className="kc-editor-picker" aria-label={starting ? t`新建脚本` : t`我的脚本`}>
        {starting && (
          <RowButton className="kc-editor-back" onClick={() => setStarting(false)}>
            <ChevronLeft aria-hidden />
            {t`新建脚本`}
          </RowButton>
        )}
        <SearchField
          size="sm"
          label={starting ? t`搜索起点` : t`搜索脚本`}
          labels={{ clear: t`清空搜索` }}
          value={query}
          onValueChange={setQuery}
        />
        <div className="kc-editor-list">
          {!starting && !needle && actions.length > 0 && (
            <section>
              {actions.map((action) => (
                <RowButton
                  key={action.id}
                  onClick={() => {
                    setShown(false)
                    action.run()
                  }}
                >
                  {action.label}
                </RowButton>
              ))}
            </section>
          )}
          {list}
          {query && !groups.some(([, rows]) => rows.length) && <p>{t`没有匹配的脚本`}</p>}
        </div>
        {!starting && (
          <ScriptImports
            open={pick}
            onError={onError}
            onNew={() => {
              setQuery('')
              setStarting(true)
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  )
}
