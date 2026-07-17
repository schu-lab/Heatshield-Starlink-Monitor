import { spawn, type ChildProcess } from 'node:child_process'
import { getServers } from 'node:dns'
import { lookup, resolve4, resolve6, resolveCname } from 'node:dns/promises'
import { connect } from 'node:net'
import type { DnsLookupResult, DnsRecordEntry, LatencyWaterfall } from '../../shared/types'

export const PING_COUNT = 10
const TRACEROUTE_MAX_HOPS = 20
const TCP_PROBE_ATTEMPTS = 3
const TCP_PROBE_TIMEOUT_MS = 3_000
const INTERNET_PROBE = { host: '1.1.1.1', port: 443, label: '1.1.1.1:443' }

type LineCallback = (line: string) => void

export class DiagnosticsService {
  private readonly processes = new Map<string, ChildProcess>()

  cancelAll(): void {
    for (const [, child] of this.processes) child.kill()
    this.processes.clear()
  }

  runPing(host: string, onLine: LineCallback): Promise<string> {
    const args =
      process.platform === 'win32'
        ? ['-n', String(PING_COUNT), '-w', '2000', host]
        : ['-c', String(PING_COUNT), '-W', '2', host]
    return this.stream('ping', 'ping', args, onLine)
  }

  runTraceroute(host: string, onLine: LineCallback): Promise<string> {
    const command = process.platform === 'win32' ? 'tracert' : 'traceroute'
    const args =
      process.platform === 'win32'
        ? ['-d', '-h', String(TRACEROUTE_MAX_HOPS), '-w', '1200', host]
        : ['-n', '-m', String(TRACEROUTE_MAX_HOPS), host]
    return this.stream('traceroute', command, args, onLine)
  }

  async lookupDns(host: string): Promise<DnsLookupResult> {
    const started = performance.now()
    const records: DnsRecordEntry[] = []
    let lastError: string | null = null
    const attempt = async (type: string, resolver: () => Promise<string[]>): Promise<void> => {
      try {
        for (const value of await resolver()) records.push({ type, value })
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error)
      }
    }
    await attempt('A', () => resolve4(host))
    await attempt('AAAA', () => resolve6(host))
    await attempt('CNAME', () => resolveCname(host))
    try {
      const results = await lookup(host, { all: true })
      for (const entry of results) {
        if (!records.some((record) => record.value === entry.address)) {
          records.push({ type: `OS lookup (IPv${entry.family})`, value: entry.address })
        }
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
    return {
      host,
      servers: getServers(),
      records,
      timeMs: performance.now() - started,
      error: records.length ? null : (lastError ?? 'No records found')
    }
  }

  async measureWaterfall(dishHost: string, grpcPort: number, popMs: number | null): Promise<LatencyWaterfall> {
    const [lanMs, internetMs] = await Promise.all([
      bestTcpRtt(dishHost, grpcPort),
      bestTcpRtt(INTERNET_PROBE.host, INTERNET_PROBE.port)
    ])
    return {
      lanMs,
      popMs,
      internetMs,
      internetTarget: INTERNET_PROBE.label,
      measuredAt: new Date().toISOString()
    }
  }

  private stream(tool: string, command: string, args: string[], onLine: LineCallback): Promise<string> {
    this.processes.get(tool)?.kill()
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, { windowsHide: true, shell: false })
      this.processes.set(tool, child)
      let output = ''
      let buffer = ''
      const consume = (chunk: Buffer): void => {
        buffer += chunk.toString()
        for (let index = buffer.indexOf('\n'); index >= 0; index = buffer.indexOf('\n')) {
          const line = buffer.slice(0, index).replace(/\r$/, '')
          buffer = buffer.slice(index + 1)
          output += `${line}\n`
          onLine(line)
        }
      }
      child.stdout?.on('data', consume)
      child.stderr?.on('data', consume)
      child.on('error', (error) => {
        this.processes.delete(tool)
        reject(error)
      })
      child.on('close', () => {
        if (buffer.trim()) {
          output += buffer
          onLine(buffer.trimEnd())
        }
        this.processes.delete(tool)
        resolve(output)
      })
    })
  }
}

// One TCP connect ≈ one round trip; the best of a few attempts approximates
// ICMP RTT without locale-dependent ping parsing or raw-socket privileges.
async function bestTcpRtt(host: string, port: number): Promise<number | null> {
  let best: number | null = null
  for (let attempt = 0; attempt < TCP_PROBE_ATTEMPTS; attempt += 1) {
    try {
      const rtt = await tcpRtt(host, port)
      best = best === null ? rtt : Math.min(best, rtt)
    } catch {
      // keep whatever we have
    }
  }
  return best === null ? null : Math.round(best * 10) / 10
}

function tcpRtt(host: string, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const started = performance.now()
    const socket = connect({ host, port })
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error('TCP probe timed out'))
    }, TCP_PROBE_TIMEOUT_MS)
    socket.once('connect', () => {
      clearTimeout(timer)
      socket.destroy()
      resolve(performance.now() - started)
    })
    socket.once('error', (error) => {
      clearTimeout(timer)
      socket.destroy()
      reject(error)
    })
  })
}
