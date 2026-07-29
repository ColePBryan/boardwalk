import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { BAND_HEX } from '../../lib/resistor'
import { COLOR_MODES, INFER_WIDTH, type InferenceResult } from './types'

export interface CameraPanelHandle {
  captureFullRes(): string | null
  captureSmall(): string | null
}

interface Props {
  frozen: boolean
  frozenFrame: string | null
  colorMode: string
  inference: InferenceResult | null
  onError(msg: string): void
}

const CameraPanel = forwardRef<CameraPanelHandle, Props>(function CameraPanel(
  { frozen, frozenFrame, colorMode, inference, onError },
  ref,
) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  // Mirror props into refs so the rAF loop reads current values without re-subscribing.
  const state = useRef({ frozen, frozenFrame, colorMode, inference })
  state.current = { frozen, frozenFrame, colorMode, inference }

  useImperativeHandle(ref, () => ({
    captureFullRes() {
      const video = videoRef.current
      if (!video || video.videoWidth === 0) return null
      const tmp = document.createElement('canvas')
      tmp.width = video.videoWidth
      tmp.height = video.videoHeight
      tmp.getContext('2d')!.drawImage(video, 0, 0)
      return tmp.toDataURL('image/jpeg', 0.92)
    },
    captureSmall() {
      const video = videoRef.current
      if (!video || video.videoWidth === 0) return null
      const tmp = document.createElement('canvas')
      const scale = INFER_WIDTH / video.videoWidth
      tmp.width = INFER_WIDTH
      tmp.height = Math.round(video.videoHeight * scale)
      tmp.getContext('2d')!.drawImage(video, 0, 0, tmp.width, tmp.height)
      return tmp.toDataURL('image/jpeg', 0.85)
    },
  }))

  useEffect(() => {
    let stream: MediaStream | null = null
    let raf = 0
    let cancelled = false
    const frozenImg = new Image()
    let frozenSrcLoaded = ''

    async function run() {
      const video = videoRef.current!
      const canvas = canvasRef.current!
      const ctx = canvas.getContext('2d')!
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1600 }, height: { ideal: 1200 } },
        })
      } catch (err) {
        onError('Camera error: ' + (err as Error).message)
        return
      }
      if (cancelled) {
        stream.getTracks().forEach(t => t.stop())
        return
      }
      video.srcObject = stream
      await video.play()
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight

      const draw = () => {
        if (cancelled) return
        const s = state.current
        const filter = COLOR_MODES[s.colorMode]?.filter ?? 'none'
        if (!s.frozen) {
          ctx.filter = filter
          ctx.drawImage(video, 0, 0)
          ctx.filter = 'none'
        } else if (s.frozenFrame) {
          if (frozenSrcLoaded !== s.frozenFrame) {
            frozenSrcLoaded = s.frozenFrame
            frozenImg.src = s.frozenFrame
          }
          if (frozenImg.complete && frozenImg.naturalWidth > 0) {
            ctx.filter = filter
            ctx.drawImage(frozenImg, 0, 0, canvas.width, canvas.height)
            ctx.filter = 'none'
            if (s.inference) drawInference(ctx, canvas, video, s.inference)
          }
        }
        raf = requestAnimationFrame(draw)
      }
      draw()
    }

    void run()
    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach(t => t.stop())
    }
  }, [onError])

  return (
    <div className="overflow-hidden rounded-card border border-line bg-black">
      <video ref={videoRef} autoPlay playsInline className="hidden" />
      <canvas ref={canvasRef} className="block w-full" />
    </div>
  )
})

function drawInference(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  video: HTMLVideoElement,
  result: InferenceResult,
) {
  const scaleX = canvas.width / INFER_WIDTH
  const scaleY = canvas.height / Math.round(video.videoHeight * (INFER_WIDTH / video.videoWidth))

  const b = result.body
  ctx.strokeStyle = '#00d4aa'
  ctx.lineWidth = 3
  ctx.strokeRect(b.x1 * scaleX, b.y1 * scaleY, (b.x2 - b.x1) * scaleX, (b.y2 - b.y1) * scaleY)

  const raw = result.inferred_colors ?? []
  const corrected = result.corrected_colors ?? []
  const boxes = result.band_boxes ?? []
  for (let i = 0; i < boxes.length; i++) {
    const band = boxes[i]
    const rawColor = BAND_HEX[band.class] ?? '#888'
    ctx.strokeStyle = rawColor
    ctx.lineWidth = 2
    ctx.strokeRect(band.x1 * scaleX, band.y1 * scaleY, (band.x2 - band.x1) * scaleX, (band.y2 - band.y1) * scaleY)
    const x = band.x1 * scaleX
    const y = (band.y1 - 4) * scaleY
    ctx.font = 'bold 13px Inter Variable, system-ui, sans-serif'
    ctx.fillStyle = rawColor
    ctx.fillText(band.class, x, y)
    if (i < corrected.length && corrected[i] !== raw[i]) {
      ctx.fillStyle = BAND_HEX[corrected[i]] ?? '#fff'
      ctx.fillText('→' + corrected[i], x, y + 16)
    }
  }
}

export default CameraPanel
