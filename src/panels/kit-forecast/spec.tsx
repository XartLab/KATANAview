import type { PanelSpec } from '../kit/types'
import { KitForecastBody } from './KitForecastBody'

export const kitForecastSpec: PanelSpec = {
  kind: 'kitForecast',
  tabs: [],
  fields: [],
  Body: KitForecastBody,
  status: () => 'disconnected',
}
