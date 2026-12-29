// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelContext } from '../../../src/panels/kit/types'
import { RfqDesk } from '../../../training/rfq/RfqDesk'
import { dispatch } from '../../../training/rfq/preview'

const read = () => dispatch({ type: 'read' })
export function RfqStoryBody({ ctx }: { ctx: PanelContext }) {
  return <RfqDesk ctx={ctx} read={read} dispatch={dispatch} preview />
}
