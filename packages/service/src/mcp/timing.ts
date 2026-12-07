// SPDX-License-Identifier: AGPL-3.0-only
// MCP 事件流的路径与时间常量（#2778）：service.ts 与 events.ts 都用，放在这里免得两者互相引入。

export const EVENTS_PATH = '/mcp/events'
export const EVENTS_TICKET_PATH = '/mcp/events/ticket'
/** 票据有效期：照 TSP event_tickets.py 的 TTL_S = 60（换到手的 Agent 要能从容开流）；待实测（#2779）。 */
export const EVENTS_TICKET_TTL_MS = 60_000
/** 心跳：照 TSP api/events.py 的 _HEARTBEAT_S = 15；SSE 注释行，EventSource 不当事件；待实测（#2779）。 */
export const HEARTBEAT_MS = 15_000
