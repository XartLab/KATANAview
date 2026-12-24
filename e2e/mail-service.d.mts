// SPDX-License-Identifier: AGPL-3.0-only
import type { Endpoint } from './lanes'

export type ReceivedMail = {
  from: string
  to: string[]
  subject: string
  text: string
  html: string
  user: string | null
  secure: boolean
}
export type FakeSmtp = {
  port: number
  readonly received: ReceivedMail[]
  waitFor(count: number, timeoutMs?: number): Promise<ReceivedMail>
}
export function withMailService(
  origin: string,
  start: number,
  use: (endpoint: Endpoint, smtp: FakeSmtp) => Promise<void>,
): Promise<void>
