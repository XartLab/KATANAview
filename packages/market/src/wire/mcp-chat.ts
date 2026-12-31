// SPDX-License-Identifier: AGPL-3.0-only
// 服务端 tools/list 与工具契约快照共用。回信不是工作台动作，不交给页面上的模型或队列。
export const CHAT_REPLY_TOOL = {
  name: 'chat_reply',
  description:
    'Reply to a KATANA chat (write, mailbox only). Use the sessionId from the inbox notification or message.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      sessionId: { type: 'string', minLength: 1 },
      message: { type: 'string', minLength: 1 },
    },
    required: ['sessionId', 'message'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false },
}
