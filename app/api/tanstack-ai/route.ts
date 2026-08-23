import { EventType, toServerSentEventsResponse, type StreamChunk } from '@tanstack/ai'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

interface CompatibilityRequest {
  messages?: unknown[]
}
function isProtocolMessage(value: unknown): boolean {
  if (!value || typeof value !== 'object' || !('role' in value)) return false

  return typeof value.role === 'string'
    && (
      ('content' in value && typeof value.content === 'string')
      || ('parts' in value && Array.isArray(value.parts))
    )
}

function compatibilityStream(threadId: string, runId: string, messageId: string): AsyncIterable<StreamChunk> {
  return (async function* () {
    yield { type: EventType.RUN_STARTED, threadId, runId }
    yield { type: EventType.TEXT_MESSAGE_START, messageId, role: 'assistant' }
    yield {
      type: EventType.TEXT_MESSAGE_CONTENT,
      messageId,
      delta: 'Compatibility transport 已通过 React client → Next.js server → AG-UI/SSE 边界。',
    }
    yield {
      type: EventType.TEXT_MESSAGE_CONTENT,
      messageId,
      delta: ' 此确定性响应不调用 provider，也不是模型推理。',
    }
    yield { type: EventType.TEXT_MESSAGE_END, messageId }
    yield {
      type: EventType.RUN_FINISHED,
      threadId,
      runId,
      result: { mode: 'protocol-only', inference: false },
    }
  })()
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: '请求体必须是 JSON' }, { status: 400 })
  }

  if (!body || typeof body !== 'object' || !('messages' in body)) {
    return Response.json({ error: '请求体无效' }, { status: 400 })
  }

  const messages = body.messages
  if (!Array.isArray(messages) || messages.length === 0) {
    return Response.json({ error: '至少需要一条协议消息' }, { status: 400 })
  }
  if (!messages.every(isProtocolMessage)) {
    return Response.json({ error: '协议消息无效' }, { status: 400 })
  }

  const threadId = crypto.randomUUID()
  const runId = crypto.randomUUID()
  const messageId = crypto.randomUUID()

  return toServerSentEventsResponse(
    compatibilityStream(threadId, runId, messageId),
    {
      headers: {
        'Cache-Control': 'no-store',
        'X-Katana-AI-Mode': 'protocol-only',
      },
    },
  )
}
