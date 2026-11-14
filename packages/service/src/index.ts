// SPDX-License-Identifier: AGPL-3.0-only
// @katanaview/service 的出口：服务本体与约定。外壳（packages/desktop）经这里和 ./protocol 用它；前端不引入这个包。
export { createAccess, generateToken, MIN_TOKEN_LENGTH, type Access, type Decision } from './access.ts'
export {
  createService,
  LISTEN_HOST,
  MAX_CONNECTIONS,
  type DevExtension,
  type Service,
  type ServiceOptions,
} from './server.ts'
export {
  createMainHub,
  createScope,
  systemClock,
  type SourceAdapter,
  type SourceHub,
  type SourceScope,
} from './sources.ts'
export {
  HEALTH_PATH,
  TICKET_PATH,
  WS_PATH,
  PROTOCOL_VERSION,
  SERVICE_NAME,
  parseHostMessage,
  parseServiceMessage,
  type HealthResponse,
  type HostMessage,
  type InitMessage,
  type ServiceMessage,
} from './protocol.ts'
export {
  buildBody,
  checkDestination,
  noticeText,
  sendWebhook,
  type AlertNotice,
  type SendOptions,
  type SendResult,
  type WebhookDestination,
  type WebhookPreset,
} from './alerts/webhook.ts'
