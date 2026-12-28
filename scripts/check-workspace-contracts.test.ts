// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { checkWorkspaceContracts } from './check-workspace-contracts.mjs'

describe('check-workspace-contracts', () => {
  it('passes on the current repository with zero contract violations', () => {
    expect(checkWorkspaceContracts()).toEqual([])
  })
})
