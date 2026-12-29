// SPDX-License-Identifier: AGPL-3.0-only
import type { Plugin } from 'vite-plus'

// 面板测试台的 connect=off 只关闭行情订阅。组件间接引用的共用监视器也必须离线。
// 仅在训练构建与组件工作台开发服务器使用。其他面板仍按原来的方式发现本机服务。
export function offlineMonitor(mode: 'training' | 'workbench'): Plugin {
  return {
    name: 'rfq-offline-monitor',
    enforce: 'pre',
    apply: mode === 'training' ? 'build' : 'serve',
    transform(code, id) {
      if (!id.endsWith('/src/connections/service/local-service.ts')) return
      const shared = 'export const localService = createLocalServiceMonitor()'
      if (!code.includes(shared)) this.error('Training must disable production service discovery')
      const offline = 'createLocalServiceMonitor({available:()=>false, discover:async()=>null})'
      // 工作台外壳只导航，各个面板由自己的页面决定连接方式。
      const condition =
        "(typeof location !== 'undefined' && (location.pathname.endsWith('/workbench.html') || new URLSearchParams(location.search).get('story') === 'rfq'))"
      const monitor = mode === 'training' ? offline : condition + ' ? ' + offline + ' : createLocalServiceMonitor()'
      return code.replace(shared, 'export const localService = ' + monitor)
    },
  }
}
