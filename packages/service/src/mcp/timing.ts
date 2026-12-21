// SPDX-License-Identifier: AGPL-3.0-only
// MCP 事件流的路径与时间常量（#2778）：service.ts 与 events.ts 都用，放在这里免得两者互相引入。

export const EVENTS_PATH = '/mcp/events'
export const EVENTS_TICKET_PATH = '/mcp/events/ticket'
/** 票据有效期：照 TSP event_tickets.py 的 TTL_S = 60（换到手的 Agent 要能从容开流）；待实测（#2779）。 */
export const EVENTS_TICKET_TTL_MS = 60_000
/** 心跳：照 TSP api/events.py 的 _HEARTBEAT_S = 15；SSE 注释行，EventSource 不当事件；待实测（#2779）。 */
export const HEARTBEAT_MS = 15_000
/**
 * 一条流没发出去的字节到多少就断开：一整本续传账的两倍（MAX_JOURNAL 500 条，摘要最长 200 字 ≈ 600 字节，加编号与信封约 1 KB 一条），
 * 所以刚续传完的正常流不会误断；断开的客户端带 Last-Event-ID 重连，从续传账补。
 */
export const MAX_PENDING_BYTES = 1024 * 1024
