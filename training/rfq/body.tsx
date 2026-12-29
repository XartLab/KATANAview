// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelContext } from '../../src/panels/kit/types'
import type { RfqAction, RfqState } from '../../packages/service/src/dev/rfq/model'
import { RfqDesk } from './RfqDesk'

async function localService(action: RfqAction): Promise<RfqState> {
  const res = await fetch('/__training/rfq', {
    method: 'POST',
    redirect: 'error',
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(action),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || '模拟服务不可用')
  return data
}

// The static demo and the real SQLite exercise are separate builds. Neither has an exchange endpoint.
const preview = import.meta.env.MODE === 'rfq-preview'
const dispatch = preview ? (await import('./preview')).dispatch : localService
const read = () => dispatch({ type: 'read' })
export function RfqBody({ ctx }: { ctx: PanelContext }) {
  return <RfqDesk ctx={ctx} read={read} dispatch={dispatch} preview={preview} />
}
