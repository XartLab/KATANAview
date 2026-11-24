// SPDX-License-Identifier: AGPL-3.0-only
import { connectHost } from '@katana/widget-sdk/client'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { MoverTable } from './mover-table'

void connectHost().then((connection) => {
  createRoot(document.getElementById('root')!).render(createElement(MoverTable, { connection }))
})
