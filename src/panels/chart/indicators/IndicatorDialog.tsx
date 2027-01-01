// SPDX-License-Identifier: AGPL-3.0-only
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@katana-ui/react'
import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { ChevronRight, Plus, Search, Star, X, Zap } from 'lucide-react'
import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { openSourceIds } from '../../../connections/connect/connection'
import { datasetProvider } from '../../../connections/sources/sources'
import { CRYPTO_OPEN_INTEREST } from '@katanaview/market/wire/crypto'
import { usePanelHost } from '../../kit/host'
import { usePanelSource } from '../../kit/symbol/resolve-symbol'
import type { PanelDialogProps } from '../../kit/types'
import { searchMarket, type SearchMarket } from '../../kit/symbol/search-market'
import { ScriptImports, useFileActions } from '../../kit/ScriptImports'
import { applyFile, checkPine } from '../../kit/run-script'
import { useLocaleLoaded } from '../../../i18n/use-locale-loaded'
import { SCRIPT_REF } from '../../../analysis/script/definition'
import { searchSavedScripts, type SavedScript } from '../../../analysis/script/library'
import { MyScripts } from './MyScripts'
import { EXAMPLE_SCRIPTS, PINE_STRATEGY_EXAMPLES, type ExampleScript } from '../../../analysis/script/examples'
import { ExampleScripts } from './ExampleScripts'
import {
  exampleName,
  exampleReportName,
  STRATEGY_GROUP_NAMES,
  STRATEGY_GROUP_OF,
} from '../../../analysis/script/strategy-labels'
import { STRATEGY_GROUPS, type StrategyGroup } from '../../../analysis/pine/tv-strategies'
import { Button } from '../../../ui/Button'
import { IconButton } from '../../../ui/IconButton'
import { TextInput } from '../../../ui/TextInput'
import { Segmented } from '../../../ui/Segmented'
import { closeAutoFocus, useFinalFocus } from '../../../ui/focus-return'
import { Led } from '../../../ui/Led'
import { dataHave, missingNeeds, type DataHave } from '../data-needs'
import {
  INDICATOR_CATEGORIES,
  INDICATORS,
  categoryName,
  placementName,
  indicatorDef,
  needName,
  presetsFor,
  searchIndicators,
  type IndicatorCategory,
  type IndicatorDef,
  type IndicatorPreset,
} from './indicators'
import { needOf, requirementOf } from './indicator-needs'
import { pointerPick } from '../../../ui/hover-props'

// 指标库照 OpenMarket 的浮层搜索：顶部收藏 / 构建、大搜索框、来源（内置 / 我的脚本）、分类小标签、发现 / 全部。
// 一点就加，窗口不关；悬停行出现「+ 添加」，↑↓ + 回车也能加。没有槽位限制，所以不显示计数。
// 「我的脚本」列存下来的指标脚本（#182），加的是脚本图层。
// 「发现」页是 KATANA 自己的：常用组合（内置指标成套添加）、最近使用、收藏。只有目录，不带数据。

type Source = 'builtin' | 'scripts' | 'examples' | 'strategies'
type Tab = 'discover' | 'all'

export function IndicatorDialog({ ctx, open, onClose, params }: PanelDialogProps) {
  const host = usePanelHost()
  const returnFocus = useFinalFocus()
  const prefs = useSelector(host.store, (state) => state.prefs)
  const [source, setSource] = useState<Source>(params === 'strategies' ? 'strategies' : 'builtin')
  const strategies = source === 'strategies'
  const [category, setCategory] = useState<'all' | IndicatorCategory>('all')
  const [group, setGroup] = useState<'all' | StrategyGroup>('all')
  const [tab, setTab] = useState<Tab>('discover')
  const [query, setQuery] = useState('')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [active, setActive] = useState(0)
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const showError = (text: string) => setMessage({ text, bad: true })
  const files = useFileActions(showError)

  // 当前图的品种由哪个数据源供数：常用组合据此判断要的逐笔有没有（#1653）；没选品种或没连上是 null。
  const dataSource = usePanelSource(ctx.instance.symbol, ctx.instance.id)
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const have = dataSource
    ? dataHave(dataSource.feed(), datasetProvider(CRYPTO_OPEN_INTEREST.id, connections) !== null)
    : null
  const connect = () => {
    onClose()
    ctx.openDialog({ type: 'connections', page: 'connections', add: { market: true } })
  }
  const onChart = useMemo(() => {
    const counts = new Map<string, number>()
    for (const layer of ctx.instance.config.layers) counts.set(layer.ref, (counts.get(layer.ref) ?? 0) + 1)
    return counts
  }, [ctx.instance.config.layers])
  const searching = query.trim() !== ''
  // 社区指标很多：「全部」里不列，搜索、收藏和「社区」分类里才出。
  const pool = useMemo(
    () =>
      INDICATORS.filter(
        (item) =>
          (category === 'all'
            ? item.category !== 'community' || searching || favoritesOnly
            : item.category === category) &&
          (!favoritesOnly || prefs.indicatorFavorites.includes(item.ref)),
      ),
    [category, favoritesOnly, searching, prefs.indicatorFavorites],
  )
  const listing = searching || tab === 'all' || favoritesOnly
  // 搜索别名要读英文原名：英文目录加载好以后重搜；名字随界面语言，换语言也要重搜。
  const enReady = useLocaleLoaded('en')
  const { i18n, t } = useLingui()
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- enReady、i18n.locale 不在函数体里读，但名字随它们变
  const hits = useMemo(() => searchIndicators(query, pool), [query, pool, enReady, i18n.locale])
  const scripts = useMemo(() => searchSavedScripts(prefs.scripts, query), [prefs.scripts, query])
  const examples = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const items = strategies
      ? [...EXAMPLE_SCRIPTS, ...PINE_STRATEGY_EXAMPLES].filter(
          (item) => exampleReportName(item.id) && (group === 'all' || STRATEGY_GROUP_OF[item.id] === group),
        )
      : EXAMPLE_SCRIPTS
    return needle
      ? items.filter((item) =>
          [item.id, i18n._(exampleName(item.id))].some((text) => text.toLowerCase().includes(needle)),
        )
      : [...items]
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 名字随界面语言，换语言要重搜
  }, [query, i18n.locale, strategies, group])
  const examplesOnChart = (example: ExampleScript) =>
    ctx.instance.config.layers.filter(
      (layer) => layer.ref === (example.ref ?? SCRIPT_REF) && layer.script === example.script,
    ).length
  const addExample = (example: ExampleScript) => {
    const result = ctx.dispatch({ type: 'addLayer', ref: example.ref ?? SCRIPT_REF, script: example.script })
    if (strategies && result.ok) return onClose()
    setMessage(
      result.ok
        ? { text: t`已添加 ${i18n._(exampleName(example.id))}`, bad: false }
        : { text: result.message, bad: true },
    )
  }
  const scriptsOnChart = (saved: SavedScript) =>
    ctx.instance.config.layers.filter(
      (layer) =>
        layer.scriptId === saved.id ||
        (!layer.scriptId && !saved.language && layer.ref === SCRIPT_REF && layer.script === saved.script),
    ).length
  const addScript = async (saved: SavedScript) => {
    if (saved.language) {
      const check = await checkPine(saved.script)
      if (!check.ok) return openBuilder(saved.id)
    }
    const result = applyFile(host, ctx.workspaceId, ctx.instance.id, saved)
    if (result.ok) onClose()
    else showError(result.message)
  }

  const add = (ref: string) => {
    const result = ctx.dispatch({ type: 'addLayer', ref })
    setMessage(
      result.ok
        ? { text: t`已添加 ${indicatorDef(ref)?.name ?? ref}`, bad: false }
        : { text: result.message, bad: true },
    )
  }
  const addPreset = (preset: IndicatorPreset) => {
    for (const ref of preset.refs) {
      const result = ctx.dispatch({ type: 'addLayer', ref })
      if (!result.ok) {
        setMessage({ text: result.message, bad: true })
        return
      }
    }
    setMessage({ text: t`${plural(preset.refs.length, { other: `已添加「${preset.title}」# 个指标` })}`, bad: false })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (source === 'examples' || strategies) {
      if (examples.length === 0) return
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setActive((index) => Math.min(examples.length - 1, index + 1))
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setActive((index) => Math.max(0, index - 1))
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        addExample(examples[Math.min(active, examples.length - 1)])
      }
      return
    }
    if (source === 'scripts') {
      if (scripts.length === 0) return
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setActive((index) => Math.min(scripts.length - 1, index + 1))
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setActive((index) => Math.max(0, index - 1))
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        void addScript(scripts[Math.min(active, scripts.length - 1)])
      }
      return
    }
    if (!listing || hits.length === 0) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => Math.min(hits.length - 1, index + 1))
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => Math.max(0, index - 1))
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      add(hits[Math.min(active, hits.length - 1)].item.ref)
    }
  }
  const searchInput = useRef<HTMLInputElement>(null)
  const resetActive = () => setActive(0)
  const openBuilder = (fileId?: string) => {
    const result = host.showScriptPanel(ctx.instance.id, 'editor', fileId)
    if (result.ok) onClose()
    else showError(result.message)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent
        bare
        overlayClassName="kc-ib-backdrop"
        className="kc-ib"
        onOpenAutoFocus={(event) => {
          // 收藏、构建两个按钮排在搜索框前面，弹窗默认把焦点给它们，打开后直接敲的字会丢。
          if (!searchInput.current) return
          event.preventDefault()
          searchInput.current.focus()
        }}
        onCloseAutoFocus={closeAutoFocus(returnFocus)}
      >
        <DialogTitle bare className="kc-visually-hidden">
          {strategies ? t`图表脚本回测` : t`指标`}
        </DialogTitle>
        <DialogDescription bare className="kc-visually-hidden">
          <Trans>搜索内置指标或脚本，一点就添加到当前图表。</Trans>
        </DialogDescription>
        <div className="kc-ib-tools">
          <IconButton
            label={t`只看收藏`}
            title={t({ message: '收藏', context: 'tooltip' })}
            className="kc-ib-tool"
            aria-pressed={favoritesOnly}
            onClick={() => {
              setFavoritesOnly((value) => !value)
              resetActive()
            }}
          >
            <Star />
          </IconButton>
          <IconButton
            label={t`构建脚本`}
            title={t({ message: '构建', context: 'tooltip' })}
            className="kc-ib-tool"
            onClick={() => openBuilder()}
          >
            <Zap />
          </IconButton>
        </div>
        <label className="kc-ib-search">
          <Search />
          <TextInput
            ref={searchInput}
            aria-label={strategies ? t`搜索回测策略` : t`搜索指标`}
            placeholder={
              strategies
                ? t`搜索回测策略`
                : source === 'builtin'
                  ? t`搜索内置指标（中文名或英文原名）`
                  : source === 'examples'
                    ? t`搜索示例`
                    : t`搜索我的脚本`
            }
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              resetActive()
            }}
            onKeyDown={onKeyDown}
          />
          {query && (
            <IconButton
              label={t`清空搜索`}
              className="kc-ib-clear"
              onClick={() => {
                setQuery('')
                resetActive()
              }}
            >
              <X />
            </IconButton>
          )}
        </label>
        <Segmented
          label={t`来源`}
          value={source}
          options={[
            ['builtin', t`内置`],
            ['examples', t`示例`],
            ['strategies', t`图表脚本回测`],
            ['scripts', t`我的脚本`],
          ]}
          onValue={(value) => {
            setSource(value as Source)
            resetActive()
          }}
        />
        {source === 'builtin' && (
          <div className="kc-ib-chips" role="group" aria-label={t`分类`}>
            {(['all', ...INDICATOR_CATEGORIES] as const).map((id) => (
              <Button
                variant="ghost"
                size="sm"
                key={id}
                aria-pressed={category === id}
                onClick={() => {
                  setCategory(id)
                  resetActive()
                }}
              >
                {id === 'all' ? t`全部` : categoryName(id)}
              </Button>
            ))}
          </div>
        )}
        {strategies && (
          <div className="kc-ib-chips" role="group" aria-label={t`分类`}>
            {(['all', ...STRATEGY_GROUPS] as const).map((id) => (
              <Button
                variant="ghost"
                size="sm"
                key={id}
                aria-pressed={group === id}
                onClick={() => {
                  setGroup(id)
                  resetActive()
                }}
              >
                {id === 'all' ? t`全部` : i18n._(STRATEGY_GROUP_NAMES[id])}
              </Button>
            ))}
          </div>
        )}
        {(strategies || source === 'scripts') && (
          <ScriptImports open={openBuilder} onError={showError} template={strategies ? 'strategy' : 'indicator'} />
        )}
        {files.deleted && (
          <div role="status" className="kc-ib-status">
            {t`已删除 ${files.deleted.saved.name}`} <Button size="sm" onClick={files.undo}>{t`撤销`}</Button>
          </div>
        )}
        <section className="kc-ib-card" aria-label={t`指标`}>
          {source === 'examples' || strategies ? (
            <div className="kc-ib-scroll">
              <ExampleScripts
                title={strategies ? t`添加到图表回测，不会下单` : undefined}
                examples={examples}
                active={Math.min(active, examples.length - 1)}
                onChart={examplesOnChart}
                onActive={setActive}
                onAdd={addExample}
              />
              {examples.length === 0 && (
                <p className="kc-ib-empty">
                  <Trans>没有匹配的示例</Trans>
                </p>
              )}
            </div>
          ) : source === 'scripts' ? (
            <div className="kc-ib-scroll">
              {prefs.scripts.length === 0 ? (
                <p className="kc-ib-empty">{t`还没有脚本，拖入 .pine 文件或粘贴代码`}</p>
              ) : (
                <>
                  <MyScripts
                    scripts={scripts}
                    active={Math.min(active, scripts.length - 1)}
                    onChart={scriptsOnChart}
                    onActive={setActive}
                    onAdd={addScript}
                    onRename={async (saved, name) => {
                      const result = await host.scriptLibraryAction({ type: 'rename', id: saved.id, name })
                      return result.ok ? null : result.message
                    }}
                    onEdit={(saved) => openBuilder(saved.id)}
                    onCopy={async (saved) => {
                      const id = await files.copy(saved)
                      if (id) setQuery('')
                    }}
                    onRemove={files.remove}
                  />
                  {scripts.length === 0 && (
                    <p className="kc-ib-empty">
                      <Trans>没有匹配的脚本</Trans>
                    </p>
                  )}
                </>
              )}
            </div>
          ) : (
            <>
              {!searching && !favoritesOnly && (
                <nav className="kc-ib-tabs" aria-label={t`视图`}>
                  <Button
                    variant="ghost"
                    className="h-auto"
                    aria-pressed={tab === 'discover'}
                    onClick={() => setTab('discover')}
                  >
                    <Trans>发现</Trans>
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-auto"
                    aria-pressed={tab === 'all'}
                    onClick={() => {
                      setTab('all')
                      resetActive()
                    }}
                  >
                    <Trans>全部</Trans>
                  </Button>
                </nav>
              )}
              <div className="kc-ib-scroll">
                {listing ? (
                  <IndicatorList
                    title={
                      searching
                        ? t`结果`
                        : favoritesOnly
                          ? t`收藏`
                          : t`内置指标 · ${category === 'all' ? t`全部` : categoryName(category)}`
                    }
                    hits={hits}
                    active={Math.min(active, hits.length - 1)}
                    onChart={onChart}
                    favorites={prefs.indicatorFavorites}
                    onActive={setActive}
                    onAdd={add}
                    onStar={(ref) => host.toggleIndicatorFavorite(ref)}
                    empty={favoritesOnly ? t`还没有收藏，点指标左边的星加入。` : t`没有匹配的指标`}
                  />
                ) : (
                  <Discover
                    market={searchMarket(ctx.instance.symbol, ctx.market)}
                    category={category}
                    recents={prefs.indicatorRecents}
                    favorites={prefs.indicatorFavorites}
                    onAdd={add}
                    onAddPreset={addPreset}
                    onChart={onChart}
                    have={have}
                    onConnect={connect}
                  />
                )}
              </div>
            </>
          )}
        </section>
        {message && (
          <p role="status" className={`kc-ib-status${message.bad ? ' is-bad' : ''}`}>
            {message.text}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}

function IndicatorList({
  title,
  hits,
  active,
  onChart,
  favorites,
  onActive,
  onAdd,
  onStar,
  empty,
}: {
  title: string
  hits: { item: IndicatorDef; alias: string | null }[]
  active: number
  onChart: Map<string, number>
  favorites: string[]
  onActive: (index: number) => void
  onAdd: (ref: string) => void
  onStar: (ref: string) => void
  empty: string
}) {
  const { t } = useLingui()
  return (
    <>
      <div className="k-label kc-ib-head">
        {title}
        <span>{hits.length}</span>
      </div>
      {hits.length === 0 && <p className="kc-ib-empty">{empty}</p>}
      <div role="listbox" aria-label={title}>
        {hits.map(({ item, alias }, index) => {
          const starred = favorites.includes(item.ref)
          const count = onChart.get(item.ref) ?? 0
          const need = requirementOf(item)
          return (
            <div
              key={item.ref}
              role="option"
              aria-selected={index === active}
              className="kc-ib-row"
              title={item.description}
              {...pointerPick(() => onActive(index))}
              onClick={() => onAdd(item.ref)}
            >
              <IconButton
                label={starred ? t`取消收藏：${item.name}` : t`收藏：${item.name}`}
                className={`kc-ib-star${starred ? ' is-on' : ''}`}
                aria-pressed={starred}
                onClick={(event) => {
                  event.stopPropagation()
                  onStar(item.ref)
                }}
              >
                <Star />
              </IconButton>
              <span className="kc-ib-main">
                <b>
                  {item.name}
                  {alias && <small>{t`匹配 ${alias}`}</small>}
                  {count > 0 && (
                    <span className="kc-ib-on">
                      <Led state="on" label={t`已在图上`} />
                      {t`图上 ${count}`}
                    </span>
                  )}
                </b>
                <span className="kc-ib-meta">
                  {item.source} · {categoryName(item.category)} · {placementName(item.placement)}
                  {item.summary && ` · ${item.summary}`}
                </span>
              </span>
              <span className="kc-ib-side">
                {index === active ? (
                  <span className="kc-ib-add">
                    <Plus />
                    <Trans>添加</Trans>
                  </span>
                ) : (
                  need && <span className="kc-ib-need">{t`需${need}`}</span>
                )}
              </span>
            </div>
          )
        })}
      </div>
    </>
  )
}

export function Discover({
  market,
  category,
  recents,
  favorites,
  onAdd,
  onAddPreset,
  onChart,
  have,
  onConnect,
}: {
  market: SearchMarket
  category: 'all' | IndicatorCategory
  recents: string[]
  favorites: string[]
  onAdd: (ref: string) => void
  onAddPreset: (preset: IndicatorPreset) => void
  onChart: Map<string, number>
  /** 当前品种的数据源能给什么数据；没有数据源（没选品种、没连上）是 null。 */
  have: DataHave | null
  onConnect: () => void
}) {
  const { t, i18n } = useLingui()
  const [flowOpen, setFlowOpen] = useState(false)
  const inCategory = (preset: IndicatorPreset) =>
    category === 'all' || preset.refs.some((ref) => indicatorDef(ref)?.category === category)
  const { shown: ordered, folded: orderFlow } = presetsFor(market)
  const presets = ordered.filter(inCategory)
  const folded = orderFlow.filter(inCategory)
  const chips = (refs: string[], empty: string) =>
    refs.length === 0 ? (
      <p className="kc-ib-empty">{empty}</p>
    ) : (
      <div className="kc-ib-quick">
        {refs.flatMap((ref) => {
          const item = indicatorDef(ref)
          return item
            ? [
                <Button variant="ghost" size="sm" key={ref} onClick={() => onAdd(ref)}>
                  {(onChart.get(ref) ?? 0) > 0 && <Led state="on" label={t`已在图上`} />}
                  {item.name}
                </Button>,
              ]
            : []
        })}
      </div>
    )
  const card = (preset: IndicatorPreset, index: number) => {
    const items = preset.refs.flatMap((ref) => indicatorDef(ref) ?? [])
    const needs = [...new Set(items.flatMap((item) => needOf(item) ?? []))]
    const missing = missingNeeds(needs, have)
    const list = (parts: readonly string[]) =>
      new Intl.ListFormat(i18n.locale, { style: 'narrow', type: 'conjunction' }).format(parts)
    // 缺的数据写在卡片上：数据源有就写「有」，没有就禁用「全部添加」，指到连接窗；不让人加一套永远空着的指标（#1653）
    const lack = missing.length
      ? have
        ? t`要${list(missing.map(needName))}，当前数据源没有`
        : t`要${list(missing.map(needName))}，还没有连接数据源`
      : null
    return (
      <article className="kc-ib-preset" key={preset.id}>
        <span className="kc-ib-preset-tag">SET {String(index + 1).padStart(2, '0')}</span>
        <h4>{preset.title}</h4>
        <p>{preset.purpose}</p>
        <div className="kc-ib-preset-items">
          {items.map((item) => (
            <span key={item.ref}>{item.name}</span>
          ))}
        </div>
        <footer>
          <span className="kc-ib-preset-need" role={lack ? 'status' : undefined}>
            <Led
              state={needs.length > 0 && !lack ? 'on' : undefined}
              label={lack ?? (needs.length ? t`${list(needs.map(needName))}数据，当前数据源有` : t`只需 K 线`)}
            />
            {lack ?? (needs.length ? t`需${needs.map(needName).join(' · ')} · 当前数据源有` : t`只需 K 线`)}
          </span>
          <span className="kc-ib-preset-acts">
            {lack && (
              <Button size="sm" variant="link" onClick={onConnect}>
                <Trans>去连接</Trans>
              </Button>
            )}
            <Button size="sm" disabled={lack !== null} title={lack ?? undefined} onClick={() => onAddPreset(preset)}>
              <Plus />
              <Trans>全部添加</Trans>
            </Button>
          </span>
        </footer>
      </article>
    )
  }
  return (
    <>
      <div className="k-label kc-ib-head">
        <Trans>常用组合</Trans>
        <span>{presets.length}</span>
      </div>
      <div className="kc-ib-presets">{presets.map((preset, index) => card(preset, index))}</div>
      {folded.length > 0 && (
        <>
          <button
            type="button"
            className="kc-ib-fold"
            aria-expanded={flowOpen}
            onClick={() => setFlowOpen((open) => !open)}
          >
            <ChevronRight aria-hidden />
            <Trans>订单流组合（要逐笔）</Trans>
            <span>{folded.length}</span>
          </button>
          {flowOpen && (
            <div className="kc-ib-presets">{folded.map((preset, index) => card(preset, presets.length + index))}</div>
          )}
        </>
      )}
      <div className="k-label kc-ib-head">
        <Trans>最近使用</Trans>
      </div>
      {chips(recents.slice(0, 12), t`还没有用过指标。`)}
      <div className="k-label kc-ib-head">
        <Trans>收藏</Trans>
      </div>
      {chips(favorites, t`点指标左边的星加入收藏。`)}
    </>
  )
}
