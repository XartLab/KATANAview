/**
 * MCP Export — shared bridge from Vercel AI SDK tools to MCP format.
 *
 * Used by `src/server/mcp.ts` (the external MCP server workspaces connect to).
 *
 * Handles:
 * - Zod shape extraction with number coercion (MCP clients may send "80" instead of 80)
 * - Tool result → MCP content block conversion
 * - Execute wrapper (try/catch + toolCallId generation)
 */
// Vendored from OpenAlice src/core/mcp-export.ts @ b7bf7697132d863ef9be327fcb65dbb98031b511（AGPL-3.0，D-014）
// Vendored from OpenAlice src/server/mcp.ts:79-99 @ b7bf7697132d863ef9be327fcb65dbb98031b511（AGPL-3.0，D-014）

import { z } from 'zod'
import { McpServer, type CallToolResult } from '@modelcontextprotocol/server'
import { VERB_REGISTRY, type Verb, type VerbContext } from './verb-registry'
import { VerbPreconditionError } from './verbs/precondition'

// ==================== Types ====================

export type McpContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }

export type McpToolResult = CallToolResult

// ==================== Result conversion ====================

/**
 * Convert a Vercel AI SDK tool result to MCP content blocks.
 *
 * If the result has a `.content` array (the multi-modal AgentToolResult
 * shape — `{ content: [{type:"text",...}|{type:"image",...}, ...] }`),
 * map each item to native MCP text/image blocks. This avoids stringify-ing
 * base64 image data into a giant JSON text blob.
 *
 * Otherwise, fall back to JSON.stringify.
 */
export function toMcpContent(result: unknown): McpContent[] {
  if (
    result != null &&
    typeof result === 'object' &&
    'content' in result &&
    Array.isArray(result.content)
  ) {
    const items: unknown[] = result.content
    const blocks: McpContent[] = []
    for (const item of items) {
      if (item != null && typeof item === 'object' && 'type' in item) {
        if (item.type === 'image' && 'data' in item && typeof item.data === 'string' &&
          'mimeType' in item && typeof item.mimeType === 'string') {
          blocks.push({ type: 'image', data: item.data, mimeType: item.mimeType })
          continue
        }
        if (item.type === 'text' && 'text' in item && typeof item.text === 'string') {
          blocks.push({ type: 'text', text: item.text })
          continue
        }
      }
      blocks.push({ type: 'text', text: JSON.stringify(item) ?? 'null' })
    }
    if ('details' in result && result.details != null) {
      blocks.push({ type: 'text', text: JSON.stringify(result.details) })
    }
    return blocks.length > 0 ? blocks : [{ type: 'text', text: JSON.stringify(result) }]
  }
  return [{ type: 'text', text: JSON.stringify(result) ?? 'null' }]
}

// ==================== Schema coercion ====================

/** 保留 OpenAlice 的边界数字转换；clone 保留 checks，不依赖其旧版 .with API。 */
function coerceIfNumber(schema: z.ZodType): z.ZodType {
  if (schema instanceof z.ZodNumber && !schema.def.coerce) {
    return schema.clone({ ...schema.def, coerce: true })
  }
  if (schema instanceof z.ZodOptional) {
    const inner = schema.unwrap()
    if (inner instanceof z.ZodNumber) {
      return schema.clone({ ...schema.def, innerType: coerceIfNumber(inner) })
    }
  }
  return schema
}

/** v2 接收完整 Standard Schema；保留 strict/refinements，而非返回弃用的 raw shape。 */
export function extractMcpShape(verb: Pick<Verb, 'input'>): z.ZodObject {
  if (!(verb.input instanceof z.ZodObject)) throw new TypeError('MCP tool input must be a Zod object')
  const coerced: Record<string, z.ZodType> = {}
  for (const [key, schema] of Object.entries(verb.input.shape)) {
    coerced[key] = coerceIfNumber(schema)
  }
  return verb.input.safeExtend(coerced)
}

// ==================== Execute wrapper ====================

/** 保留 try/catch + toolCallId；以服务端 VerbContext 替换 AI SDK 的 messages 上下文。 */
export function wrapToolExecute(
  verb: Verb,
  context: Omit<VerbContext, 'toolCallId'>,
): (args: unknown) => Promise<McpToolResult> {
  return async (args: unknown) => {
    try {
      if (verb.humanOnly) throw new Error('This verb requires a human caller')
      const result = await verb.handler(args, { ...context, toolCallId: crypto.randomUUID() })
      return { content: toMcpContent(result), structuredContent: result }
    } catch (err) {
      // err.message, not `${err}` — a thrown Error stringifies to "Error: <msg>",
      // which the `Error: ` prefix then doubled into "Error: Error: <msg>".
      const message = err instanceof Error ? err.message : String(err)
      return {
        content: [{ type: 'text' as const, text: err instanceof VerbPreconditionError ? `Precondition failed: ${err.verb}: ${err.reason}` : `Error: ${message}` }],
        isError: true,
      }
    }
  }
}

/** 每请求调用一次；注册表投影只在此处定义，HTTP 路由不解释动词。 */
export function createMcpServer(context: Omit<VerbContext, 'toolCallId'>): McpServer {
  const mcp = new McpServer({ name: 'katanaview', version: '1.0.0' })
  for (const verb of VERB_REGISTRY) {
    mcp.registerTool(verb.id, {
      description: verb.description,
      inputSchema: extractMcpShape(verb),
      outputSchema: verb.output,
      annotations: { readOnlyHint: verb.risk === 'read' },
    }, wrapToolExecute(verb, context))
  }
  return mcp
}
