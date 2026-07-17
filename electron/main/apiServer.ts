import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { RangeKey, ViewerRangeKey } from '../../shared/types'

// A localhost-only, read-only HTTP front door onto the same data the renderer
// sees over IPC. Nothing here mutates state: the collector, settings, and
// database are never touched by an API request. The server binds to 127.0.0.1
// only — LAN exposure would leak telemetry (including dish GPS) and is
// deliberately not offered. When a token is configured it is required on every
// request via `Authorization: Bearer <token>`.

const RANGE_KEYS: readonly RangeKey[] = ['6h', '24h', '3d', '7d']
const VIEWER_RANGE_KEYS: readonly ViewerRangeKey[] = ['6h', '24h', '3d', '7d', 'all']

// The data the API can read. Kept as a narrow callback surface so the server
// never imports the database or monitor directly — that keeps routing pure and
// unit-testable, and makes token redaction the caller's responsibility.
export interface ApiDataSource {
  current(): unknown
  dashboard(range: RangeKey): unknown
  samples(range: ViewerRangeKey, page: number, pageSize: number): unknown
  events(limit: number): unknown
  speedTests(range: RangeKey): unknown
  sessions(): unknown
  sky(): Promise<unknown>
  status(): unknown
}

export interface ApiRequest {
  method: string
  path: string
  query: URLSearchParams
  token: string | null
}

export interface ApiResponse {
  status: number
  body: unknown
}

const ROUTES = [
  { path: '/api/current', description: 'Latest sample' },
  { path: '/api/dashboard', description: 'Full dashboard payload (?range=6h|24h|3d|7d)' },
  { path: '/api/samples', description: 'Paged raw samples (?range=…|all&page=0&pageSize=100)' },
  { path: '/api/events', description: 'Recent alert events (?limit=40)' },
  { path: '/api/speedtests', description: 'Speed test history (?range=6h|24h|3d|7d)' },
  { path: '/api/sessions', description: 'Recording sessions with aggregates' },
  { path: '/api/sky', description: 'Overhead Starlink satellites' },
  { path: '/api/status', description: 'Collector + service liveness' }
]

// Pure request router. Given a data source and a parsed request, returns the
// status and JSON body — no sockets involved, so every branch is testable.
export async function routeApiRequest(
  source: ApiDataSource,
  request: ApiRequest,
  expectedToken: string | null
): Promise<ApiResponse> {
  if (request.method !== 'GET') {
    return { status: 405, body: { error: 'Method not allowed', detail: 'The Heatshield API is read-only' } }
  }
  if (expectedToken && request.token !== expectedToken) {
    return { status: 401, body: { error: 'Unauthorized', detail: 'Provide Authorization: Bearer <token>' } }
  }

  switch (request.path) {
    case '/api':
    case '/api/':
      return { status: 200, body: { service: 'heatshield', routes: ROUTES } }
    case '/api/current':
      return { status: 200, body: source.current() }
    case '/api/dashboard':
      return { status: 200, body: source.dashboard(parseRange(request.query)) }
    case '/api/samples':
      return {
        status: 200,
        body: source.samples(parseViewerRange(request.query), intParam(request.query.get('page'), 0), intParam(request.query.get('pageSize'), 100))
      }
    case '/api/events':
      return { status: 200, body: source.events(intParam(request.query.get('limit'), 40)) }
    case '/api/speedtests':
      return { status: 200, body: source.speedTests(parseRange(request.query)) }
    case '/api/sessions':
      return { status: 200, body: source.sessions() }
    case '/api/sky':
      return { status: 200, body: await source.sky() }
    case '/api/status':
      return { status: 200, body: source.status() }
    default:
      return { status: 404, body: { error: 'Not found', routes: ROUTES.map((route) => route.path) } }
  }
}

function parseRange(query: URLSearchParams, fallback: RangeKey = '24h'): RangeKey {
  const value = query.get('range')
  return RANGE_KEYS.includes(value as RangeKey) ? (value as RangeKey) : fallback
}

function parseViewerRange(query: URLSearchParams, fallback: ViewerRangeKey = 'all'): ViewerRangeKey {
  const value = query.get('range')
  return VIEWER_RANGE_KEYS.includes(value as ViewerRangeKey) ? (value as ViewerRangeKey) : fallback
}

function intParam(value: string | null, fallback: number): number {
  // Guard against Number(null) === 0: a missing param must fall back, not zero.
  if (value === null || value === '') return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.floor(parsed) : fallback
}

export class ApiServer {
  private server: Server | null = null
  private token: string | null = null

  constructor(private readonly source: ApiDataSource) {}

  isRunning(): boolean {
    return this.server !== null
  }

  port(): number | null {
    const address = this.server?.address()
    return address && typeof address === 'object' ? (address as AddressInfo).port : null
  }

  async start(port: number, token: string | null): Promise<void> {
    await this.stop()
    this.token = token && token.length > 0 ? token : null
    const server = createServer((req, res) => {
      void this.handle(req, res)
    })
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => reject(error)
      server.once('error', onError)
      server.listen(port, '127.0.0.1', () => {
        server.off('error', onError)
        resolve()
      })
    })
    this.server = server
  }

  async stop(): Promise<void> {
    const server = this.server
    if (!server) return
    this.server = null
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  private async handle(
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse
  ): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const header = req.headers.authorization
      const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : null
      const result = await routeApiRequest(
        this.source,
        { method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, token },
        this.token
      )
      // No Access-Control-Allow-Origin header on purpose: without it a browser
      // cannot read cross-origin responses, so a random web page the user
      // visits can't scrape localhost telemetry even when no token is set.
      res.writeHead(result.status, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(result.body ?? null))
    } catch (error) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'Internal error', detail: error instanceof Error ? error.message : String(error) }))
    }
  }
}
