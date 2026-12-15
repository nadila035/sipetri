import type pg from "pg"
import type { ServerConfig } from "../config.ts"
import type { RealtimeEventHub, SlidingRateLimiter } from "../integration.ts"

export type ApiContext = {
  config: ServerConfig
  pool: pg.Pool
  eventHub: RealtimeEventHub
  integrationLimiter: SlidingRateLimiter
  ensureReady: () => Promise<void>
  getExtraOrigins: () => string[]
  setExtraOrigins: (origins: string[]) => void
}
