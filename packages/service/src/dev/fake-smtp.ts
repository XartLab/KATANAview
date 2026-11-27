// SPDX-License-Identifier: AGPL-3.0-only
// 测试用的假 SMTP 服务（只给测试）：起在本机随机端口，按命令回应，收下的信记在 mails 里。
// 能模拟认证被拒、收件人被拒、第一次临时失败、收信后断线，以及 ssl 与 starttls 两种加密（自签证书，在 dev/test-certs）。
// 邮件渠道的单测（alerts/email.test.ts）与服务的端到端测试（monitor/service.test.ts）共用。

import { readFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { TLSSocket, createServer as createTlsServer, type TlsOptions } from 'node:tls'

const key = readFileSync(new URL('./test-certs/okx-proxy-key.pem', import.meta.url))
const cert = readFileSync(new URL('./test-certs/okx-proxy-cert.pem', import.meta.url))
const tlsServerOptions: TlsOptions = { key, cert }

export type FakeMail = { from: string; to: string[]; data: string; auth: string[] }
export type FakeSmtpBehaviour = {
  auth?: 'PLAIN' | 'LOGIN'
  rejectRcpt?: string
  failAuth?: boolean
  secure?: 'ssl' | 'starttls'
  tempFailFirst?: boolean
  dropAfterData?: boolean
}

/** 一个最小的 SMTP 服务：按命令回应，收下的信记在 mails 里。 */
export async function startFakeSmtp(behaviour: FakeSmtpBehaviour = {}) {
  const mails: FakeMail[] = []
  const connections = { count: 0 }
  const handle = (initial: Socket) => {
    connections.count += 1
    let socket: Socket = initial
    let buffer = ''
    let mail: FakeMail = { from: '', to: [], data: '', auth: [] }
    let inData = false
    let pendingAuth: 'user' | 'pass' | null = null
    const say = (line: string) => socket.write(`${line}\r\n`)
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      let index: number
      while ((index = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        if (inData) {
          if (line === '.') {
            inData = false
            if (behaviour.tempFailFirst && connections.count === 1) return say('451 try later')
            mails.push(mail)
            mail = { from: '', to: [], data: '', auth: [] }
            say('250 queued')
            if (behaviour.dropAfterData) socket.destroy()
          } else mail.data += `${line.startsWith('..') ? line.slice(1) : line}\r\n`
          continue
        }
        if (pendingAuth) {
          mail.auth.push(Buffer.from(line, 'base64').toString('utf8'))
          if (pendingAuth === 'user') {
            pendingAuth = 'pass'
            say('334 UGFzc3dvcmQ6')
          } else {
            pendingAuth = null
            say(behaviour.failAuth ? '535 bad credentials' : '235 ok')
          }
          continue
        }
        const command = line.split(' ')[0]!.toUpperCase()
        const rest = line.slice(line.indexOf(' ') + 1)
        if (command === 'EHLO') {
          const starttls = behaviour.secure === 'starttls' && !(socket instanceof TLSSocket)
          socket.write(
            `250-localhost\r\n${starttls ? '250-STARTTLS\r\n' : ''}250 AUTH ${behaviour.auth ?? 'PLAIN'}\r\n`,
          )
        } else if (command === 'STARTTLS') {
          say('220 go ahead')
          socket.removeListener('data', onData)
          const secure = new TLSSocket(socket, { isServer: true, ...tlsServerOptions })
          secure.on('data', onData)
          socket = secure
        } else if (command === 'AUTH') {
          if (rest.startsWith('PLAIN ')) {
            mail.auth.push(Buffer.from(rest.slice(6), 'base64').toString('utf8'))
            say(behaviour.failAuth ? '535 bad credentials' : '235 ok')
          } else {
            pendingAuth = 'user'
            say('334 VXNlcm5hbWU6')
          }
        } else if (command === 'MAIL') {
          mail.from = /<(.*)>/.exec(rest)?.[1] ?? ''
          say('250 ok')
        } else if (command === 'RCPT') {
          const to = /<(.*)>/.exec(rest)?.[1] ?? ''
          if (to === behaviour.rejectRcpt) say('550 no such user')
          else {
            mail.to.push(to)
            say('250 ok')
          }
        } else if (command === 'DATA') {
          inData = true
          say('354 go')
        } else if (command === 'QUIT') {
          say('221 bye')
          socket.end()
        } else say('502 not implemented')
      }
    }
    initial.on('data', onData)
    initial.on('error', () => {})
    say('220 localhost ready')
  }
  const server =
    behaviour.secure === 'ssl'
      ? createTlsServer(tlsServerOptions, (socket) => {
          socket.on('error', () => {})
          handle(socket)
        })
      : createServer(handle)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  return { port, mails, connections, close: () => server.close() }
}
