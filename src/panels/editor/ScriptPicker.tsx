// SPDX-License-Identifier: AGPL-3.0-only
import { Popover, PopoverContent, PopoverTrigger, SearchField } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { ChevronDown } from 'lucide-react'
import { useMemo, useState } from 'react'
import { searchSavedScripts, type SavedScript } from '../../analysis/script/library'
import { ScriptImports, scriptKind } from '../kit/ScriptImports'

/** 顶栏左边的脚本名：点开就是全部脚本，能搜、能新建、能导入（照 TradingView 编辑器的脚本名菜单）。 */
export function ScriptPicker({
  files,
  selected,
  open,
  onError,
}: {
  files: SavedScript[]
  selected: SavedScript | undefined
  open: (id: string) => void
  onError: (message: string) => void
}) {
  const { t } = useLingui()
  const [shown, setShown] = useState(false)
  const [query, setQuery] = useState('')
  const groups = useMemo(() => {
    const result = { strategy: [] as SavedScript[], indicator: [] as SavedScript[], draft: [] as SavedScript[] }
    for (const file of searchSavedScripts(files, query)) result[scriptKind(file)].push(file)
    return result
  }, [query, files])
  const pick = (id: string) => {
    setShown(false)
    open(id)
  }
  return (
    <Popover open={shown} onOpenChange={setShown}>
      <PopoverTrigger className="kc-editor-name" aria-label={t`我的脚本`}>
        <b>{selected?.name ?? t`选择脚本`}</b>
        <ChevronDown aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="start" className="kc-editor-picker" aria-label={t`我的脚本`}>
        <SearchField
          size="sm"
          label={t`搜索脚本`}
          labels={{ clear: t`清空搜索` }}
          value={query}
          onValueChange={setQuery}
        />
        <div className="kc-editor-list">
          {(['strategy', 'indicator', 'draft'] as const).map(
            (kind) =>
              groups[kind].length > 0 && (
                <section key={kind}>
                  <h3>{kind === 'strategy' ? t`策略` : kind === 'indicator' ? t`指标` : t`草稿`}</h3>
                  {groups[kind].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-current={f.id === selected?.id ? 'true' : undefined}
                      onClick={() => pick(f.id)}
                    >
                      {f.name}
                    </button>
                  ))}
                </section>
              ),
          )}
          {query && !Object.values(groups).some((group) => group.length) && <p>{t`没有匹配的脚本`}</p>}
        </div>
        <ScriptImports
          open={pick}
          onError={onError}
          template={selected && scriptKind(selected) === 'strategy' ? 'strategy' : 'indicator'}
        />
      </PopoverContent>
    </Popover>
  )
}
