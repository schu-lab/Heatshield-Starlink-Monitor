import { describe, expect, it } from 'vitest'
import { DiagnosticsService } from '../electron/main/diagnostics'
import { parsePingOutput } from '../shared/diagnostics'

const liveDiagnosticsEnabled = process.env.HEATSHIELD_LIVE_TESTS === '1'

// Temporary live integration check — spawns real ping and probes real hosts.
describe.skipIf(!liveDiagnosticsEnabled)('diagnostics service (live)', () => {
  const service = new DiagnosticsService()

  it('pings 8.8.8.8 and parses reply times', { timeout: 45_000 }, async () => {
    const lines: string[] = []
    const output = await service.runPing('8.8.8.8', (line) => lines.push(line))
    console.log('ping lines streamed:', lines.length)
    const summary = parsePingOutput(output, 10)
    console.log('summary:', JSON.stringify(summary))
    expect(lines.length).toBeGreaterThan(3)
    expect(summary?.received ?? 0).toBeGreaterThan(0)
  })

  it('resolves DNS for one.one.one.one', { timeout: 20_000 }, async () => {
    const result = await service.lookupDns('one.one.one.one')
    console.log('dns:', JSON.stringify(result))
    expect(result.error).toBeNull()
    expect(result.records.length).toBeGreaterThan(0)
  })

  it('measures the latency waterfall', { timeout: 30_000 }, async () => {
    const waterfall = await service.measureWaterfall('192.168.100.1', 9200, 42)
    console.log('waterfall:', JSON.stringify(waterfall))
    expect(waterfall.internetMs).toBeGreaterThan(0)
  })
})
