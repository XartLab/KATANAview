// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { Trans, useLingui } from '@lingui/react/macro'
import { Check, Copy, Download, FilePenLine, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { scriptDescription, exportScript } from '../../kit/ScriptImports'
import type { SavedScript } from '../../../analysis/script/library'
import { IconButton } from '../../../ui/IconButton'
import { Led } from '../../../ui/Led'
import { TextInput } from '../../../ui/TextInput'
import { pointerPick } from '../../../ui/hover-props'

// 指标库的「我的脚本」（#182，照 TradingView 指标窗口的 My scripts）：存下来的指标脚本一行一个，点一下加到图上；
// 行上能改名（就地改，回车存、Esc 放弃）、删（点一下变成「确认删除」，再点才删）。跟内置指标的行同一套样子与键盘操作。

export function MyScripts({
  scripts,
  active,
  onChart,
  onActive,
  onAdd,
  onEdit,
  onCopy,
  onRename,
  onRemove,
}: {
  scripts: readonly SavedScript[]
  active: number
  /** 每份脚本在这张图上有几个。 */
  onChart: (saved: SavedScript) => number
  onActive: (index: number) => void
  onAdd: (saved: SavedScript) => void
  onEdit: (file: SavedScript) => void
  onCopy: (file: SavedScript) => void
  onRename: (saved: SavedScript, name: string) => Promise<string | null>
  onRemove: (saved: SavedScript) => void
}) {
  const { t } = useLingui()
  const [editing, setEditing] = useState<{ id: string; name: string; error: string | null } | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const title = t`我的脚本`
  const commit = async (saved: SavedScript) => {
    if (!editing) return
    const error = await onRename(saved, editing.name)
    setEditing(error ? { ...editing, error } : null)
  }
  return (
    <>
      <div className="k-label kc-ib-head">
        {title}
        <span>{scripts.length}</span>
      </div>
      <div role="listbox" aria-label={title}>
        {scripts.map((saved, index) => {
          const count = onChart(saved)
          const renaming = editing?.id === saved.id
          return (
            <div
              key={saved.id}
              role="option"
              aria-selected={index === active}
              aria-label={saved.name}
              className="kc-ib-row kc-ib-row-plain"
              {...pointerPick(() => onActive(index))}
              onClick={(event) => {
                // 行上的按钮与改名框各管各的；行上别处（含「添加」）一点就加到图上。
                if (renaming || (event.target as Element).closest('button, input')) return
                onAdd(saved)
              }}
            >
              <span className="kc-ib-main">
                {renaming ? (
                  <TextInput
                    size="sm"
                    className="kc-ib-rename"
                    aria-label={t`新名字`}
                    autoFocus
                    value={editing.name}
                    onChange={(event) => setEditing({ ...editing, name: event.target.value, error: null })}
                    onKeyDown={(event) => {
                      event.stopPropagation()
                      if (event.key === 'Enter') void commit(saved)
                      if (event.key === 'Escape') {
                        event.preventDefault()
                        setEditing(null)
                      }
                    }}
                  />
                ) : (
                  <b>
                    {saved.name}
                    {count > 0 && (
                      <span className="kc-ib-on">
                        <Led state="on" label={t`已在图上`} />
                        <Trans>图上 {count}</Trans>
                      </span>
                    )}
                  </b>
                )}
                <span className="kc-ib-meta">
                  {renaming && editing.error ? editing.error : scriptDescription(saved)}
                </span>
              </span>
              <span className="kc-ib-side kc-ib-script-side">
                {renaming ? (
                  <>
                    <IconButton label={t`保存名字`} onClick={() => commit(saved)}>
                      <Check />
                    </IconButton>
                    <IconButton label={t`取消改名`} onClick={() => setEditing(null)}>
                      <X />
                    </IconButton>
                  </>
                ) : removing === saved.id ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="kc-ib-confirm"
                    onClick={() => {
                      setRemoving(null)
                      onRemove(saved)
                    }}
                  >
                    {count > 0 ? t`只删文件，保留图层` : t`确认删除`}
                  </Button>
                ) : (
                  <>
                    <IconButton label={t`添加：${saved.name}`} onClick={() => onAdd(saved)}>
                      <Plus />
                    </IconButton>
                    <IconButton label={t`编辑：${saved.name}`} onClick={() => onEdit(saved)}>
                      <FilePenLine />
                    </IconButton>
                    <IconButton label={t`复制：${saved.name}`} onClick={() => onCopy(saved)}>
                      <Copy />
                    </IconButton>
                    <IconButton label={t`导出：${saved.name}`} onClick={() => exportScript(saved)}>
                      <Download />
                    </IconButton>
                    <IconButton
                      label={t`改名：${saved.name}`}
                      onClick={() => {
                        setRemoving(null)
                        setEditing({ id: saved.id, name: saved.name, error: null })
                      }}
                    >
                      <Pencil />
                    </IconButton>
                    <IconButton label={t`删除：${saved.name}`} onClick={() => setRemoving(saved.id)}>
                      <Trash2 />
                    </IconButton>
                  </>
                )}
              </span>
            </div>
          )
        })}
      </div>
    </>
  )
}
