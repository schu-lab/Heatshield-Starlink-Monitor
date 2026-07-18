import { z } from 'zod'
import type { Settings } from './types'

const finiteNumber = z.number().finite()

export const settingsSchema: z.ZodType<Settings> = z
  .object({
    dishHost: z.string().trim().min(1).max(253),
    grpcPort: finiteNumber.int().min(1).max(65_535),
    pollIntervalSeconds: finiteNumber.min(1).max(3_600),
    latencyThresholdMs: finiteNumber.min(1).max(60_000),
    dropRateThresholdPct: finiteNumber.min(0).max(100),
    obstructionThresholdPct: finiteNumber.min(0).max(100),
    retentionDays: finiteNumber.int().min(1).max(3_650),
    notifyOnClose: z.boolean(),
    launchOnLogin: z.boolean(),
    manualLatitude: finiteNumber.min(-90).max(90).nullable(),
    manualLongitude: finiteNumber.min(-180).max(180).nullable(),
    apiEnabled: z.boolean(),
    apiPort: finiteNumber.int().min(1).max(65_535),
    apiToken: z.string().trim().max(128)
  })
  .strict()

export const sessionNameSchema = z.string().trim().max(80)
export const positiveIdSchema = finiteNumber.int().positive()
export const booleanSchema = z.boolean()

export function parsePage(value: unknown): number {
  return z.coerce.number().finite().int().min(0).max(1_000_000).parse(value)
}

export function parsePageSize(value: unknown): number {
  return z.coerce.number().finite().int().min(10).max(250).parse(value)
}

export function parseIncidentWindow(start: unknown, end: unknown): { start: string; end: string } {
  const startMs = Date.parse(z.string().parse(start))
  const endMs = Date.parse(z.string().parse(end))
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new Error('Incident window must contain valid ascending timestamps')
  }
  if (endMs - startMs > 8 * 24 * 60 * 60 * 1000) {
    throw new Error('Incident window cannot exceed eight days')
  }
  return { start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() }
}

export function validationMessage(error: unknown): string {
  if (error instanceof z.ZodError) return error.issues.map((issue) => issue.message).join('; ')
  return error instanceof Error ? error.message : String(error)
}
