import type { DishLocation } from './types'

type JsonRecord = Record<string, unknown>

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function parseDishLocation(response: unknown, updatedAt = new Date()): DishLocation | null {
  const entries = entriesDeep(response)
  const latitude = firstMatchingNumber(entries, /(^|\.|\[)(lat|latitude|gpslat|gpslatitude|latitudedeg|gpslatitudedeg)$/i)
  const longitude = firstMatchingNumber(
    entries,
    /(^|\.|\[)(lon|lng|long|longitude|gpslon|gpslng|gpslongitude|longitudedeg|gpslongitudedeg)$/i
  )
  if (latitude === null || longitude === null) return null
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null
  return {
    latitude,
    longitude,
    altitudeMeters: firstMatchingNumber(entries, /(^|\.|\[)(alt|altitude|altitudem|altitudemeters)$/i),
    source: firstMatchingString(entries, /(^|\.|\[)source$/i),
    updatedAt: updatedAt.toISOString()
  }
}

function entriesDeep(value: unknown, path = ''): Array<[string, unknown]> {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => entriesDeep(item, `${path}[${index}]`))
  }
  if (isRecord(value)) {
    return Object.entries(value).flatMap(([key, item]) => entriesDeep(item, path ? `${path}.${key}` : key))
  }
  return [[path, value]]
}

function firstMatchingNumber(entries: Array<[string, unknown]>, matcher: RegExp): number | null {
  for (const [path, value] of entries) {
    if (matcher.test(lastKey(path))) {
      const parsed = numberOrNull(value)
      if (parsed !== null) return parsed
    }
  }
  return null
}

function firstMatchingString(entries: Array<[string, unknown]>, matcher: RegExp): string | null {
  for (const [path, value] of entries) {
    if (matcher.test(lastKey(path))) {
      if (typeof value === 'string' && value.trim()) return value
    }
  }
  return null
}

function lastKey(path: string): string {
  return path.split('.').at(-1)?.replace(/\[\d+\]$/, '') ?? path
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return null
}
