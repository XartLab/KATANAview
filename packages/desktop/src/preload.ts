// SPDX-License-Identifier: AGPL-3.0-only
// 预加载脚本（沙箱里跑，只暴露这几个窄口子）：界面经 window.katanaDesktop 向主进程要本机服务的地址与 token，
// 并在服务被重启时得到通知。形状跟前端 src/connections/service/local-service.ts 的 DesktopBridge 一致（两边不互相引入：
// 前端不进外壳的依赖图，外壳也不进前端的）。token 走 Electron 的 IPC，不进 URL、命令行参数、localStorage。

import { contextBridge, ipcRenderer } from 'electron'
import { IPC_APPEARANCE, IPC_SERVICE, IPC_SERVICE_CHANGED } from './ipc.ts'

contextBridge.exposeInMainWorld('katanaDesktop', {
  /** 本次启动的服务地址与 token；服务没在跑是 null。主进程会核对是谁在问。 */
  service: (): Promise<unknown> => ipcRenderer.invoke(IPC_SERVICE),
  /** 服务被重启（地址和 token 都变了）时通知；返回取消订阅函数。 */
  onServiceChanged: (listener: () => void): (() => void) => {
    const receive = () => listener()
    ipcRenderer.on(IPC_SERVICE_CHANGED, receive)
    return () => {
      ipcRenderer.removeListener(IPC_SERVICE_CHANGED, receive)
    }
  },
  /** 界面换了主题：系统标题栏跟着深浅走，窗口底色换成地面色（主进程校验，#2734）。 */
  setAppearance: (value: { scheme: 'light' | 'dark'; background: string }): void => {
    ipcRenderer.send(IPC_APPEARANCE, value)
  },
})
