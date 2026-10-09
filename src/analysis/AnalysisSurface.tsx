import { A2uiSurface, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import { MessageProcessor } from '@a2ui/web_core/processing'
import type { A2uiErrorPayload, SurfaceModel } from '@a2ui/web_core/v0_9'
import { useEffect, useMemo, useRef, useState } from 'react'
import '../styles/analysis.css'
import { checkDefinition, type AnalysisDefinition } from './definition'
import type { AnalysisEnv } from './functions'
import { CATALOG_ID, COMPONENT_NAMES, createKatanaCatalog } from './katana-catalog'

// 把一份分析组件定义画出来（决策记录 0011 的「接入」）：一个组件一个 A2UI surface，用 katana 目录。
// - 消息用协议 1.0，一条一条交给处理器、各自接住：校验不过时它直接抛错，一批里后面的也不处理。
// - 换定义、换宿主（连接变了）就删掉旧的 surface 重建：删的时候平台函数全部中止、退订。
// - 宿主给的数据（联动组的品种、自选列表、周期与根数，见 tools.ts）盖在定义的 dataModel 上；之后哪一项变了只改那一项，
//   绑在别的路径上的函数不重跑。
// 定义先在这里过 checkDefinition：目录外的组件、不存在的子组件、网址都挡在渲染之前，整份不画、列出原因。

let nextSurface = 0

type Surface = SurfaceModel<ReactComponentImplementation>

const CODE_LABELS: Record<string, string> = {
  EXPRESSION_ERROR: '平台函数出错',
  VALIDATION_ERROR: '定义不合规',
  UNKNOWN_COMPONENT_TYPE: '组件不在目录里',
  UNRESOLVED_CHILD_REFERENCE: '找不到子组件',
}

/** 处理器的报错常带整段校验细节（JSON），只留开头一段，够看出是哪里错。 */
const MAX_ERROR = 160
const describeError = (error: Pick<A2uiErrorPayload, 'code' | 'message'>) => {
  const message = error.message.length > MAX_ERROR ? `${error.message.slice(0, MAX_ERROR)}…` : error.message
  return `${CODE_LABELS[error.code] ?? '组件出错'}：${message}`
}

/** 宿主写进数据模型的数据：顶层的键，值要能转成 JSON。 */
export type HostData = Readonly<Record<string, unknown>>

export function AnalysisSurface({
  definition,
  env,
  data,
}: {
  definition: AnalysisDefinition
  env: AnalysisEnv
  data: HostData
}) {
  const [state, setState] = useState<{
    processor: MessageProcessor<ReactComponentImplementation>
    surface: Surface
  } | null>(null)
  const [errors, setErrors] = useState<readonly string[]>([])
  /** 数据模型里宿主那几项现在的值（按 JSON 比）：一样的就不再写，免得函数白重跑一次。 */
  const written = useRef(new Map<string, string>())
  const latest = useRef(data)
  latest.current = data

  const check = useMemo(() => checkDefinition(definition, COMPONENT_NAMES), [definition])

  useEffect(() => {
    if (!check.ok) {
      setState(null)
      setErrors(check.problems)
      return
    }
    const processor = new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
      version: 'v1.0',
    })
    const surfaceId = `analysis-${++nextSurface}`
    const found: string[] = []
    const report = (text: string) => {
      if (!found.includes(text)) {
        found.push(text)
        setErrors([...found])
      }
    }
    setErrors([])
    written.current = new Map(
      Object.entries(latest.current).map(([key, value]) => [key, JSON.stringify(value ?? null)]),
    )
    try {
      processor.processMessages([
        {
          version: 'v1.0',
          createSurface: {
            surfaceId,
            catalogId: CATALOG_ID,
            components: definition.components,
            dataModel: { ...definition.dataModel, ...latest.current },
          },
        },
      ])
    } catch (error) {
      report(
        describeError({ code: 'VALIDATION_ERROR', message: error instanceof Error ? error.message : String(error) }),
      )
    }
    const surface = processor.model.surfacesMap.get(surfaceId) as Surface | undefined
    const subscription = surface?.onError.subscribe((error) => report(describeError(error)))
    setState(surface ? { processor, surface } : null)
    return () => {
      subscription?.unsubscribe()
      if (surface) processor.processMessages([{ version: 'v1.0', deleteSurface: { surfaceId } }])
    }
    // 宿主数据不在依赖里：变了由下面的 effect 写进数据模型，不重建 surface。
  }, [check, env])

  useEffect(() => {
    if (!state) return
    for (const [key, value] of Object.entries(data)) {
      const json = JSON.stringify(value ?? null)
      if (written.current.get(key) === json) continue
      written.current.set(key, json)
      try {
        state.processor.processMessages([
          { version: 'v1.0', updateDataModel: { surfaceId: state.surface.id, path: `/${key}`, value: value ?? null } },
        ])
      } catch {
        /* 写宿主数据不会不合规；万一出错，下次变了再写 */
      }
    }
  }, [state, data])

  return (
    <div className="kc-an">
      {state && <A2uiSurface surface={state.surface} />}
      {errors.length > 0 && (
        <ul className="kc-an-errors" role="status">
          {errors.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
