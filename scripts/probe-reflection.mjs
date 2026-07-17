import * as grpc from '@grpc/grpc-js'
import { GrpcReflection } from 'grpc-js-reflection-client'

const host = process.argv[2] ?? '192.168.100.1:9200'
const mode = ['history', 'obstruction'].includes(process.argv[3]) ? process.argv[3] : 'status'
const reflection = new GrpcReflection(host, grpc.credentials.createInsecure())

try {
  const descriptor = await reflection.getDescriptorBySymbol('SpaceX.API.Device.Device')
  const root = descriptor.getProtobufJsRoot()
  const requestType = root.lookupType('SpaceX.API.Device.Request')
  const responseType = root.lookupType('SpaceX.API.Device.Response')
  const requestField = Object.keys(requestType.fields).find((name) =>
    mode === 'history'
      ? /get.?history/i.test(name)
      : mode === 'obstruction'
        ? /get.?obstruction.?map/i.test(name)
        : /get.?status/i.test(name)
  )
  if (!requestField) throw new Error(`get_${mode} request field was not discovered`)
  const client = new grpc.Client(host, grpc.credentials.createInsecure())
  const response = await new Promise((resolve, reject) => {
    client.makeUnaryRequest(
      '/SpaceX.API.Device.Device/Handle',
      (value) => Buffer.from(requestType.encode(requestType.fromObject(value)).finish()),
      (value) => responseType.toObject(responseType.decode(value), { enums: String, longs: Number, arrays: true, objects: true }),
      { [requestField]: {} },
      { deadline: Date.now() + 7000 },
      (error, value) => error ? reject(error) : resolve(value)
    )
  })
  client.close()
  console.log(JSON.stringify(response, null, 2))
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
