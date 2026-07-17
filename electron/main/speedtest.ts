import { randomBytes } from 'node:crypto'
import { computeMbps, summarizeLatency, windowedMbps } from '../../shared/speedtest'
import type { SpeedTestProgress, SpeedTestResult } from '../../shared/types'

const SERVER = 'Cloudflare'
const BASE_URL = 'https://speed.cloudflare.com'
const LATENCY_SAMPLES = 6
const DOWNLOAD_SECONDS = 8
const UPLOAD_SECONDS = 6
// Cloudflare's WAF rejects very large single requests (403), so both
// directions transfer moderate chunks in a loop until the time budget ends.
const DOWNLOAD_CHUNK_BYTES = 25_000_000
const UPLOAD_CHUNK_BYTES = 4_000_000
const OVERALL_TIMEOUT_MS = 45_000
const PROGRESS_INTERVAL_MS = 200

// Phase weights for the single 0-100 progress bar.
const LATENCY_SPAN: [number, number] = [0, 12]
const DOWNLOAD_SPAN: [number, number] = [12, 62]
const UPLOAD_SPAN: [number, number] = [62, 100]

type ProgressCallback = (progress: SpeedTestProgress) => void

export class SpeedTestEngine {
  private master: AbortController | null = null
  private settled: Promise<unknown> = Promise.resolve()

  isRunning(): boolean {
    return this.master !== null
  }

  cancel(): void {
    this.master?.abort(new Error('Speed test canceled'))
  }

  async run(onProgress: ProgressCallback): Promise<SpeedTestResult> {
    // A new request supersedes a run that is still winding down — e.g. one
    // canceled by a closing modal moments before this one was started.
    while (this.master) {
      this.cancel()
      await this.settled.catch(() => undefined)
    }
    this.master = new AbortController()
    let release!: () => void
    this.settled = new Promise<void>((resolve) => {
      release = resolve
    })
    const timeout = setTimeout(() => this.master?.abort(new Error('Speed test timed out')), OVERALL_TIMEOUT_MS)

    const state: SpeedTestProgress = {
      phase: 'latency',
      progressPct: 0,
      currentMbps: null,
      latencyMs: null,
      jitterMs: null,
      downloadMbps: null,
      uploadMbps: null,
      error: null
    }
    const emit = (partial: Partial<SpeedTestProgress>): void => {
      Object.assign(state, partial)
      onProgress({ ...state })
    }

    try {
      const { latencyMs, jitterMs } = await this.measureLatency(emit)
      emit({ latencyMs, jitterMs })

      emit({ phase: 'download', currentMbps: null, progressPct: DOWNLOAD_SPAN[0] })
      const downloadMbps = await this.measureDownload(emit)
      emit({ downloadMbps, currentMbps: null, progressPct: UPLOAD_SPAN[0], phase: 'upload' })

      const uploadMbps = await this.measureUpload(emit)
      emit({ uploadMbps, currentMbps: null, progressPct: 100, phase: 'done' })

      return {
        timestamp: new Date().toISOString(),
        downloadMbps,
        uploadMbps,
        latencyMs,
        jitterMs,
        server: SERVER,
        error: null
      }
    } catch (error) {
      const message = describeError(error, this.master.signal)
      emit({ phase: 'error', error: message })
      return {
        timestamp: new Date().toISOString(),
        downloadMbps: state.downloadMbps,
        uploadMbps: state.uploadMbps,
        latencyMs: state.latencyMs,
        jitterMs: state.jitterMs,
        server: SERVER,
        error: message
      }
    } finally {
      clearTimeout(timeout)
      this.master = null
      release()
    }
  }

  private signal(): AbortSignal {
    if (!this.master) throw new Error('Speed test is not running')
    return this.master.signal
  }

  private async measureLatency(emit: (partial: Partial<SpeedTestProgress>) => void): Promise<{
    latencyMs: number | null
    jitterMs: number | null
  }> {
    const samples: number[] = []
    for (let index = 0; index < LATENCY_SAMPLES; index += 1) {
      const started = performance.now()
      const response = await fetch(`${BASE_URL}/__down?bytes=0`, {
        signal: this.signal(),
        cache: 'no-store'
      })
      await response.arrayBuffer()
      samples.push(performance.now() - started)
      const summary = summarizeLatency(samples)
      emit({
        phase: 'latency',
        latencyMs: summary.latencyMs,
        jitterMs: summary.jitterMs,
        progressPct: spanProgress(LATENCY_SPAN, (index + 1) / LATENCY_SAMPLES)
      })
    }
    return summarizeLatency(samples)
  }

  private async measureDownload(emit: (partial: Partial<SpeedTestProgress>) => void): Promise<number | null> {
    const budgetMs = DOWNLOAD_SECONDS * 1000
    const started = performance.now()
    const deadline = started + budgetMs
    let totalBytes = 0
    let lastEmit = 0
    const window: Array<{ atMs: number; totalBytes: number }> = [{ atMs: started, totalBytes: 0 }]

    while (deadline - performance.now() > 300) {
      const request = new AbortController()
      const onMasterAbort = (): void => request.abort(this.master?.signal.reason)
      this.signal().addEventListener('abort', onMasterAbort, { once: true })
      let timeCapped = false
      const cap = setTimeout(() => {
        timeCapped = true
        request.abort(new Error('download budget reached'))
      }, deadline - performance.now())

      try {
        const response = await fetch(`${BASE_URL}/__down?bytes=${DOWNLOAD_CHUNK_BYTES}`, {
          signal: request.signal,
          cache: 'no-store'
        })
        if (!response.ok || !response.body) throw new Error(`Download request failed (${response.status})`)
        const reader = response.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          totalBytes += value?.byteLength ?? 0
          const now = performance.now()
          window.push({ atMs: now, totalBytes })
          if (now - lastEmit >= PROGRESS_INTERVAL_MS) {
            lastEmit = now
            emit({
              phase: 'download',
              currentMbps: windowedMbps(window),
              progressPct: spanProgress(DOWNLOAD_SPAN, (now - started) / budgetMs)
            })
          }
        }
      } catch (error) {
        if (!timeCapped) throw error
        break
      } finally {
        clearTimeout(cap)
        this.master?.signal.removeEventListener('abort', onMasterAbort)
      }
    }
    if (this.signal().aborted) throw this.signal().reason
    return computeMbps(totalBytes, performance.now() - started)
  }

  private async measureUpload(emit: (partial: Partial<SpeedTestProgress>) => void): Promise<number | null> {
    const chunk = randomBytes(UPLOAD_CHUNK_BYTES)
    const budgetMs = UPLOAD_SECONDS * 1000
    const started = performance.now()
    let totalBytes = 0
    const window: Array<{ atMs: number; totalBytes: number }> = [{ atMs: started, totalBytes: 0 }]
    while (performance.now() - started < budgetMs) {
      const response = await fetch(`${BASE_URL}/__up`, {
        method: 'POST',
        body: chunk,
        signal: this.signal(),
        cache: 'no-store'
      })
      await response.arrayBuffer()
      if (!response.ok) throw new Error(`Upload request failed (${response.status})`)
      totalBytes += chunk.byteLength
      const now = performance.now()
      window.push({ atMs: now, totalBytes })
      emit({
        phase: 'upload',
        currentMbps: windowedMbps(window, 3_000),
        progressPct: spanProgress(UPLOAD_SPAN, (now - started) / budgetMs)
      })
    }
    return computeMbps(totalBytes, performance.now() - started)
  }
}

function spanProgress([from, to]: [number, number], fraction: number): number {
  const clamped = Math.max(0, Math.min(1, fraction))
  return Math.round((from + (to - from) * clamped) * 10) / 10
}

function describeError(error: unknown, signal: AbortSignal): string {
  if (signal.aborted && signal.reason instanceof Error) return signal.reason.message
  if (error instanceof Error && error.name === 'AbortError') return 'Speed test canceled'
  return error instanceof Error ? error.message : String(error)
}
