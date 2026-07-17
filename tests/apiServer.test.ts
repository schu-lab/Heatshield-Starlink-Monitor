import { afterEach, describe, expect, it } from 'vitest'
import { ApiServer, routeApiRequest, type ApiDataSource, type ApiRequest } from '../electron/main/apiServer'

function fakeSource(overrides: Partial<ApiDataSource> = {}): ApiDataSource {
  return {
    current: () => ({ id: 1, latency_ms: 30 }),
    dashboard: (range) => ({ range, current: null }),
    samples: (range, page, pageSize) => ({ range, page, pageSize, samples: [] }),
    events: (limit) => ({ limit, events: [] }),
    speedTests: (range) => ({ range, speedTests: [] }),
    sessions: () => [{ id: 1, name: 'Trip' }],
    sky: () => Promise.resolve({ satellites: [] }),
    status: () => ({ collectorRunning: true }),
    ...overrides
  }
}

function request(partial: Partial<ApiRequest>): ApiRequest {
  return { method: 'GET', path: '/api/current', query: new URLSearchParams(), token: null, ...partial }
}

describe('routeApiRequest', () => {
  it('rejects non-GET methods as read-only', async () => {
    const result = await routeApiRequest(fakeSource(), request({ method: 'POST' }), null)
    expect(result.status).toBe(405)
  })

  it('requires a matching token when one is configured', async () => {
    const source = fakeSource()
    expect((await routeApiRequest(source, request({ token: null }), 'secret')).status).toBe(401)
    expect((await routeApiRequest(source, request({ token: 'wrong' }), 'secret')).status).toBe(401)
    expect((await routeApiRequest(source, request({ token: 'secret' }), 'secret')).status).toBe(200)
  })

  it('skips auth when no token is configured', async () => {
    const result = await routeApiRequest(fakeSource(), request({ token: null }), null)
    expect(result.status).toBe(200)
  })

  it('defaults the dashboard range to 24h and honors a valid override', async () => {
    const source = fakeSource()
    const dflt = await routeApiRequest(source, request({ path: '/api/dashboard' }), null)
    expect(dflt.body).toMatchObject({ range: '24h' })
    const explicit = await routeApiRequest(
      source,
      request({ path: '/api/dashboard', query: new URLSearchParams({ range: '7d' }) }),
      null
    )
    expect(explicit.body).toMatchObject({ range: '7d' })
    const garbage = await routeApiRequest(
      source,
      request({ path: '/api/dashboard', query: new URLSearchParams({ range: 'nonsense' }) }),
      null
    )
    expect(garbage.body).toMatchObject({ range: '24h' })
  })

  it('parses sample paging with numeric fallbacks', async () => {
    const source = fakeSource()
    const result = await routeApiRequest(
      source,
      request({ path: '/api/samples', query: new URLSearchParams({ range: 'all', page: '2', pageSize: '50' }) }),
      null
    )
    expect(result.body).toMatchObject({ range: 'all', page: 2, pageSize: 50 })
    const fallback = await routeApiRequest(source, request({ path: '/api/samples' }), null)
    expect(fallback.body).toMatchObject({ range: 'all', page: 0, pageSize: 100 })
  })

  it('awaits async sky data', async () => {
    const result = await routeApiRequest(fakeSource(), request({ path: '/api/sky' }), null)
    expect(result.body).toEqual({ satellites: [] })
  })

  it('lists routes at the index and 404s unknown paths', async () => {
    const index = await routeApiRequest(fakeSource(), request({ path: '/api' }), null)
    expect(index.body).toMatchObject({ service: 'heatshield' })
    const missing = await routeApiRequest(fakeSource(), request({ path: '/api/does-not-exist' }), null)
    expect(missing.status).toBe(404)
  })
})

describe('ApiServer over a real socket', () => {
  const servers: ApiServer[] = []
  afterEach(async () => {
    await Promise.all(servers.map((server) => server.stop()))
    servers.length = 0
  })

  async function listen(token: string | null): Promise<ApiServer> {
    const server = new ApiServer(fakeSource())
    servers.push(server)
    // Port 0 asks the OS for a free port, avoiding collisions across test runs.
    await server.start(0, token)
    return server
  }

  it('serves JSON on 127.0.0.1 and enforces the bearer token', async () => {
    const server = await listen('topsecret')
    const port = server.port()
    expect(port).toBeGreaterThan(0)

    const unauthorized = await fetch(`http://127.0.0.1:${port}/api/current`)
    expect(unauthorized.status).toBe(401)

    const authorized = await fetch(`http://127.0.0.1:${port}/api/current`, {
      headers: { authorization: 'Bearer topsecret' }
    })
    expect(authorized.status).toBe(200)
    expect(authorized.headers.get('content-type')).toContain('application/json')
    expect(await authorized.json()).toEqual({ id: 1, latency_ms: 30 })
  })

  it('serves without a token when none is configured', async () => {
    const server = await listen(null)
    const response = await fetch(`http://127.0.0.1:${server.port()}/api/status`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ collectorRunning: true })
  })
})
