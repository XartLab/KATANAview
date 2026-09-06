// 监控告警推送的代理路由：浏览器只订阅这里，绝不直连 TSP 上游。
// 上游 `/api/intraday/stream` 一条 SSE 同时承载行情、五档与复盘事件；本路由只转发告警面板
// 需要的两件事——告警批次（规范化成四态信封）与心跳（把上游注释帧转成显式事件，
// 让「连接还在但已经停更」在面板上可见）。上游异常只回脱敏文案，不带路径、socket 或内部地址。
import { createDataManagementService, DataManagementServiceError } from '@/lib/data-management-service'
import { makeTspErrorResult, makeTspResult } from '@/lib/tsp-envelope'
import {
  decodeSseFrames,
  encodeSseFrame,
  parseTspAlertBatch,
  TSP_ALERT_PROXY_EVENTS,
  TSP_ALERT_RECORD_LABEL,
  TSP_ALERT_SOURCE,
  TSP_ALERT_UPSTREAM_EVENT,
} from '@/lib/tsp-monitor-alerts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** 一个长连接就占住一条上游订阅，个人维护的研究服务不该被标签页无限叠加。 */
const MAX_CONCURRENT_STREAMS = 4
/** 单帧缓冲上限：上游若一直不发帧结束符，不允许把代理内存拖垮。 */
const MAX_PENDING_FRAME_BYTES = 256 * 1024

let activeStreams = 0

function errorEnvelope(message: string, status: number): Response {
  return Response.json(makeTspErrorResult(TSP_ALERT_SOURCE, message), { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function GET(request: Request): Promise<Response> {
  if (activeStreams >= MAX_CONCURRENT_STREAMS) return errorEnvelope('TSP 告警推送连接数已达上限', 503)

  const upstreamAbort = new AbortController()
  let upstream: ReadableStream<Uint8Array>
  try {
    upstream = await createDataManagementService().openAlertStream(upstreamAbort.signal)
  } catch (error) {
    upstreamAbort.abort()
    if (error instanceof DataManagementServiceError && error.code === 'configuration') {
      return errorEnvelope('数据服务配置无效', 503)
    }
    const timedOut = error instanceof DataManagementServiceError && error.reason === 'timeout'
    return errorEnvelope(timedOut ? 'TSP 告警推送连接超时' : 'TSP 告警推送连接失败', 502)
  }

  activeStreams += 1
  const abortUpstream = () => upstreamAbort.abort()
  request.signal.addEventListener('abort', abortUpstream)

  const reader = upstream.getReader()
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  let buffer = ''
  let released = false
  const release = () => {
    if (released) return
    released = true
    activeStreams -= 1
    request.signal.removeEventListener('abort', abortUpstream)
    upstreamAbort.abort()
  }

  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      let emitted = false
      const push = (event: string, payload: unknown) => {
        controller.enqueue(encoder.encode(encodeSseFrame(event, payload)))
        emitted = true
      }
      const fail = (message: string) => {
        push(TSP_ALERT_PROXY_EVENTS.streamError, makeTspErrorResult(TSP_ALERT_SOURCE, message))
        release()
        controller.close()
      }

      // 上游一条 SSE 混着行情、五档与复盘事件，整块可能一条告警都不含；
      // 那不是「没得可发」而是「还没轮到告警」，继续读下一块，直到真发出帧或上游收流。
      while (!emitted) {
        let chunk: ReadableStreamReadResult<Uint8Array>
        try {
          chunk = await reader.read()
        } catch {
          fail('TSP 告警推送已断开')
          return
        }
        // 上游收流即视为推送中断：面板必须看到断开，而不是安静地停在最后一条告警上。
        if (chunk.done) {
          fail('TSP 告警推送已断开')
          return
        }

        buffer += decoder.decode(chunk.value, { stream: true })
        if (buffer.length > MAX_PENDING_FRAME_BYTES) {
          fail('TSP 告警推送帧超出上限')
          return
        }
        const { frames, rest } = decodeSseFrames(buffer)
        buffer = rest

        for (const frame of frames) {
          if (frame.event === null) {
            // 上游心跳是 SSE 注释帧，浏览器的 EventSource 看不见；转成显式事件才能判定停更。
            if (frame.comment !== null) push(TSP_ALERT_PROXY_EVENTS.heartbeat, { at: Date.now() })
            continue
          }
          if (frame.event !== TSP_ALERT_UPSTREAM_EVENT) continue

          let payload: unknown
          try {
            payload = JSON.parse(frame.data)
          } catch {
            payload = null
          }
          const parsed = payload === null ? null : parseTspAlertBatch(payload)
          push(
            TSP_ALERT_PROXY_EVENTS.alerts,
            parsed === null
              ? makeTspErrorResult(TSP_ALERT_SOURCE, 'TSP 告警推送返回格式无效')
              : makeTspResult(parsed, TSP_ALERT_SOURCE, TSP_ALERT_RECORD_LABEL, Date.now()),
          )
        }
      }
    },
    cancel() {
      release()
      return reader.cancel().catch(() => undefined)
    },
  })

  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      // 反向代理若缓冲 SSE，推送就退化成批量投递，心跳也失去意义。
      'X-Accel-Buffering': 'no',
    },
  })
}
