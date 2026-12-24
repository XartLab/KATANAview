// SPDX-License-Identifier: AGPL-3.0-only
import type { Endpoint } from './lanes'

export type SentMessage = { chatid: string; msgtype: string; content: string }
export type FakeWecomBot = {
  url: string
  readonly sent: SentMessage[]
  readonly subscribes: number
  online(): boolean
  say(chat: { type: 'single'; userid: string } | { type: 'group'; chatid: string; userid: string }, text?: string): void
  enter(userid: string): void
  kick(): void
  drop(): void
  sendErrcode: number
  ignorePings: boolean
  refuse: boolean
  waitFor(count: number, timeoutMs?: number): Promise<SentMessage>
  waitOnline(online: boolean, timeoutMs?: number): Promise<void>
}
export function withWecomBotService(
  origin: string,
  start: number,
  use: (endpoint: Endpoint, bot: FakeWecomBot) => Promise<void>,
): Promise<void>
