// SPDX-License-Identifier: AGPL-3.0-only
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@katana-ui/react'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import {
  Activity,
  AlignStartVertical,
  CandlestickChart,
  ChartLine,
  ChartSpline,
  Clock,
  Eye,
  EyeOff,
  FileCode,
  Footprints,
  Layers,
  LayoutGrid,
  Library,
  Minus,
  Search,
  Star,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { CRYPTO_OPEN_INTEREST } from '@katanaview/market/wire/crypto'
import { SCRIPT_REF } from '../../../analysis/script/definition'
import type { SavedScript } from '../../../analysis/script/library'
import { openSourceIds } from '../../../connections/connect/connection'
import { datasetProvider } from '../../../connections/sources/sources'
import { useLocaleLoaded } from '../../../i18n/use-locale-loaded'
import '../../../styles/indicator-library.css'
import { Button } from '../../../ui/Button'
import { closeAutoFocus, useFinalFocus } from '../../../ui/focus-return'
import { pointerPick } from '../../../ui/hover-props'
import { IconButton } from '../../../ui/IconButton'
import { TextInput } from '../../../ui/TextInput'
import { usePanelHost } from '../../kit/host'
import { applyFile, checkPine } from '../../kit/run-script'
import { ScriptImports, useFileActions } from '../../kit/ScriptImports'
import { usePanelSource } from '../../kit/symbol/resolve-symbol'
import { searchMarket } from '../../kit/symbol/search-market'
import type { PanelDialogProps } from '../../kit/types'
import { indicatorLayers } from '../context-menu'
import { dataHave, missingNeeds } from '../data-needs'
import { layerTitle } from '../hud/readout'
import { needOf } from './indicator-needs'
import { IndicatorPresets } from './IndicatorPresets'
import {
  categoryName,
  INDICATOR_CATEGORIES,
  needName,
  type IndicatorCategory,
  type IndicatorPreset,
} from './indicators'
import { rowLayers, shelfGroups, strategyGroupName, type Shelf, type ShelfRow } from './indicator-shelves'
import { MyScripts } from './MyScripts'

// 选指标的窗口照 TradingView：左边一竖条分类，右边一份名单，点一行加一个，窗口不关；搜索一次搜全部。
// 比它多的：加上的当场看得见（不压黑图表），行上写图上有几个、能就地拿掉，「图上」一栏管已经加的。
// 当前数据源给不了数据的行写明缺什么；常用组合（#1653）是 KATANA 自己的。

const CATEGORY_ICON: Record<IndicatorCategory, LucideIcon> = {
  orderflow: Activity,
  bidask: AlignStartVertical,
  clusters: Footprints,
  technical: ChartSpline,
  patterns: CandlestickChart,
  community: Users,
}

export function IndicatorDialog({ ctx, open, onClose, params }: PanelDialogProps) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const returnFocus = useFinalFocus()
  const prefs = useSelector(host.store, (state) => state.prefs)
  const [shelf, setShelf] = useState<Shelf>(params === 'strategies' ? 'strategies' : 'all')
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const showError = (text: string) => setMessage({ text, bad: true })
  const files = useFileActions(showError)
  const searchInput = useRef<HTMLInputElement>(null)

  // 没选品种或没连上时不知道有什么数据，是 null。
  const dataSource = usePanelSource(ctx.instance.symbol, ctx.instance.id)
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const have = dataSource
    ? dataHave(dataSource.feed(), datasetProvider(CRYPTO_OPEN_INTEREST.id, connections) !== null)
    : null

  const searching = query.trim() !== ''
  const layers = ctx.instance.config.layers
  const onChart = indicatorLayers(ctx)
  const enReady = useLocaleLoaded('en')
  const groups = useMemo(
    () => shelfGroups(shelf, query, prefs),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 名字随界面语言，英文原名要等英文目录加载好
    [shelf, query, prefs.scripts, prefs.indicatorFavorites, prefs.indicatorRecents, enReady, i18n.locale],
  )
  const managing = shelf === 'scripts' && !searching
  const rows = groups.flatMap((group) => group.rows)
  const count = managing ? prefs.scripts.length : rows.length
  const at = Math.min(active, count - 1)

  const openEditor = (fileId?: string) => {
    const result = host.showScriptPanel(ctx.instance.id, 'editor', fileId)
    if (result.ok) onClose()
    else showError(result.message)
  }
  const addScript = async (saved: SavedScript) => {
    if (saved.language) {
      const check = await checkPine(saved.script)
      if (!check.ok) return openEditor(saved.id)
    }
    const result = applyFile(host, ctx.workspaceId, ctx.instance.id, saved)
    setMessage(result.ok ? null : { text: result.message, bad: true })
  }
  const add = (row: ShelfRow) => {
    if (row.kind === 'script') return void addScript(row.saved)
    const result = ctx.dispatch(
      row.kind === 'indicator'
        ? { type: 'addLayer', ref: row.item.ref }
        : { type: 'addLayer', ref: row.example.ref ?? SCRIPT_REF, script: row.example.script },
    )
    setMessage(result.ok ? null : { text: result.message, bad: true })
  }
  const drop = (id: string) => ctx.dispatch({ type: 'layer', id, remove: true })
  const addPreset = (preset: IndicatorPreset) => {
    for (const ref of preset.refs) {
      const result = ctx.dispatch({ type: 'addLayer', ref })
      if (!result.ok) return showError(result.message)
    }
    setMessage({
      text: t`${plural(preset.refs.length, { other: `已添加「${preset.title}」# 个指标` })}`,
      bad: false,
    })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (count === 0) return
    if (event.key === 'ArrowDown') setActive(Math.min(count - 1, at + 1))
    else if (event.key === 'ArrowUp') setActive(Math.max(0, at - 1))
    else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      if (managing) void addScript(prefs.scripts[at])
      else add(rows[at])
    } else return
    event.preventDefault()
  }
  const go = (next: Shelf) => {
    setShelf(next)
    setQuery('')
    setActive(0)
    searchInput.current?.focus()
  }

  const shelfButton = (id: Shelf, Icon: LucideIcon, name: string, amount = 0) => (
    <button key={id} type="button" aria-pressed={!searching && shelf === id} onClick={() => go(id)}>
      <Icon aria-hidden />
      {name}
      {amount > 0 && <span aria-hidden>{amount}</span>}
    </button>
  )
  const groupName = (id: string) =>
    strategyGroupName(id) ??
    (INDICATOR_CATEGORIES.some((category) => category === id) ? categoryName(id as IndicatorCategory) : null) ??
    { scripts: t`我的脚本`, all: t`指标`, strategies: t`策略`, examples: t`示例` }[id] ??
    null
  const empty = searching
    ? t`没有匹配的`
    : { favorites: t`点指标左边的星，就收在这里`, recent: t`用过的指标会排在这里`, chart: t`图上还没有指标` }[
        shelf as string
      ]

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent
        bare
        overlayClassName="kc-lib-backdrop"
        className="kc-lib k-glass"
        onOpenAutoFocus={(event) => {
          if (!searchInput.current) return
          event.preventDefault()
          searchInput.current.focus()
        }}
        onCloseAutoFocus={closeAutoFocus(returnFocus)}
      >
        <DialogTitle bare className="kc-visually-hidden">
          {t`指标`}
        </DialogTitle>
        <DialogDescription bare className="kc-visually-hidden">
          {t`点一行就加到图上，可以连着加。`}
        </DialogDescription>
        <label className="kc-lib-search">
          <Search aria-hidden />
          <TextInput
            ref={searchInput}
            aria-label={t`搜索指标`}
            placeholder={t`搜索指标、策略和我的脚本`}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActive(0)
            }}
            onKeyDown={onKeyDown}
          />
          <IconButton label={t`关闭`} onClick={onClose}>
            <X />
          </IconButton>
        </label>
        <nav className="kc-lib-rail" aria-label={t`分类`}>
          {shelfButton('chart', ChartLine, t`图上`, onChart.length)}
          {shelfButton('favorites', Star, t`收藏`, prefs.indicatorFavorites.length)}
          {shelfButton('recent', Clock, t`最近使用`)}
          {shelfButton('scripts', FileCode, t`我的脚本`, prefs.scripts.length)}
          <hr />
          {shelfButton('all', LayoutGrid, t`全部指标`)}
          {INDICATOR_CATEGORIES.map((id) => shelfButton(id, CATEGORY_ICON[id], categoryName(id)))}
          <hr />
          {shelfButton('presets', Layers, t`常用组合`)}
          {shelfButton('strategies', ChartSpline, t`策略`)}
          {shelfButton('examples', Library, t`示例`)}
        </nav>
        <section className="kc-lib-list" aria-label={t`指标`}>
          {searching || !(shelf === 'scripts' || shelf === 'strategies') ? null : (
            <ScriptImports
              open={openEditor}
              onError={showError}
              template={shelf === 'strategies' ? 'strategy' : 'indicator'}
            />
          )}
          {shelf === 'chart' && !searching ? (
            <ul>
              {onChart.map((layer) => (
                <li key={layer.id} className="kc-lib-layer" data-hidden={layer.hidden || undefined}>
                  <b>{layerTitle(layer)}</b>
                  <IconButton
                    label={layer.hidden ? t`显示 ${layerTitle(layer)}` : t`隐藏 ${layerTitle(layer)}`}
                    onClick={() => ctx.dispatch({ type: 'layer', id: layer.id, hidden: !layer.hidden })}
                  >
                    {layer.hidden ? <EyeOff /> : <Eye />}
                  </IconButton>
                  <IconButton label={t`从图上拿掉 ${layerTitle(layer)}`} onClick={() => drop(layer.id)}>
                    <X />
                  </IconButton>
                </li>
              ))}
            </ul>
          ) : shelf === 'presets' && !searching ? (
            <IndicatorPresets
              market={searchMarket(ctx.instance.symbol, ctx.market)}
              have={have}
              onAddPreset={addPreset}
              onConnect={() => {
                onClose()
                ctx.openDialog({ type: 'connections', page: 'connections', add: { market: true } })
              }}
            />
          ) : managing ? (
            <MyScripts
              scripts={prefs.scripts}
              active={at}
              onChart={(saved) =>
                rowLayers({ key: saved.id, kind: 'script', name: '', note: '', saved }, layers).length
              }
              onActive={setActive}
              onAdd={addScript}
              onRename={async (saved, name) => {
                const result = await host.scriptLibraryAction({ type: 'rename', id: saved.id, name })
                return result.ok ? null : result.message
              }}
              onEdit={(saved) => openEditor(saved.id)}
              onCopy={files.copy}
              onRemove={files.remove}
            />
          ) : (
            groups.map((group) => (
              <div key={group.id} role="listbox" aria-label={groupName(group.id) ?? t`指标`}>
                {groups.length > 1 && <h3>{groupName(group.id)}</h3>}
                {group.rows.map((row) => {
                  const own = rows.indexOf(row)
                  return (
                    <Row
                      key={row.key}
                      row={row}
                      active={own === at}
                      layers={rowLayers(row, layers).map((layer) => layer.id)}
                      starred={row.kind === 'indicator' && prefs.indicatorFavorites.includes(row.item.ref)}
                      lack={row.kind === 'indicator' ? lackOf(row, have) : null}
                      onActive={() => setActive(own)}
                      onAdd={() => add(row)}
                      onDrop={drop}
                      onStar={host.toggleIndicatorFavorite}
                    />
                  )
                })}
              </div>
            ))
          )}
          {empty && count === 0 && (searching || shelf !== 'chart' || onChart.length === 0) && <p>{empty}</p>}
        </section>
        {(message || files.deleted) && (
          <footer role="status" data-bad={message?.bad || undefined}>
            {message?.text ?? t`已删除 ${files.deleted?.saved.name ?? ''}`}
            {!message && <Button size="sm" onClick={files.undo}>{t`撤销`}</Button>}
          </footer>
        )}
      </DialogContent>
    </Dialog>
  )
}

const lackOf = (row: ShelfRow & { kind: 'indicator' }, have: Parameters<typeof missingNeeds>[1]) => {
  const need = needOf(row.item)
  return need && missingNeeds([need], have).length > 0 ? needName(need) : null
}

function Row({
  row,
  active,
  layers,
  starred,
  lack,
  onActive,
  onAdd,
  onDrop,
  onStar,
}: {
  row: ShelfRow
  active: boolean
  /** 这一行在图上的那几层。 */
  layers: readonly string[]
  starred: boolean
  /** 当前数据源给不了的数据。 */
  lack: string | null
  onActive: () => void
  onAdd: () => void
  onDrop: (id: string) => void
  onStar: (ref: string) => void
}) {
  const { t } = useLingui()
  return (
    <div
      role="option"
      aria-selected={active}
      aria-label={row.name}
      className="kc-lib-row"
      data-on={layers.length > 0 || undefined}
      {...pointerPick(onActive)}
      onClick={(event) => {
        if (!(event.target as Element).closest('button')) onAdd()
      }}
    >
      {row.kind === 'indicator' ? (
        <IconButton
          label={starred ? t`取消收藏：${row.name}` : t`收藏：${row.name}`}
          className="kc-lib-star"
          aria-pressed={starred}
          onClick={() => onStar(row.item.ref)}
        >
          <Star />
        </IconButton>
      ) : (
        <i aria-hidden>{row.kind === 'script' ? <FileCode /> : <ChartSpline />}</i>
      )}
      <b>
        {row.name}
        {row.kind === 'indicator' && row.alias && <small>{row.alias}</small>}
      </b>
      <span>{lack ? t`当前行情没有${lack}` : row.note}</span>
      {layers.length > 0 && (
        <em>
          {layers.length}
          <IconButton label={t`从图上拿掉 ${row.name}`} onClick={() => onDrop(layers.at(-1)!)}>
            <Minus />
          </IconButton>
        </em>
      )}
    </div>
  )
}
