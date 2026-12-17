import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react'

// ---------------------------------------------------------------------------
// Imperative VFX event bus (shared across all Magna games)
// ---------------------------------------------------------------------------

export type BurstOptions = {
  x?: number
  y?: number
  colors?: string[]
  count?: number
  spread?: number
  speed?: number
  shape?: 'spark' | 'diamond' | 'circle'
}

export type ConfettiOptions = {
  colors?: string[]
  count?: number
}

export type ShockwaveOptions = {
  x?: number
  y?: number
  color?: string
  maxRadius?: number
}

type FxEvent =
  | { type: 'burst'; opts: BurstOptions }
  | { type: 'confetti'; opts: ConfettiOptions }
  | { type: 'shockwave'; opts: ShockwaveOptions }

type FxListener = (ev: FxEvent) => void

const listeners = new Set<FxListener>()

function emit(ev: FxEvent) {
  for (const fn of listeners) {
    try {
      fn(ev)
    } catch {
      // Ignore listener errors
    }
  }
}

export function emitBurst(opts: BurstOptions = {}) {
  emit({ type: 'burst', opts })
}

export function emitConfetti(opts: ConfettiOptions = {}) {
  emit({ type: 'confetti', opts })
}

export function emitShockwave(opts: ShockwaveOptions = {}) {
  emit({ type: 'shockwave', opts })
}

export function burstFromElement(el: Element | null | undefined, opts: Omit<BurstOptions, 'x' | 'y'> = {}) {
  if (!el || typeof window === 'undefined') {
    emitBurst(opts)
    return
  }
  const rect = el.getBoundingClientRect()
  emitBurst({
    ...opts,
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  })
}

function reducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

// ---------------------------------------------------------------------------
// Global lightweight Canvas 2D VFX overlay (0% CPU when idle)
// ---------------------------------------------------------------------------

type Particle = {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  color: string
  alpha: number
  life: number
  maxLife: number
  gravity: number
  drag: number
  rot: number
  vrot: number
  kind: 'spark' | 'diamond' | 'circle' | 'ribbon'
}

type Wave = {
  x: number
  y: number
  radius: number
  maxRadius: number
  color: string
  life: number
  maxLife: number
}

const DEFAULT_GOLD = ['#FDEAA0', '#F8D67B', '#E5B35A', '#D3A6FF', '#FFFFFF']
const DEFAULT_CONFETTI = ['#FDEAA0', '#F8D67B', '#D3A6FF', '#6EE7A8', '#76A9DB', '#FF8E88']

export function StageCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof window === 'undefined') return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const particles: Particle[] = []
    const waves: Wave[] = []
    let rafId: number | null = null
    let lastTime = 0

    const ensureSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const targetW = Math.max(1, Math.floor(window.innerWidth * dpr))
      const targetH = Math.max(1, Math.floor(window.innerHeight * dpr))
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    ensureSize()
    window.addEventListener('resize', ensureSize, { passive: true })

    const tick = (now: number) => {
      ensureSize()
      const dt = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 0.016
      lastTime = now

      const w = window.innerWidth
      const h = window.innerHeight
      ctx.clearRect(0, 0, w, h)

      // Expanding shockwaves
      for (let i = waves.length - 1; i >= 0; i--) {
        const wave = waves[i]
        wave.life += dt
        const p = wave.life / wave.maxLife
        if (p >= 1) {
          waves.splice(i, 1)
          continue
        }
        const eased = 1 - Math.pow(1 - p, 3)
        const r = wave.radius + (wave.maxRadius - wave.radius) * eased
        ctx.save()
        ctx.beginPath()
        ctx.arc(wave.x, wave.y, r, 0, Math.PI * 2)
        ctx.strokeStyle = wave.color
        ctx.globalAlpha = (1 - p) * 0.65
        ctx.lineWidth = Math.max(1.5, (1 - p) * 7)
        ctx.stroke()
        ctx.restore()
      }

      // Particles
      for (let i = particles.length - 1; i >= 0; i--) {
        const pt = particles[i]
        pt.life += dt
        if (pt.life >= pt.maxLife) {
          particles.splice(i, 1)
          continue
        }
        const dragFactor = Math.pow(pt.drag, dt * 60)
        pt.vx *= dragFactor
        pt.vy = pt.vy * dragFactor + pt.gravity * dt
        pt.x += pt.vx * dt
        pt.y += pt.vy * dt
        pt.rot += pt.vrot * dt

        const p = pt.life / pt.maxLife
        const alpha = pt.alpha * (p < 0.12 ? p / 0.12 : 1 - Math.pow((p - 0.12) / 0.88, 1.8))
        if (alpha <= 0.01) continue

        ctx.save()
        ctx.globalAlpha = Math.max(0, Math.min(1, alpha))
        ctx.translate(pt.x, pt.y)
        ctx.rotate(pt.rot)
        ctx.fillStyle = pt.color

        if (pt.kind === 'ribbon') {
          const flutter = Math.cos(pt.life * 11 + pt.rot)
          ctx.scale(1, Math.max(0.25, Math.abs(flutter)))
          ctx.fillRect(-pt.size * 0.7, -pt.size * 0.34, pt.size * 1.4, pt.size * 0.68)
        } else if (pt.kind === 'diamond') {
          const s = pt.size * (1 - p * 0.35)
          ctx.beginPath()
          ctx.moveTo(0, -s)
          ctx.lineTo(s * 0.72, 0)
          ctx.lineTo(0, s)
          ctx.lineTo(-s * 0.72, 0)
          ctx.closePath()
          ctx.fill()
        } else if (pt.kind === 'spark') {
          const len = pt.size * (1.8 - p * 0.8)
          const thick = Math.max(1.4, pt.size * 0.32)
          ctx.fillRect(-len * 0.5, -thick * 0.5, len, thick)
        } else {
          ctx.beginPath()
          ctx.arc(0, 0, pt.size * (1 - p * 0.4), 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      }

      if (particles.length > 0 || waves.length > 0) {
        rafId = window.requestAnimationFrame(tick)
      } else {
        rafId = null
        lastTime = 0
      }
    }

    const wake = () => {
      if (rafId === null) {
        lastTime = 0
        rafId = window.requestAnimationFrame(tick)
      }
    }

    const onEvent: FxListener = (ev) => {
      if (reducedMotion()) return
      const w = window.innerWidth
      const h = window.innerHeight

      if (ev.type === 'burst') {
        const {
          x = w / 2,
          y = h * 0.45,
          colors = DEFAULT_GOLD,
          count = 26,
          spread = Math.PI * 2,
          speed = 340,
          shape = 'diamond',
        } = ev.opts
        const baseAngle = -Math.PI / 2
        for (let i = 0; i < count; i++) {
          const angle = spread >= Math.PI * 2
            ? Math.random() * Math.PI * 2
            : baseAngle + (Math.random() - 0.5) * spread
          const mag = speed * (0.35 + Math.random() * 0.85)
          particles.push({
            x,
            y,
            vx: Math.cos(angle) * mag,
            vy: Math.sin(angle) * mag - 40,
            size: 3.5 + Math.random() * 5.5,
            color: colors[i % colors.length],
            alpha: 0.95,
            life: 0,
            maxLife: 0.55 + Math.random() * 0.5,
            gravity: 380,
            drag: 0.94,
            rot: angle,
            vrot: (Math.random() - 0.5) * 9,
            kind: shape,
          })
        }
        wake()
      } else if (ev.type === 'confetti') {
        const { colors = DEFAULT_CONFETTI, count = 90 } = ev.opts
        const half = Math.floor(count / 2)
        for (let i = 0; i < count; i++) {
          const fromLeft = i < half
          const originX = fromLeft ? w * 0.08 : w * 0.92
          const originY = h * 0.86
          const baseDir = fromLeft ? -Math.PI * 0.34 : -Math.PI * 0.66
          const angle = baseDir + (Math.random() - 0.5) * 0.72
          const mag = (520 + Math.random() * 540) * Math.min(1.25, Math.max(0.75, h / 780))
          particles.push({
            x: originX + (Math.random() - 0.5) * 32,
            y: originY + (Math.random() - 0.5) * 20,
            vx: Math.cos(angle) * mag,
            vy: Math.sin(angle) * mag,
            size: 6 + Math.random() * 6,
            color: colors[i % colors.length],
            alpha: 0.96,
            life: 0,
            maxLife: 1.7 + Math.random() * 1.1,
            gravity: 540,
            drag: 0.982,
            rot: Math.random() * Math.PI * 2,
            vrot: (Math.random() - 0.5) * 11,
            kind: 'ribbon',
          })
        }
        wake()
      } else if (ev.type === 'shockwave') {
        const {
          x = w / 2,
          y = h * 0.46,
          color = '#F8D67B',
          maxRadius = Math.min(w, h) * 0.42,
        } = ev.opts
        waves.push({
          x,
          y,
          radius: 18,
          maxRadius,
          color,
          life: 0,
          maxLife: 0.62,
        })
        wake()
      }
    }

    listeners.add(onEvent)
    return () => {
      listeners.delete(onEvent)
      window.removeEventListener('resize', ensureSize)
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [])

  return <canvas ref={canvasRef} className="fx-canvas" aria-hidden="true" />
}

// ---------------------------------------------------------------------------
// Persona-lite / Game Show diagonal slash phase transition stinger
// Always pointer-events: none and auto-unmounts after ~1.9s.
// ---------------------------------------------------------------------------

export type StingerSpec = {
  id: string
  eyebrow?: string
  title: string
  badge?: string
  portrait?: string | null
  accent?: 'gold' | 'violet' | 'mint' | 'crimson'
}

export function PhaseStinger({ spec, seconds = 1.9 }: { spec: StingerSpec | null; seconds?: number }) {
  const [visible, setVisible] = useState<StingerSpec | null>(null)
  const [lastId, setLastId] = useState<string | null>(null)
  // Decided during render, so the stinger is on screen in the same frame as the new phase.
  if (spec?.id && spec.id !== lastId) {
    setLastId(spec.id)
    if (!reducedMotion()) setVisible(spec)
  }
  const visibleId = visible?.id
  useEffect(() => {
    if (!visibleId) return
    const timer = window.setTimeout(() => {
      setVisible(cur => (cur?.id === visibleId ? null : cur))
    }, seconds * 1000 + 100)
    return () => window.clearTimeout(timer)
  }, [visibleId, seconds])

  if (!visible) return null

  return (
    <div
      key={visible.id}
      className={'fx-stinger fx-accent-' + (visible.accent ?? 'gold')}
      style={{ '--fx-stinger-dur': seconds + 's' } as CSSProperties}
      aria-hidden="true"
      onAnimationEnd={e => {
        if (e.target === e.currentTarget) setVisible(null)
      }}
    >
      <div className="fx-stinger-slash">
        <div className="fx-stinger-sheen" />
        <div className="fx-stinger-inner">
          {visible.portrait && (
            <div className="fx-stinger-portrait">
              <img src={visible.portrait} alt="" />
            </div>
          )}
          <div className="fx-stinger-copy">
            {visible.eyebrow && <span className="fx-stinger-eyebrow">{visible.eyebrow}</span>}
            <strong>{visible.title}</strong>
            {visible.badge && <span className="fx-stinger-badge">{visible.badge}</span>}
          </div>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Balatro-style 3D tilt + holographic sheen card wrapper
// ---------------------------------------------------------------------------

export function TiltCard({
  className = '',
  flipKey,
  maxTilt = 8,
  children,
}: {
  className?: string
  flipKey?: string
  maxTilt?: number
  children: ReactNode
}) {
  const cardRef = useRef<HTMLDivElement>(null)
  const [dealing, setDealing] = useState(false)
  const prevKey = useRef<string | undefined>(flipKey)

  useEffect(() => {
    if (flipKey && prevKey.current !== undefined && prevKey.current !== flipKey && !reducedMotion()) {
      setDealing(true)
      const t = window.setTimeout(() => setDealing(false), 620)
      prevKey.current = flipKey
      return () => window.clearTimeout(t)
    }
    prevKey.current = flipKey
  }, [flipKey])

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || reducedMotion()) return
    const el = cardRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const px = (e.clientX - rect.left) / rect.width
    const py = (e.clientY - rect.top) / rect.height
    const rx = ((0.5 - py) * 2 * maxTilt).toFixed(2)
    const ry = ((px - 0.5) * 2 * maxTilt).toFixed(2)
    el.style.setProperty('--rx', rx + 'deg')
    el.style.setProperty('--ry', ry + 'deg')
    el.style.setProperty('--gx', (px * 100).toFixed(1) + '%')
    el.style.setProperty('--gy', (py * 100).toFixed(1) + '%')
    el.style.setProperty('--glare', '1')
  }

  const onLeave = () => {
    const el = cardRef.current
    if (!el) return
    el.style.setProperty('--rx', '0deg')
    el.style.setProperty('--ry', '0deg')
    el.style.setProperty('--glare', '0')
  }

  return (
    <div
      ref={cardRef}
      className={'fx-tilt-card' + (dealing ? ' fx-dealing' : '') + (className ? ' ' + className : '')}
      style={{ '--rx': '0deg', '--ry': '0deg', '--gx': '50%', '--gy': '50%', '--glare': '0' } as CSSProperties}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
    >
      {children}
      <span className="fx-tilt-glare" aria-hidden="true" />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Urgent countdown screen-edge vignette
// ---------------------------------------------------------------------------

export function UrgentVignette({ active }: { active: boolean }) {
  if (!active) return null
  return <div className="fx-urgent-vignette" aria-hidden="true" />
}
