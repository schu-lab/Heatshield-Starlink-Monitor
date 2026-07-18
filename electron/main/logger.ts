import log from 'electron-log/main'

log.initialize({ spyRendererConsole: true })
log.transports.file.maxSize = 5 * 1024 * 1024
log.errorHandler.startCatching({ showDialog: false })

export const logger = log

