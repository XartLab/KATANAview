// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Upload } from 'lucide-react'
import { useRef, useState, type ChangeEvent } from 'react'
import { openSourceIds } from '../../connections/connect/connection'
import { useDirectory } from '../../connections/sources/data-sources'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { inputClass } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import type { PanelDialogProps } from '../kit/types'
import { homeList, isVirtualView, resolveWatchlist, watchlistSymbols } from '../kit/symbol/watchlists'
import { watchlistName } from '../kit/symbol/watchlist-name'
import { parseImport } from './import-codes'

// 导入自选（#2168，TSP W02）：粘贴代码或选一个券商导出的 txt / csv / blk 文件，先预览（有效、无效、已在列表里）再确认加进当前列表。
// 文件只在浏览器本地读，不上传。认的写法与出处在 import-codes.ts。有效是指：写法认得出，并且品种目录里有（目录没取到时只能核写法，预览里写明）。

const ASHARE = new Set(['XSHG', 'XSHE', 'BJSE'])

/** 文件按 UTF-8 读；里面有乱码替换符（国内软件导出常是 GBK）就改按 GBK 读。 */
async function readText(file: File): Promise<string> {
  const bytes = await file.arrayBuffer()
  const utf8 = new TextDecoder('utf-8').decode(bytes)
  if (!utf8.includes('�')) return utf8
  try {
    return new TextDecoder('gbk').decode(bytes)
  } catch {
    return utf8
  }
}

/** 预览最多列几行：只为不撑爆对话框，没有渲染耗时的实测依据，待定。 */
const PREVIEW_ROWS = 200

export function ImportDialog({ ctx, open, onClose }: PanelDialogProps) {
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSession(session + 1)
  }
  if (!open) return null
  return <ImportForm key={session} ctx={ctx} onClose={onClose} />
}

function ImportForm({ ctx, onClose }: { ctx: PanelDialogProps['ctx']; onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  // 在「全部」「未分组」里导入：加进第一个普通列表
  const list = isVirtualView(ctx.settings.list) ? homeList(lists) : resolveWatchlist(lists, ctx.settings.list)
  const listName = watchlistName(list)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)

  const present = new Set(watchlistSymbols(list))
  // 品种目录里有 A 股品种才能拿它核；没有（没连数据源、还没取到）就只核写法。
  const checkable =
    directory?.status === 'ready' && [...directory.byRef.values()].some((item) => ASHARE.has(item.venue))
  const rows = parseImport(text).map((row) => {
    if (row.ref === null)
      return {
        ...row,
        status: 'invalid' as const,
        note: row.why === 'unknown-range' ? t`代码段不认识` : t`不是 6 位代码`,
      }
    if (present.has(row.ref)) return { ...row, status: 'present' as const, note: t`已在列表里` }
    if (checkable && !directory.byRef.has(row.ref))
      return { ...row, status: 'invalid' as const, note: t`品种目录里没有` }
    return { ...row, status: 'valid' as const, note: '' }
  })
  const valid = rows.filter((row) => row.status === 'valid')
  const invalid = rows.filter((row) => row.status === 'invalid').length
  const existing = rows.filter((row) => row.status === 'present').length

  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0]
    event.target.value = ''
    if (!chosen) return
    setText(await readText(chosen))
    setError('')
  }
  const confirm = () => {
    const result = host.watchlistAction({
      type: 'add',
      list: list.id,
      symbols: valid.flatMap((row) => (row.ref ? [row.ref] : [])),
    })
    if (!result.ok) {
      setError(result.message)
      return
    }
    onClose()
  }
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`导入自选`}
      description={t`粘贴代码，或选券商导出的 txt、csv、blk 文件（通达信、同花顺、东方财富的导出表带「代码」列即可）。文件只在本机读，不上传。`}
      width={520}
      footer={
        <>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" disabled={valid.length === 0} onClick={confirm}>
            {valid.length ? t`加入「${listName}」（${valid.length}）` : t`加入「${listName}」`}
          </Button>
        </>
      }
    >
      <div className="k-dlg-body kc-wl-import">
        <textarea
          aria-label={t`要导入的代码`}
          className={inputClass({ multiline: true, className: 'kc-wl-import-text' })}
          autoFocus
          placeholder={t`600519 000001 300750，空格、逗号、换行隔开；也认 SH600519、600519.SH`}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <div className="kc-wl-import-bar">
          <Button size="sm" onClick={() => file.current?.click()}>
            <Upload aria-hidden="true" />
            {t`选文件…`}
          </Button>
          <input
            ref={file}
            type="file"
            accept=".txt,.csv,.blk,.tsv,text/plain,text/csv"
            aria-label={t`选择导入文件`}
            hidden
            onChange={(event) => void pick(event)}
          />
          {rows.length > 0 && (
            <span role="status" data-testid="import-summary">
              {t`${plural(valid.length, { other: '# 个有效' })}，${plural(invalid, { other: '# 个无效' })}，${plural(existing, { other: '# 个已在列表里' })}`}
            </span>
          )}
        </div>
        {rows.length > 0 && !checkable && <p className="kc-wl-import-note">{t`品种目录还没取到，这里只核了写法。`}</p>}
        {rows.length > 0 && (
          <div className="kc-wl-import-list" role="list" aria-label={t`导入预览`}>
            {rows.slice(0, PREVIEW_ROWS).map((row) => (
              <div
                key={row.raw}
                role="listitem"
                className={`kc-wl-import-row is-${row.status}`}
                data-status={row.status}
              >
                <span>{row.ref ?? row.raw}</span>
                <span>{row.name ?? ''}</span>
                <span>{row.note}</span>
              </div>
            ))}
            {rows.length > PREVIEW_ROWS && (
              <p className="kc-wl-import-note">{t`只列前 ${PREVIEW_ROWS} 项，确认时全部处理。`}</p>
            )}
          </div>
        )}
        {error && (
          <p className="kc-wl-range-bad" role="alert">
            {error}
          </p>
        )}
      </div>
    </ConsoleDialog>
  )
}
