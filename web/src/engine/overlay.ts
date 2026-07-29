import { BAND_HEX } from '../lib/resistor'
import type { Part, StabilizedDetection } from '../lib/types'
import { detectionStatus } from './checklist'

const STATUS_HEX = { green: '#00d4aa', yellow: '#ffb020', red: '#ff5252' } as const

export function drawOverlay(
  ctx: CanvasRenderingContext2D,
  dets: StabilizedDetection[],
  parts: Part[],
): void {
  for (const det of dets) {
    const color = STATUS_HEX[detectionStatus(det, parts)]
    const w = det.x2 - det.x1
    const h = det.y2 - det.y1

    ctx.strokeStyle = color
    ctx.lineWidth = 3
    ctx.strokeRect(det.x1, det.y1, w, h)

    const rawLabel = det.stableValue ?? 'reading…'
    const label = det.stableValue && (det.comp_type === 'led' || det.comp_type === 'button')
      ? `${det.stableValue} ${det.comp_type}` : rawLabel
    ctx.font = 'bold 18px Inter Variable, system-ui, sans-serif'
    const textW = ctx.measureText(label).width
    const bands = det.stableBands ?? []
    const bandsW = bands.length > 0 ? bands.length * 17 + 8 : 0
    const chipW = textW + bandsW + 16
    const chipH = 28
    const chipY = Math.max(0, det.y1 - chipH - 6)

    ctx.fillStyle = 'rgba(11, 15, 29, 0.82)'
    ctx.beginPath()
    ctx.roundRect(det.x1, chipY, chipW, chipH, 6)
    ctx.fill()

    ctx.fillStyle = color
    ctx.fillText(label, det.x1 + 8, chipY + 20)

    let bx = det.x1 + 8 + textW + 8
    for (const b of bands) {
      ctx.fillStyle = BAND_HEX[b] ?? '#888'
      ctx.fillRect(bx, chipY + 6, 14, 16)
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 1
      ctx.strokeRect(bx, chipY + 6, 14, 16)
      bx += 17
    }
  }
}
