// SPDX-License-Identifier: AGPL-3.0-only

// 从 Telegram 机器人收到的消息里找出对话号，用户不用自己去拼 getUpdates 的地址（Apprise 的做法）。
// 接口：GET https://api.telegram.org/bot<token>/getUpdates，result 里每条更新的 message / channel_post 带 chat。
// 机器人只保留最近 24 小时的更新（https://core.telegram.org/bots/api#getupdates）。

export type TelegramChat = { id: string; title: string }
export type TelegramChats = { ok: true; chats: TelegramChat[] } | { ok: false; reason: string }

const TOKEN = /^\d{5,}:[A-Za-z0-9_-]{20,}$/

export const isTelegramToken = (value: string) => TOKEN.test(value)

type Chat = { id?: unknown; title?: unknown; username?: unknown; first_name?: unknown }
type Update = { message?: { chat?: Chat }; channel_post?: { chat?: Chat }; my_chat_member?: { chat?: Chat } }

export async function findTelegramChats(
  token: string,
  doFetch: typeof fetch = globalThis.fetch,
  timeoutMs = 5000,
): Promise<TelegramChats> {
  if (!isTelegramToken(token)) return { ok: false, reason: 'invalid_token' }
  let body: unknown
  try {
    const response = await doFetch(`https://api.telegram.org/bot${token}/getUpdates`, {
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (response.status === 401 || response.status === 404) return { ok: false, reason: 'invalid_token' }
    if (!response.ok) return { ok: false, reason: `http_${response.status}` }
    body = await response.json()
  } catch {
    return { ok: false, reason: 'offline' }
  }
  const result = (body as { result?: unknown } | null)?.result
  if (!Array.isArray(result)) return { ok: false, reason: 'unexpected' }
  const seen = new Map<string, string>()
  for (const update of result as Update[]) {
    const chat = update.message?.chat ?? update.channel_post?.chat ?? update.my_chat_member?.chat
    if (!chat || (typeof chat.id !== 'number' && typeof chat.id !== 'string')) continue
    const title = [chat.title, chat.username, chat.first_name].find(
      (v): v is string => typeof v === 'string' && v !== '',
    )
    seen.set(String(chat.id), title ?? String(chat.id))
  }
  return { ok: true, chats: [...seen].map(([id, title]) => ({ id, title })) }
}
