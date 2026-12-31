// SPDX-License-Identifier: AGPL-3.0-only
import { A2uiSurface, type ReactCatalogComponent } from '@a2ui/react/v0_9'
import { MessageProcessor } from '@a2ui/web_core/processing'
import type { A2uiErrorPayload, SurfaceModel } from '@a2ui/web_core/v0_9'
import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { createLinkHub, LinkGroupProvider } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import '@katana-ui/react/a2ui.css'
import '../styles/analysis.css'
import { AnalysisSelection, wireQueryLinks } from './row-link'
import { wireCites } from './cite-wiring'
import { bindKitData } from './kit-data'
import { checkDefinition, type AnalysisDefinition } from './definition'
import { createFetchRegistry, type FetchRegistry, type FetchSummary } from './fetching'
import type { AnalysisEnv } from './functions'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
import { RawDataView } from './RawDataView'
import { createRawLog, type RawLog } from './raw-log'
import { renderProblem } from '../i18n/problem'
import { scrollFocus } from '../ui/scroll-focus'

// 把一份分析组件定义画出来（决策记录 0011 的「接入」）：一个组件一个 A2UI surface，用 katana 目录。
// - 消息用协议 1.0，一条一条交给处理器、各自接住：校验不过时它直接抛错，一批里后面的也不处理。
// - 换定义、换宿主（连接变了）就删掉旧的 surface 重建：删的时候平台函数全部中止、退订。
// - 输入控件的值在数据模型的 /params 下（决策记录 0039）：建 surface 时用存下的值盖在定义的默认值上（只认定义里有的名字、类型一致的），
//   之后用户改了就交给 onParams，面板把它存进设置；宿主不会再往 /params 写，所以改输入不会重建 surface。
// - 宿主给的数据（联动组的品种、自选列表、周期与根数，见 tools.ts）盖在定义的 dataModel 上；之后哪一项变了只改那一项，
//   绑在别的路径上的函数不重跑。
// - 来源角标（cite: true）由 wireCites 接到值里的 field 调用上：来源跟值同一次算出，写在数据模型的 /cite 下，组件按路径读。
// 定义先在这里过 checkDefinition：目录外的组件、不存在的子组件、网址都挡在渲染之前，整份不画、列出原因。
// 「视图 / 原数」（决策记录 0037，#660；切换钮在面板工具条上，mode 由面板传进来）：每个 surface 一份原数记录（raw-log.ts），取数的平台函数往里记上游原样给的值；
// 切到原数时视图留着不卸（只藏起来），切回来画面不变、函数也不重跑。

let nextSurface = 0

type Surface = SurfaceModel<ReactCatalogComponent>

const CODE_LABELS: Record<string, MessageDescriptor> = {
  EXPRESSION_ERROR: msg`平台函数出错`,
  VALIDATION_ERROR: msg`定义不合规`,
  UNKNOWN_COMPONENT_TYPE: msg`组件不在目录里`,
  UNRESOLVED_CHILD_REFERENCE: msg`找不到子组件`,
}
const FALLBACK_LABEL = msg`组件出错`

/** 处理器报的错（存的是原文，显示时才按当前语言写标签：切语言跟着变）。 */
type ErrorReport = Pick<A2uiErrorPayload, 'code' | 'message'>

/** 处理器的报错常带整段校验细节（JSON），只留开头一段，够看出是哪里错。 */
const MAX_ERROR = 160
const describeError = (error: ErrorReport, i18n: I18n) => ({
  label: i18n._(CODE_LABELS[error.code] ?? FALLBACK_LABEL),
  message: error.message.length > MAX_ERROR ? `${error.message.slice(0, MAX_ERROR)}…` : error.message,
})

/** 宿主写进数据模型的数据：顶层的键，值要能转成 JSON。 */
export type HostData = Readonly<Record<string, unknown>>

/** 存下的参数盖在定义的默认值上：定义里没有的名字、类型不同的都丢掉（定义换了版本，旧值不该进来）。 */
export function mergeParams(
  defaults: Readonly<Record<string, unknown>> | undefined,
  saved: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...defaults }
  for (const [name, value] of Object.entries(saved))
    if (name in out && typeof value === typeof out[name]) out[name] = value
  return out
}

const noSubscribe = () => () => {}

export function AnalysisSurface({
  definition,
  env,
  data,
  params = {},
  onParams,
  mode = 'view',
  onFetch,
}: {
  definition: AnalysisDefinition
  env: AnalysisEnv
  data: HostData
  /** 存下的输入控件的值（建 surface 时读一次）。 */
  params?: Readonly<Record<string, unknown>>
  /** 用户改了输入控件：整份 /params 的新值，面板存起来。 */
  onParams?: (params: Record<string, unknown>) => void
  /** 看算好的视图，还是看取到的原数（决策记录 0037，#660）。切换在面板工具条上（#782：不占正文的一行）。 */
  mode?: 'view' | 'raw'
  /**
   * 这张 surface 的取数状况（fetching.ts 的 summary）变了就报一声；卸载时报 null。
   * 看板的格子用它分「在取 / 超时 / 返回为空 / 报错」，整格没数时换成一块铭牌（#1801）。
   */
  onFetch?: (summary: FetchSummary | null) => void
}) {
  const check = useMemo(() => checkDefinition(definition), [definition])
  /** 建好的 surface（建不出来时 surface 是 null，报错照样记在这个 id 上）。 */
  const [live, setLive] = useState<{
    id: string
    processor: MessageProcessor<ReactCatalogComponent>
    surface: Surface | null
    links: { hub: ReturnType<typeof createLinkHub>; dataLink: string }
    log: RawLog
    fetching: FetchRegistry
  } | null>(null)
  const { t, i18n } = useLingui()
  /** 处理器报的错，记在是哪个 surface 的：换了 surface，旧的错不再显示。 */
  const [reported, setReported] = useState<{ id: string; errors: readonly ErrorReport[] } | null>(null)
  /** 数据模型里宿主那几项现在的值（按 JSON 比）：一样的就不再写，免得函数白重跑一次。 */
  const written = useRef(new Map<string, string>())
  // 建 surface 时读一次宿主数据；之后变了由下面的 effect 写进数据模型，不重建 surface。
  const hostData = useEffectEvent(() => data)
  const { symbol, sector, tradeDate } = data
  const selected = useMemo(() => ({ symbol, sector, tradeDate }), [symbol, sector, tradeDate])
  const savedParams = useEffectEvent(() => params)
  const changed = useEffectEvent((next: Record<string, unknown>) => onParams?.(next))

  useEffect(() => {
    if (!check.ok) return
    const log = createRawLog()
    // 「在取什么」的登记表一个 surface 一张（#1234）：query 登记、表格的加载态读，surface 重建时跟着丢。
    const fetching = createFetchRegistry()
    const processor = new MessageProcessor<ReactCatalogComponent>(
      [createKatanaCatalog({ ...env, record: log.record, fetching })],
      undefined,
      {
        version: '1.0',
      },
    )
    const id = `analysis-${++nextSurface}`
    const found: ErrorReport[] = []
    const report = (error: ErrorReport) => {
      if (!found.some((item) => item.code === error.code && item.message === error.message)) {
        found.push(error)
        setReported({ id, errors: [...found] })
      }
    }
    const initial = hostData()
    const defaults = definition.dataModel?.params
    const startParams = mergeParams(
      typeof defaults === 'object' && defaults !== null ? (defaults as Record<string, unknown>) : undefined,
      savedParams(),
    )
    // 来源角标（cite-wiring.ts）：值里的 field 调用写 /cite/<键>，先在数据模型里占好位置。
    const wired = wireCites(wireQueryLinks(definition.components, env.dataset))
    const kit = bindKitData(wired.components)
    const cite = Object.fromEntries(wired.keys.map((key) => [key, null]))
    written.current = new Map(Object.entries(initial).map(([key, value]) => [key, JSON.stringify(value ?? null)]))
    try {
      processor.processMessages([
        {
          version: '1.0',
          createSurface: {
            surfaceId: id,
            catalogId: CATALOG_ID,
            components: kit.components,
            dataModel: { ...definition.dataModel, params: startParams, cite, ...initial, _kit: kit.slots },
          },
        },
      ])
    } catch (error) {
      report({ code: 'VALIDATION_ERROR', message: error instanceof Error ? error.message : String(error) })
    }
    const surface = (processor.model.surfacesMap.get(id) as Surface | undefined) ?? null
    const subscription = surface?.onError.subscribe((error) => report(error))
    let stopKit: (() => void) | undefined
    try {
      if (surface) stopKit = kit.connect(surface)
    } catch (error) {
      report({ code: 'EXPRESSION_ERROR', message: error instanceof Error ? error.message : String(error) })
    }
    // 用户改输入控件：整份 /params 交给面板存。订阅是外部系统（A2UI 数据模型）的事件，不在渲染里。
    let lastParams = JSON.stringify(startParams)
    const paramsSubscription = surface?.dataModel.subscribe<Record<string, unknown>>('/params', (value) => {
      const json = JSON.stringify(value ?? {})
      if (json === lastParams) return
      lastParams = json
      changed(value ?? {})
    })
    // surface 是处理器（外部系统）建出来的，建的时候平台函数就开始取数、订阅，不能挪到渲染里；建完放进 state 才画得出来。
    // oxlint-disable-next-line react/set-state-in-effect
    setLive({ id, processor, surface, log, fetching, links: { hub: createLinkHub(), dataLink: 'analysis' } })
    return () => {
      subscription?.unsubscribe()
      stopKit?.()
      paramsSubscription?.unsubscribe()
      if (surface) processor.processMessages([{ version: '1.0', deleteSurface: { surfaceId: id } }])
    }
  }, [check, definition, env])

  useEffect(() => {
    const surface = live?.surface
    if (!live || !surface) return
    for (const [key, value] of Object.entries(data)) {
      const json = JSON.stringify(value ?? null)
      if (written.current.get(key) === json) continue
      written.current.set(key, json)
      try {
        live.processor.processMessages([
          { version: '1.0', updateDataModel: { surfaceId: surface.id, path: `/${key}`, value: value ?? null } },
        ])
      } catch {
        /* 写宿主数据不会不合规；万一出错，下次变了再写 */
      }
    }
  }, [live, data])

  // 定义没过检查：不画，列出原因（旧的 surface 已在 effect 的清理里删掉）。
  const current = check.ok ? live : null
  const registry = current?.fetching
  const summary = useSyncExternalStore(registry ? registry.subscribe : noSubscribe, () =>
    registry ? registry.summary() : null,
  )
  const reportFetch = useEffectEvent((next: FetchSummary | null) => onFetch?.(next))
  useEffect(() => reportFetch(summary), [summary])
  useEffect(() => () => reportFetch(null), [])
  const errors: readonly (string | ErrorReport)[] = !check.ok
    ? check.problems.map((problem) => renderProblem(problem, i18n))
    : reported && reported.id === current?.id
      ? reported.errors
      : []

  return (
    <div className="kc-an" ref={scrollFocus}>
      {current?.surface && (
        <div className="kc-an-view" hidden={mode === 'raw'}>
          <AnalysisSelection value={selected}>
            <LinkGroupProvider {...current.links}>
              <A2uiSurface surface={current.surface} />
            </LinkGroupProvider>
          </AnalysisSelection>
        </div>
      )}
      {current?.surface && mode === 'raw' && (
        <RawDataView log={current.log} definition={definition} queries={summary?.queries} />
      )}
      {errors.length > 0 && (
        <ul className="kc-an-errors" role="status">
          {errors.map((error) => {
            if (typeof error === 'string') return <li key={error}>{error}</li>
            const { label, message } = describeError(error, i18n)
            const text = t`${label}：${message}`
            return <li key={text}>{text}</li>
          })}
        </ul>
      )}
    </div>
  )
}
