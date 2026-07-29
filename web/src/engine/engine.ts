import type { Detection, Part, StabilizedDetection } from '../lib/types'
import { allMatched, emptyChecklist, matchDetections, type Checklist } from './checklist'
import { drawOverlay } from './overlay'
import { SimpleTracker } from './tracker'
import { ValueStabilizer } from './stabilizer'

const INFER_INTERVAL_MS = 150 // matches old INFER_EVERY_N=5 at ~30fps ticks
const INFER_WIDTH = 640
const JPEG_QUALITY = 0.65
const WS_RETRY_MS = 2000
const WS_TIMEOUT_MS = 10000

export type EngineStatus = 'starting' | 'live' | 'http-fallback' | 'camera-error'

export interface EngineEvents {
  onChecklist(checklist: Checklist, allDone: boolean): void
  onStatus(status: EngineStatus, detail?: string): void
}

export class InferenceEngine {
  private parts: Part[]
  private events: EngineEvents
  private tracker = new SimpleTracker(0.3, 10)
  private stabilizer = new ValueStabilizer(5, 3)
  private checklist: Checklist
  private ws: WebSocket | null = null
  private running = false
  private inferring = false
  private lastStabilized: StabilizedDetection[] = []
  private stream: MediaStream | null = null
  private video: HTMLVideoElement | null = null
  private canvas: HTMLCanvasElement | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private scratch = document.createElement('canvas')

  constructor(parts: Part[], events: EngineEvents) {
    this.parts = parts
    this.events = events
    this.checklist = emptyChecklist(parts)
  }

  async start(
    video: HTMLVideoElement,
    canvas: HTMLCanvasElement,
    deviceId?: string,
  ): Promise<void> {
    this.video = video
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')!
    this.running = true
    this.events.onStatus('starting')
    this.emitChecklist()

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1600 },
          height: { ideal: 1200 },
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        },
      })
    } catch (err) {
      this.events.onStatus('camera-error', (err as Error).message)
      return
    }
    if (!this.running) {
      // stop() raced with getUserMedia
      this.stream.getTracks().forEach(t => t.stop())
      return
    }
    video.srcObject = this.stream
    await video.play()
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    this.connectWs()
    this.renderLoop()
    this.inferTick()
  }

  stop(): void {
    this.running = false
    this.stream?.getTracks().forEach(t => t.stop())
    this.stream = null
    if (this.ws) {
      this.ws.onclose = null
      this.ws.close()
      this.ws = null
    }
  }

  uncheck(partId: string): void {
    this.checklist = {
      ...this.checklist,
      [partId]: { status: 'pending', trackId: null, value: null, bands: [] },
    }
    this.emitChecklist()
  }

  manualCheck(partId: string): void {
    const entry = this.checklist[partId]
    if (!entry || entry.status === 'matched') return
    const part = this.parts.find(p => p.id === partId)
    this.checklist = {
      ...this.checklist,
      [partId]: {
        status: 'matched',
        trackId: null,
        value: part?.value ?? null,
        bands: [],
      },
    }
    this.emitChecklist()
  }

  private emitChecklist(): void {
    this.events.onChecklist(this.checklist, allMatched(this.checklist))
  }

  private connectWs(): void {
    if (!this.running) return
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = new WebSocket(`${proto}//${location.host}/ws/infer`)
    ws.binaryType = 'arraybuffer'
    ws.onopen = () => this.events.onStatus('live')
    ws.onclose = () => {
      this.ws = null
      if (this.running) {
        this.events.onStatus('http-fallback')
        setTimeout(() => this.connectWs(), WS_RETRY_MS)
      }
    }
    this.ws = ws
  }

  private renderLoop(): void {
    if (!this.running || !this.ctx || !this.video) return
    this.ctx.drawImage(this.video, 0, 0)
    drawOverlay(this.ctx, this.lastStabilized, this.parts)
    requestAnimationFrame(() => this.renderLoop())
  }

  private inferTick(): void {
    if (!this.running) return
    if (!this.inferring) {
      this.inferring = true
      this.runInference()
        .catch(err => console.error('inference error:', err))
        .finally(() => {
          this.inferring = false
        })
    }
    setTimeout(() => this.inferTick(), INFER_INTERVAL_MS)
  }

  private captureBlob(): Promise<Blob | null> {
    const video = this.video!
    const scale = INFER_WIDTH / video.videoWidth
    this.scratch.width = INFER_WIDTH
    this.scratch.height = Math.round(video.videoHeight * scale)
    this.scratch.getContext('2d')!.drawImage(video, 0, 0, this.scratch.width, this.scratch.height)
    return new Promise(resolve => this.scratch.toBlob(resolve, 'image/jpeg', JPEG_QUALITY))
  }

  private async runInference(): Promise<void> {
    if (!this.video || this.video.videoWidth === 0) return
    const blob = await this.captureBlob()
    if (!blob) return
    const parts =
      this.ws && this.ws.readyState === WebSocket.OPEN
        ? await this.inferWs(blob)
        : await this.inferHttp(blob)
    if (this.running) this.processDetections(parts)
  }

  private async inferWs(blob: Blob): Promise<Detection[]> {
    const buffer = await blob.arrayBuffer()
    const ws = this.ws!
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        ws.onmessage = null
        reject(new Error('WebSocket inference timeout'))
      }, WS_TIMEOUT_MS)
      ws.onmessage = event => {
        clearTimeout(timeout)
        ws.onmessage = null
        const data = JSON.parse(event.data as string)
        resolve((data.parts ?? []) as Detection[])
      }
      ws.send(buffer)
    })
  }

  private async inferHttp(blob: Blob): Promise<Detection[]> {
    const frame = await blobToDataUrl(blob)
    const res = await fetch('/infer/full', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ frame }),
    })
    const data = await res.json()
    return (data.parts ?? []) as Detection[]
  }

  private processDetections(raw: Detection[]): void {
    const canvas = this.canvas!
    const scaleX = canvas.width / INFER_WIDTH
    const scaleY = canvas.height / (this.scratch.height || 1)
    const scaled = raw.map(p => ({
      ...p,
      x1: Math.round(p.x1 * scaleX),
      y1: Math.round(p.y1 * scaleY),
      x2: Math.round(p.x2 * scaleX),
      y2: Math.round(p.y2 * scaleY),
    }))
    const tracked = this.tracker.update(scaled)
    this.lastStabilized = this.stabilizer.observe(tracked)
    const { next, changed } = matchDetections(this.parts, this.checklist, this.lastStabilized)
    if (changed) {
      this.checklist = next
      this.emitChecklist()
    }
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}
