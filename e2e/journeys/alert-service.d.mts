// SPDX-License-Identifier: AGPL-3.0-only
import type { Endpoint } from '../lanes'

export type SetTime = (time: number) => Promise<void>
export function withAlertService(
  origin: string,
  start: number,
  use: (endpoint: Endpoint, setTime: SetTime) => Promise<void>,
): Promise<void>
