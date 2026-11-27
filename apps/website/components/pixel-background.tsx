"use client"

import { useEffect, useRef } from "react"

// Big chunky squares — roughly double an average character width (~14px at 16px font)
const CELL_SIZE = 28
const BASE_GRAY_MIN = 244
const BASE_GRAY_RANGE = 10
const BASE_WHITE_TWEEN = 0.28
const AMBIENT_SCATTER_FRAME_INTERVAL = 12
const AMBIENT_SCATTER_RATIO = 0.04
const BASE_RECOVERY_LERP = 0.012
const GRID_LERP = 0.028
const HOVER_RADIUS = 210
// Keep these spring constants unchanged to preserve hover feel.
const HOVER_SPRING_STIFFNESS = 0.035
const HOVER_SPRING_DAMPING = 0.85
const HOVER_DARKEN_BASE = 0.07
const HOVER_DARKEN_VARIATION = 0.08
const HOVER_TARGET_LERP_BASE = 0.12
const HOVER_TARGET_LERP_GAIN = 0.22

function tweenTowardWhite(gray: number) {
  // Shift every sampled shade toward white by the same ratio to keep the scattered pattern.
  return gray + (255 - gray) * BASE_WHITE_TWEEN
}

export function PixelBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const mouseRef = useRef({ x: -9999, y: -9999 })
  const rafRef = useRef<number>(0)
  const gridRef = useRef<Float32Array | null>(null)
  const targetGridRef = useRef<Float32Array | null>(null)
  const baseTargetGridRef = useRef<Float32Array | null>(null)
  const hoverGridRef = useRef<Float32Array | null>(null)
  const hoverVelocityRef = useRef<Float32Array | null>(null)
  const colsRef = useRef(0)
  const rowsRef = useRef(0)
  const tickRef = useRef(0)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const ctx = canvas.getContext("2d", { alpha: false })
    if (!ctx) return

    const resize = () => {
      const dpr = window.devicePixelRatio || 1
      const w = window.innerWidth
      const h = window.innerHeight
      canvas.width = w * dpr
      canvas.height = h * dpr
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      const cols = Math.ceil(w / CELL_SIZE) + 1
      const rows = Math.ceil(h / CELL_SIZE) + 1
      colsRef.current = cols
      rowsRef.current = rows

      const size = cols * rows
      // Initialize grid with near-white grays for a subtler texture.
      const grid = new Float32Array(size)
      const targets = new Float32Array(size)
      const baseTargets = new Float32Array(size)
      const hover = new Float32Array(size)
      const hoverVelocity = new Float32Array(size)
      for (let i = 0; i < size; i++) {
        const val = tweenTowardWhite(BASE_GRAY_MIN + Math.random() * BASE_GRAY_RANGE)
        grid[i] = val
        targets[i] = val
        baseTargets[i] = val
      }
      gridRef.current = grid
      targetGridRef.current = targets
      baseTargetGridRef.current = baseTargets
      hoverGridRef.current = hover
      hoverVelocityRef.current = hoverVelocity
    }

    resize()
    window.addEventListener("resize", resize)

    const handleMouseMove = (e: MouseEvent) => {
      mouseRef.current = { x: e.clientX, y: e.clientY }
    }
    const handleMouseLeave = () => {
      mouseRef.current = { x: -9999, y: -9999 }
    }
    window.addEventListener("mousemove", handleMouseMove)
    window.addEventListener("mouseleave", handleMouseLeave)

    const animate = () => {
      const w = window.innerWidth
      const h = window.innerHeight
      const cols = colsRef.current
      const rows = rowsRef.current
      const grid = gridRef.current
      const targets = targetGridRef.current
      const mouse = mouseRef.current
      const hover = hoverGridRef.current
      const hoverVelocity = hoverVelocityRef.current

      if (!grid || !targets || !hover || !hoverVelocity) {
        rafRef.current = requestAnimationFrame(animate)
        return
      }

      tickRef.current++

      const baseTargets = baseTargetGridRef.current
      if (!baseTargets) {
        rafRef.current = requestAnimationFrame(animate)
        return
      }

      // Every 12 frames, randomly scatter ~4% of cells to new near-white targets
      // Slightly faster ambient shimmer so the background feels more alive.
      if (tickRef.current % AMBIENT_SCATTER_FRAME_INTERVAL === 0) {
        const count = Math.max(1, Math.floor(cols * rows * AMBIENT_SCATTER_RATIO))
        for (let n = 0; n < count; n++) {
          const idx = Math.floor(Math.random() * cols * rows)
          const newBase = tweenTowardWhite(BASE_GRAY_MIN + Math.random() * BASE_GRAY_RANGE)
          baseTargets[idx] = newBase
          targets[idx] = newBase
        }
      }

      // Recover targets toward base values (fade back after hover)
      for (let i = 0; i < cols * rows; i++) {
        targets[i] += (baseTargets[i] - targets[i]) * BASE_RECOVERY_LERP
      }

      // Smooth lerp of actual grid toward targets, slightly faster for better visibility.
      for (let i = 0; i < cols * rows; i++) {
        grid[i] += (targets[i] - grid[i]) * GRID_LERP
      }

      // Spring hover: each cell eases toward/away from darkening with inertia.
      // This avoids an instantaneous response when the mouse moves.
      const hasMouse = mouse.x > -1000
      const radiusSq = HOVER_RADIUS * HOVER_RADIUS
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const idx = row * cols + col

          let desired = 0
          if (hasMouse) {
            const cx = col * CELL_SIZE + CELL_SIZE / 2
            const cy = row * CELL_SIZE + CELL_SIZE / 2
            const dx = cx - mouse.x
            const dy = cy - mouse.y
            const distSq = dx * dx + dy * dy

            if (distSq < radiusSq) {
              const proximity = 1 - Math.sqrt(distSq) / HOVER_RADIUS
              desired = proximity * proximity
            }
          }

          let velocity = hoverVelocity[idx]
          const current = hover[idx]
          velocity += (desired - current) * HOVER_SPRING_STIFFNESS
          velocity *= HOVER_SPRING_DAMPING
          const next = Math.max(0, Math.min(1, current + velocity))
          hoverVelocity[idx] = velocity
          hover[idx] = next

          if (next > 0.001) {
            // Stable per-cell variation (0..1) so neighboring cells darken by different percentages.
            const variation = ((idx * 37) % 100) / 100
            const darkenPct = (HOVER_DARKEN_BASE + variation * HOVER_DARKEN_VARIATION) * next // ~7%-15% at max spring value
            const darkTarget = baseTargets[idx] * (1 - darkenPct)
            targets[idx] += (darkTarget - targets[idx]) * (HOVER_TARGET_LERP_BASE + next * HOVER_TARGET_LERP_GAIN)
          }
        }
      }

      // Draw
      ctx.fillStyle = "#fff"
      ctx.fillRect(0, 0, w, h)

      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const idx = row * cols + col
          const val = Math.round(grid[idx])
          const x = col * CELL_SIZE
          const y = row * CELL_SIZE

          ctx.fillStyle = `rgb(${val},${val},${val})`
          ctx.fillRect(x, y, CELL_SIZE, CELL_SIZE)
        }
      }

      rafRef.current = requestAnimationFrame(animate)
    }

    rafRef.current = requestAnimationFrame(animate)

    return () => {
      cancelAnimationFrame(rafRef.current)
      window.removeEventListener("resize", resize)
      window.removeEventListener("mousemove", handleMouseMove)
      window.removeEventListener("mouseleave", handleMouseLeave)
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      className="fixed inset-0 z-0"
      aria-hidden="true"
    />
  )
}
