// 服务测试共用的小工具：发一个字段全由测试决定的 HTTP 请求（fetch 不让随便改 Host，这里用 node:http）。
import { request } from 'node:http'

export type Reply = { status: number; headers: Record<string, string | string[] | undefined>; body: string }

export function send(options: {
  port: number
  /** 连哪个地址，默认 127.0.0.1。 */
  address?: string
  path?: string
  method?: string
  headers?: Record<string, string>
}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      {
        host: options.address ?? '127.0.0.1',
        port: options.port,
        path: options.path ?? '/health',
        method: options.method ?? 'GET',
        headers: options.headers,
        agent: false,
      },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        )
      },
    )
    outgoing.on('error', reject)
    outgoing.end()
  })
}

/** 一个本来该放行的请求头；Host 要显式给（node:http 默认的 Host 带 127.0.0.1:端口，但这里让每个用例看得见）。 */
export const goodHeaders = (port: number, origin: string, token: string): Record<string, string> => ({
  host: `127.0.0.1:${port}`,
  origin,
  authorization: `Bearer ${token}`,
})
