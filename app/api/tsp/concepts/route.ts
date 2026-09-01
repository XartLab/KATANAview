import { readTspConcepts } from '@/lib/tsp-market-flow'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * 浏览器只访问本地代理；固定 TSP 上游地址、超时和有限缓存均由 lib/tsp-market-flow 维护。
 * 不把上游异常详情回传给客户端，避免泄露内部网络信息。
 */
export async function GET(): Promise<Response> {
  const result = await readTspConcepts()
  if (result.status === 'error') {
    return Response.json(
      {
        ...result,
        error: 'TSP 概念成分数据暂不可用，请稍后重试',
      },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    )
  }
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
}
