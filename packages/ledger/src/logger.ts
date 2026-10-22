// SPDX-License-Identifier: AGPL-3.0-only
// 日志的写入口（端口）。台账和网关要写日志，但应用的日志模块（src/logging，浏览器里的内存日志与本机存储）不在包里：
// 包只认这个形状，由接线的一方（前端的 main、将来服务里的装配）传进来；不传就不记。形状与应用日志的 error / warn / info 一致，直接传得进。
export type Logger = {
  error: (source: string, message: string, data?: unknown) => void
  warn: (source: string, message: string, data?: unknown) => void
  info: (source: string, message: string, data?: unknown) => void
}

export const silentLogger: Logger = { error: () => {}, warn: () => {}, info: () => {} }
