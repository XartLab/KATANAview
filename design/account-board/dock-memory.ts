// SPDX-License-Identifier: AGPL-3.0-only
import { decodeWorkspaceState, serializeWorkspaceState, type WorkspaceState } from '../../src/workspace/model'

const key = 'katana:board:dock:layout-v1'

export function loadDock() {
  try {
    const raw = sessionStorage.getItem(key)
    return raw ? decodeWorkspaceState(raw) : null
  } catch {
    return null
  }
}

export function saveDock(state: WorkspaceState) {
  sessionStorage.setItem(key, serializeWorkspaceState(state))
}
