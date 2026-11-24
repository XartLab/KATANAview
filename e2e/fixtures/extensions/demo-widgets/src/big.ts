// SPDX-License-Identifier: AGPL-3.0-only
import { connectHost } from '@katana/widget-sdk/client'

// 夹具部件：连上之后发一条 64 MB 的调用。宿主不能去序列化它（独立安全审里 300 MB 的同类调用让宿主页崩溃），要在量出超限时直接拆掉这一格。
void connectHost().then(({ host }) => {
  void host.query('sim.movers', { pad: 'x'.repeat(64_000_000) }).catch(() => {})
})
