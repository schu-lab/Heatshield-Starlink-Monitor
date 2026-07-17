import * as grpc from '@grpc/grpc-js'
import { GrpcReflection } from 'grpc-js-reflection-client'
import { normalizeTelemetry } from '../../shared/normalization'
import type { Sample, Settings } from '../../shared/types'

type Serializer = (value: unknown) => Buffer
type Deserializer = (value: Buffer) => unknown

export const GRPC_PERMISSION_DENIED = 7

export class GrpcCallError extends Error {
  constructor(
    message: string,
    readonly code: number | null = null
  ) {
    super(message)
    this.name = 'GrpcCallError'
  }
}

export class StarlinkCollector {
  private target = ''
  private client: grpc.Client | null = null
  private serializeRequest: Serializer | null = null
  private deserializeResponse: Deserializer | null = null
  private statusField = 'get_status'
  private historyField = 'get_history'
  private obstructionMapField = 'get_obstruction_map'
  private locationField = 'get_location'
  private pingHostField: string | null = null

  // Reflection state for the debug panel: a live client only exists once
  // discovery resolved the dish's descriptor, so it doubles as the health flag.
  descriptor(): { reflectionOk: boolean; resolvedMethod: string | null } {
    return {
      reflectionOk: this.client !== null,
      resolvedMethod: this.client ? `/SpaceX.API.Device.Device/Handle · ${this.statusField}` : null
    }
  }

  async collect(settings: Settings, now = new Date()): Promise<Sample> {
    const target = `${settings.dishHost}:${settings.grpcPort}`
    if (target !== this.target || !this.client) await this.connect(target)
    if (!this.client) throw new Error('Starlink gRPC client is unavailable')

    const status = await this.callHandle({ [this.statusField]: {} })
    const history = await this.callHandle({ [this.historyField]: {} }).catch((error: unknown) => ({
      history_error: error instanceof Error ? error.message : String(error)
    }))
    return normalizeTelemetry(status, history, now)
  }

  async getObstructionMap(settings: Settings): Promise<unknown> {
    const target = `${settings.dishHost}:${settings.grpcPort}`
    if (target !== this.target || !this.client) await this.connect(target)
    return this.callHandle({ [this.obstructionMapField]: {} })
  }

  async getLocation(settings: Settings): Promise<unknown> {
    const target = `${settings.dishHost}:${settings.grpcPort}`
    if (target !== this.target || !this.client) await this.connect(target)
    return this.callHandle({ [this.locationField]: {} })
  }

  async pingHost(settings: Settings, address: string): Promise<unknown> {
    const target = `${settings.dishHost}:${settings.grpcPort}`
    if (target !== this.target || !this.client) await this.connect(target)
    if (!this.pingHostField) throw new Error('This dish firmware does not expose a ping_host request')
    return this.callHandle({ [this.pingHostField]: { address } })
  }

  reset(): void {
    this.client?.close()
    this.client = null
    this.serializeRequest = null
    this.deserializeResponse = null
    this.target = ''
  }

  private async connect(target: string): Promise<void> {
    this.reset()
    const credentials = grpc.credentials.createInsecure()
    const reflection = new GrpcReflection(target, credentials, {
      'grpc.enable_retries': 0,
      'grpc.initial_reconnect_backoff_ms': 500,
      'grpc.max_reconnect_backoff_ms': 2_000
    })
    let descriptor
    try {
      descriptor = await withTimeout(
        reflection.getDescriptorBySymbol('SpaceX.API.Device.Device'),
        7_000,
        'Timed out discovering Starlink gRPC service'
      )
    } finally {
      // The reflection channel is only needed for discovery. Left open, each
      // failed reconnect attempt leaked a channel that kept retrying on its
      // 2 s backoff forever — one per poll while the dish was unreachable.
      closeReflectionChannel(reflection)
    }
    const root = descriptor.getProtobufJsRoot()
    const requestType = root.lookupType('SpaceX.API.Device.Request')
    const responseType = root.lookupType('SpaceX.API.Device.Response')
    this.statusField =
      Object.keys(requestType.fields).find((name) => /get.?status/i.test(name)) ?? 'get_status'
    this.historyField =
      Object.keys(requestType.fields).find((name) => /get.?history/i.test(name)) ?? 'get_history'
    this.obstructionMapField =
      Object.keys(requestType.fields).find((name) => /get.?obstruction.?map/i.test(name)) ??
      'get_obstruction_map'
    this.locationField =
      Object.keys(requestType.fields).find((name) => /get.?location/i.test(name)) ?? 'get_location'
    this.pingHostField = Object.keys(requestType.fields).find((name) => /ping.?host/i.test(name)) ?? null
    this.serializeRequest = (value: unknown): Buffer =>
      Buffer.from(requestType.encode(requestType.fromObject(value as Record<string, unknown>)).finish())
    this.deserializeResponse = (value: Buffer): unknown =>
      responseType.toObject(responseType.decode(value), {
        longs: String,
        enums: String,
        bytes: String,
        defaults: false,
        arrays: true,
        objects: true,
        oneofs: true
      })
    this.client = new grpc.Client(target, credentials, {
      'grpc.enable_retries': 0
    })
    this.target = target
  }

  private callHandle(request: unknown): Promise<unknown> {
    if (!this.client || !this.serializeRequest || !this.deserializeResponse) {
      return Promise.reject(new Error('Starlink gRPC serializers are unavailable'))
    }
    return new Promise((resolve, reject) => {
      this.client!.makeUnaryRequest(
        '/SpaceX.API.Device.Device/Handle',
        this.serializeRequest!,
        this.deserializeResponse!,
        request,
        new grpc.Metadata(),
        { deadline: Date.now() + 7_000 },
        (error: grpc.ServiceError | null, response: unknown) => {
          if (error) reject(new GrpcCallError(error.details || error.message, error.code ?? null))
          else resolve(response)
        }
      )
    })
  }
}

// GrpcReflection keeps its underlying grpc.Client private and exposes no
// close method, so reach into the instance to shut the channel down.
function closeReflectionChannel(reflection: GrpcReflection): void {
  const client = (reflection as unknown as { client?: { close?: () => void } }).client
  client?.close?.()
}

function withTimeout<T>(promise: Promise<T>, milliseconds: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(message)), milliseconds)
    promise.then(
      (value) => {
        clearTimeout(timeout)
        resolve(value)
      },
      (error) => {
        clearTimeout(timeout)
        reject(error)
      }
    )
  })
}
