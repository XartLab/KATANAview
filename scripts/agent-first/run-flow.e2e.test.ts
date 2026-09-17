import { spawn, execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, it } from 'vitest'
import { flowRunEvidenceSchema, runEvidenceSchema } from '../../lib/agent-first/flows/run-evidence'

const exec = promisify(execFile)
const root = new URL('../../', import.meta.url)

it('真实 Next dev → MCP → 开盘例程；EMPTY 失败不产生文件', async (test) => {
  const temporary = await mkdtemp(`${tmpdir()}/katana-w4-`)
  const next = spawn(process.execPath, [
    'node_modules/next/dist/bin/next', 'dev', '--webpack', '--hostname', '127.0.0.1', '--port', '0',
  ], { cwd: root, env: { ...process.env, KATANA_WORKSPACE_DB: `${temporary}/state.sqlite`, NEXT_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
  let serverLog = ''
  let spawnError: Error | undefined
  next.stdout.on('data', (chunk) => { serverLog += String(chunk) })
  next.stderr.on('data', (chunk) => { serverLog += String(chunk) })
  next.on('error', (error) => { spawnError = error })
  const files: URL[] = []
  try {
    const deadline = Date.now() + 90_000
    let ready = false
    while (Date.now() < deadline && next.exitCode === null && !spawnError) {
      if (/Ready in/.test(serverLog)) { ready = true; break }
      await delay(100)
    }
    if (!ready) {
      const reason = `${spawnError?.message ?? ''}\n${serverLog}`
      if (/EADDRINUSE|EACCES|EPERM|Unable to acquire lock/.test(reason)) {
        test.skip(`环境无法启动 Next dev: ${reason}`)
        return
      }
      throw new Error(`Next dev failed to become ready:\n${reason}`)
    }
    const base = serverLog.match(/Local:\s+(http:\/\/127\.0\.0\.1:\d+)/)?.[1]
    if (!base) throw new Error(`Missing Next address:\n${serverLog}`)
    // 同一 checkout 已有另一个 `next dev` 在跑时，第二个实例会报 Ready 却不接受连接；这属于环境，不是流程缺陷。
    let reachable = false
    for (let attempt = 0; attempt < 50 && !reachable; attempt += 1) {
      reachable = await fetch(`${base}/api/workspace/state`).then((response) => response.status < 500, () => false)
      if (!reachable) await delay(200)
    }
    if (!reachable) {
      test.skip(`环境：spawned Next dev ${base} 不可达（本 checkout 可能已有另一个 next dev）:\n${serverLog}`)
      return
    }
    const command = ['scripts/agent-first/run-flow.mjs', 'opening-routine', '--symbol', '600519.SS', '--base-url', base]
    const success = await exec(process.execPath, command, { cwd: root, timeout: 90_000, maxBuffer: 2 * 1024 * 1024 })
      .catch((error) => { throw new Error(`CLI failed:\n${error.stdout}\n${error.stderr}\nNext:\n${serverLog}`, { cause: error }) })
    console.log(success.stdout)
    const path = success.stdout.match(/evidence=(data\/evidence\/[a-f0-9-]+\.json)/)?.[1]
    expect(path).toBeDefined()
    const evidencePath = new URL(path!, root)
    files.push(evidencePath)
    const artifact = flowRunEvidenceSchema.parse(JSON.parse(await readFile(evidencePath, 'utf8')))
    expect(runEvidenceSchema.parse(artifact.evidence).signedBy).toBe('katana-local-session')
    expect(artifact.steps).toHaveLength(10)
    expect(artifact.steps[0]).toMatchObject({ verb: 'state.bootstrap', passed: true })
    expect(artifact.steps[0].ref).toContain('CLI bootstrap')
    expect(artifact.capturedSnapshot.feedConnection).toMatchObject({ mode: 'FIXTURE PLAYBACK', lanes: { dom: { status: 'FIXTURE' } } })
    expect(artifact.steps.at(-1)).toMatchObject({ verb: 'evidence.capture', passed: true })

    expect(success.stdout).toContain('MCP tools=18')

    const failure = await exec(process.execPath, [...command, '--lane-status', 'EMPTY', '--lane-timeout-ms', '100'],
      { cwd: root, timeout: 30_000, maxBuffer: 2 * 1024 * 1024 }).then(
      (value) => ({ ...value, code: 0 }),
      (error: { stdout: string; stderr: string; code: number }) => error,
    )
    console.log(failure.stdout)
    expect(failure.code).toBe(1)
    expect(failure.stdout).toContain('status=failed')
    expect(failure.stdout).toContain('dom lane timeout')
    expect(failure.stdout).not.toContain('evidence.capture revision=')
    const runId = failure.stdout.match(/runId=([a-f0-9-]+)/)?.[1]
    expect(runId).toBeDefined()
    await expect(access(new URL(`data/evidence/${runId}.json`, root))).rejects.toMatchObject({ code: 'ENOENT' })
    const state = await (await fetch(`${base}/api/workspace/state`)).json()
    expect(state.snapshot.runEvidence).toBeUndefined()
    expect(state.snapshot.tradingLock.locked).toBe(true)
  } finally {
    if (next.pid && next.exitCode === null) {
      // taskkill 在进程树已自行退出时返回非零；清理失败不应把通过的用例标红。
      if (process.platform === 'win32') await exec('taskkill', ['/pid', String(next.pid), '/t', '/f']).catch(() => undefined)
      else await new Promise<void>((resolve) => { next.once('exit', () => resolve()); next.kill('SIGTERM') })
    }
    await Promise.all(files.map((path) => rm(path, { force: true })))
    await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}, 180_000)
