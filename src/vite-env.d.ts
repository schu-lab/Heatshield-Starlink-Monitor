/// <reference types="vite/client" />

import type { HeatshieldApi } from '../shared/types'

declare global {
  interface Window {
    heatshield: HeatshieldApi
  }
}

export {}
