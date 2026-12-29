import { useEffect, useRef } from 'react'
import { useUiStore } from '@/shared/store/uiStore'
import { BURST_EVENT_NAME } from '@/shared/theme/seasonalBurst'
import { SEASONAL_THEMES, type SeasonalParticleKind } from '@/shared/theme/seasonalTheme'

interface Particle {
  x: number
  y: number
  depth: number
  size: number
  vx: number
  vy: number
  angle: number
  spin: number
  swayAmp: number
  swaySpeed: number
  phase: number
  alpha: number
  variant: number
}

interface BurstParticle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  life: number
  maxLife: number
  color: string
  rotation: number
  spin: number
}

interface FireworkRocket {
  x: number
  y: number
  vy: number
  targetY: number
  color: string
}

function drawSnowflake(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath()
  for (let i = 0; i < 6; i += 1) {
    const a = (i * Math.PI) / 3
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    ctx.moveTo(0, 0)
    ctx.lineTo(cos * r, sin * r)
    const b = r * 0.55
    const t = r * 0.28
    ctx.moveTo(cos * b, sin * b)
    ctx.lineTo(cos * b + Math.cos(a + 0.7) * t, sin * b + Math.sin(a + 0.7) * t)
    ctx.moveTo(cos * b, sin * b)
    ctx.lineTo(cos * b + Math.cos(a - 0.7) * t, sin * b + Math.sin(a - 0.7) * t)
  }
  ctx.stroke()
}

function drawPetal(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath()
  ctx.moveTo(0, -r)
  ctx.bezierCurveTo(r * 0.9, -r * 0.6, r * 0.8, r * 0.7, 0, r)
  ctx.bezierCurveTo(-r * 0.8, r * 0.7, -r * 0.9, -r * 0.6, 0, -r)
  ctx.fill()
}

function drawLeaf(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath()
  ctx.moveTo(0, -r * 1.2)
  ctx.quadraticCurveTo(r * 1.15, -r * 0.25, 0, r * 1.2)
  ctx.quadraticCurveTo(-r * 1.15, -r * 0.25, 0, -r * 1.2)
  ctx.fill()
}

function drawHeart(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath()
  ctx.moveTo(0, r * 0.85)
  ctx.bezierCurveTo(-r * 1.25, r * 0.05, -r * 1.2, -r * 0.95, 0, -r * 0.3)
  ctx.bezierCurveTo(r * 1.2, -r * 0.95, r * 1.25, r * 0.05, 0, r * 0.85)
  ctx.fill()
}

function drawStar(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath()
  for (let i = 0; i < 5; i += 1) {
    const outer = (i * 2 * Math.PI) / 5 - Math.PI / 2
    const inner = outer + Math.PI / 5
    const ox = Math.cos(outer) * r
    const oy = Math.sin(outer) * r
    const ix = Math.cos(inner) * r * 0.45
    const iy = Math.sin(inner) * r * 0.45
    if (i === 0) ctx.moveTo(ox, oy)
    else ctx.lineTo(ox, oy)
    ctx.lineTo(ix, iy)
  }
  ctx.closePath()
  ctx.fill()
}

function drawLantern(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath()
  ctx.ellipse(0, 0, r * 0.72, r * 0.95, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillRect(-r * 0.35, -r * 1.05, r * 0.7, r * 0.2)
  ctx.fillRect(-r * 0.22, r * 0.9, r * 0.44, r * 0.18)
}

function drawBat(ctx: CanvasRenderingContext2D, r: number, flap: number) {
  const wing = r * (0.85 + Math.sin(flap) * 0.35)
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.quadraticCurveTo(-r * 0.8, -wing, -r * 1.6, -wing * 0.25)
  ctx.quadraticCurveTo(-r * 0.9, r * 0.15, -r * 0.45, r * 0.4)
  ctx.lineTo(0, r * 0.2)
  ctx.lineTo(r * 0.45, r * 0.4)
  ctx.quadraticCurveTo(r * 0.9, r * 0.15, r * 1.6, -wing * 0.25)
  ctx.quadraticCurveTo(r * 0.8, -wing, 0, 0)
  ctx.fill()
}

const BURST_COLORS: Record<SeasonalParticleKind, string[]> = {
  none: ['#cc785c'],
  snow: ['#f8fafc', '#bae6fd', '#facc15', '#ef4444'],
  firework: ['#facc15', '#f43f5e', '#60a5fa', '#fef08a'],
  tet: ['#ef4444', '#facc15', '#f472b6', '#fb923c'],
  heart: ['#fb7185', '#e11d48', '#fbcfe8'],
  sakura: ['#f9a8d4', '#f472b6', '#fce7f3'],
  firefly: ['#fbbf24', '#38bdf8', '#fde68a'],
  star: ['#facc15', '#ef4444', '#fef08a'],
  lantern: ['#f59e0b', '#e26c48', '#fde68a'],
  leaf: ['#ea580c', '#d97706', '#dc2626'],
  halloween: ['#f97316', '#a855f7', '#eab308'],
  frost: ['#e0f2fe', '#7dd3fc', '#bae6fd'],
}

function spawnParticle(
  w: number,
  h: number,
  kind: SeasonalParticleKind,
  randomY: boolean,
): Particle {
  const tierRoll = Math.random()
  const depth = tierRoll < 0.35 ? 0.48 : tierRoll < 0.78 ? 0.82 : 1.18
  const rising = kind === 'firefly' || kind === 'lantern' || kind === 'heart' || kind === 'halloween'
  const baseVy =
    kind === 'snow' || kind === 'frost'
      ? 22 + Math.random() * 28
      : kind === 'tet' || kind === 'sakura' || kind === 'star'
        ? 20 + Math.random() * 24
        : kind === 'leaf'
          ? 24 + Math.random() * 28
          : kind === 'firework'
            ? 14 + Math.random() * 18
            : kind === 'lantern'
              ? -(12 + Math.random() * 14)
              : -(9 + Math.random() * 15)

  const baseSize =
    kind === 'snow'
      ? 2.2 + Math.random() * 4.4
      : kind === 'frost'
        ? 1.9 + Math.random() * 3.8
        : kind === 'lantern'
          ? 4.2 + Math.random() * 4.2
          : kind === 'leaf'
            ? 4.0 + Math.random() * 4.4
            : kind === 'heart' || kind === 'star'
              ? 3.2 + Math.random() * 3.4
              : kind === 'tet' || kind === 'sakura'
                ? 3.2 + Math.random() * 3.8
                : 2 + Math.random() * 3.2

  return {
    x: Math.random() * w,
    y: randomY ? Math.random() * h : rising ? h + 24 : -24,
    depth,
    size: baseSize * depth,
    vx: (Math.random() - 0.5) * (kind === 'leaf' ? 24 : 12) * depth,
    vy: baseVy * depth,
    angle: Math.random() * Math.PI * 2,
    spin: (Math.random() - 0.5) * (kind === 'leaf' ? 1.8 : 0.9),
    swayAmp: (kind === 'leaf' ? 28 : kind === 'tet' || kind === 'sakura' ? 22 : 12) * depth,
    swaySpeed: 0.6 + Math.random() * 1.1,
    phase: Math.random() * Math.PI * 2,
    alpha: (0.22 + Math.random() * 0.44) * Math.min(1.05, depth + 0.15),
    variant: Math.random(),
  }
}

/**
 * 3-layer parallax seasonal ambient canvas (30fps capped) with mouse wind,
 * ambient fireworks (New Year & Tết), and interactive click bursts.
 * Auto-pauses when tab is hidden, reduced-motion is on, or editing a note.
 */
export default function SeasonalEffects() {
  const activeSeason = useUiStore((s) => s.activeSeason)
  const theme = useUiStore((s) => s.theme)
  const seasonalEffects = useUiStore((s) => s.seasonalConfig.effects)
  const intensity = useUiStore((s) => s.seasonalConfig.intensity)
  const clickBurst = useUiStore((s) => s.seasonalConfig.clickBurst)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const kind = SEASONAL_THEMES[activeSeason].particleKind

  useEffect(() => {
    if (!seasonalEffects || intensity === 'off' || kind === 'none') return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reducedMotion) return

    const isDark = theme === 'dark'
    let width = window.innerWidth
    let height = window.innerHeight
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5)

    const resize = () => {
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = Math.max(1, Math.floor(width * dpr))
      canvas.height = Math.max(1, Math.floor(height * dpr))
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()

    const isMobile = width < 768
    const baseCount =
      kind === 'lantern'
        ? isMobile
          ? 8
          : 15
        : kind === 'snow' || kind === 'frost'
          ? isMobile
            ? 24
            : 46
          : isMobile
            ? 14
            : 26
    const mult = intensity === 'subtle' ? 0.35 : intensity === 'balanced' ? 0.85 : 1.2
    const maxCap = isMobile ? 32 : 60
    const count = Math.min(maxCap, Math.max(6, Math.round(baseCount * mult)))

    const particles: Particle[] = Array.from({ length: count }, () =>
      spawnParticle(width, height, kind, true),
    )
    const burstParticles: BurstParticle[] = []
    const rockets: FireworkRocket[] = []

    const glowSpriteCache = new Map<string, HTMLCanvasElement>()
    const getGlowSprite = (color: string, radius: number): HTMLCanvasElement => {
      const rKey = Math.max(2, Math.round(radius))
      const key = `${color}:${rKey}`
      const existing = glowSpriteCache.get(key)
      if (existing) return existing
      const pad = Math.ceil(rKey * 2.2)
      const size = (rKey + pad) * 2
      const off = document.createElement('canvas')
      off.width = size
      off.height = size
      const octx = off.getContext('2d')
      if (octx) {
        const half = size / 2
        const grad = octx.createRadialGradient(half, half, 0, half, half, half)
        grad.addColorStop(0, color)
        grad.addColorStop(0.32, color)
        grad.addColorStop(1, 'rgba(0,0,0,0)')
        octx.fillStyle = grad
        octx.beginPath()
        octx.arc(half, half, half, 0, Math.PI * 2)
        octx.fill()
      }
      glowSpriteCache.set(key, off)
      return off
    }
    const drawGlowSprite = (color: string, radius: number) => {
      const sprite = getGlowSprite(color, radius)
      const half = sprite.width / 2
      ctx.drawImage(sprite, -half, -half)
    }

    const spawnBurst = (bx: number, by: number, amount = 18, paletteOverride?: string[]) => {
      const colors = paletteOverride ?? BURST_COLORS[kind]
      for (let i = 0; i < amount; i += 1) {
        if (burstParticles.length >= 160) break
        const angle = (Math.PI * 2 * i) / amount + (Math.random() - 0.5) * 0.4
        const speed = 55 + Math.random() * 145
        burstParticles.push({
          x: bx,
          y: by,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 20,
          size: 2 + Math.random() * 3.4,
          life: 0,
          maxLife: 0.7 + Math.random() * 0.6,
          color: colors[Math.floor(Math.random() * colors.length)],
          rotation: Math.random() * Math.PI * 2,
          spin: (Math.random() - 0.5) * 6,
        })
      }
    }

    const handleCustomBurst = (e: Event) => {
      const detail = (e as CustomEvent<{ x?: number; y?: number }>).detail
      const bx = typeof detail?.x === 'number' ? detail.x : width * 0.5
      const by = typeof detail?.y === 'number' ? detail.y : height * 0.34
      spawnBurst(bx, by, 24)
      if (!rafId) syncPlayback()
    }

    const handlePointerDown = (e: PointerEvent) => {
      if (!clickBurst || useUiStore.getState().editingNoteId !== null) return
      const target = e.target as HTMLElement | null
      if (
        target?.closest(
          'button, a, input, textarea, select, [role="dialog"], [role="menu"], [role="listbox"], .ProseMirror',
        )
      ) {
        return
      }
      spawnBurst(e.clientX, e.clientY, 14)
    }

    let pointerWindTarget = 0
    let wind = 0
    const handlePointerMove = (e: PointerEvent) => {
      const norm = (e.clientX / Math.max(1, width)) * 2 - 1
      pointerWindTarget = norm * 24
    }

    let rafId = 0
    let disposed = false
    let lastTs = 0
    let elapsed = 0
    let nextRocketAt = 1.6
    const FRAME_MS = 1000 / 30

    const shouldPause = () =>
      document.hidden || useUiStore.getState().editingNoteId !== null

    const render = (ts: number) => {
      if (disposed || shouldPause()) {
        rafId = 0
        return
      }
      if (lastTs && ts - lastTs < FRAME_MS) {
        rafId = window.requestAnimationFrame(render)
        return
      }
      const dt = lastTs ? Math.min(0.08, (ts - lastTs) / 1000) : 0.033
      lastTs = ts
      elapsed += dt
      wind += (pointerWindTarget - wind) * 0.04

      ctx.clearRect(0, 0, width, height)

      // Ambient rockets for New Year & festive dark Tết
      if (
        (kind === 'firework' || (kind === 'tet' && intensity === 'festive' && isDark)) &&
        elapsed >= nextRocketAt
      ) {
        nextRocketAt = elapsed + (kind === 'firework' ? 1.8 + Math.random() * 1.8 : 4.2 + Math.random() * 3.5)
        const colors = BURST_COLORS[kind]
        rockets.push({
          x: width * (0.14 + Math.random() * 0.72),
          y: height + 10,
          vy: -(240 + Math.random() * 110),
          targetY: height * (0.14 + Math.random() * 0.34),
          color: colors[Math.floor(Math.random() * colors.length)],
        })
      }

      // Draw rockets
      for (let i = rockets.length - 1; i >= 0; i -= 1) {
        const rk = rockets[i]
        rk.y += rk.vy * dt
        ctx.save()
        ctx.globalAlpha = 0.8
        ctx.fillStyle = rk.color
        ctx.beginPath()
        ctx.arc(rk.x, rk.y, 2.2, 0, Math.PI * 2)
        ctx.fill()
        ctx.globalAlpha = 0.35
        ctx.fillRect(rk.x - 1, rk.y, 2, 16)
        ctx.restore()
        if (rk.y <= rk.targetY) {
          spawnBurst(rk.x, rk.y, 22, [rk.color, '#fef08a', '#ffffff'])
          rockets.splice(i, 1)
        }
      }

      // Draw main 3-layer parallax particles
      for (const p of particles) {
        p.y += p.vy * dt
        p.x += (p.vx + wind * p.depth + Math.sin(elapsed * p.swaySpeed + p.phase) * p.swayAmp * 0.5) * dt
        p.angle += p.spin * dt

        if (p.vy > 0 && p.y > height + 28) {
          p.y = -24
          p.x = Math.random() * width
        } else if (p.vy < 0 && p.y < -32) {
          p.y = height + 24
          p.x = Math.random() * width
        }
        if (p.x < -36) p.x = width + 28
        if (p.x > width + 36) p.x = -28

        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(kind === 'halloween' && p.variant > 0.88 ? 0 : p.angle)

        const pulse = 0.78 + 0.22 * Math.sin(elapsed * 2 + p.phase)
        ctx.globalAlpha = p.alpha * pulse * (isDark ? 0.9 : 0.75)

        if (kind === 'snow') {
          if (p.variant > 0.72) {
            ctx.strokeStyle = isDark ? '#f1f5f9' : '#8aa2bc'
            ctx.lineWidth = Math.max(0.8, p.depth)
            drawSnowflake(ctx, p.size * 1.5)
          } else if (p.variant > 0.62) {
            ctx.fillStyle = isDark ? '#f5cf58' : '#c99316'
            ctx.beginPath()
            ctx.arc(0, 0, p.size * 0.45, 0, Math.PI * 2)
            ctx.fill()
          } else {
            ctx.fillStyle = isDark ? '#f8fafc' : '#b2c4d8'
            ctx.beginPath()
            ctx.arc(0, 0, p.size * 0.65, 0, Math.PI * 2)
            ctx.fill()
          }
        } else if (kind === 'frost') {
          if (p.variant > 0.6) {
            ctx.strokeStyle = isDark ? '#bae6fd' : '#5b9bd5'
            ctx.lineWidth = 1
            drawSnowflake(ctx, p.size * 1.4)
          } else {
            ctx.fillStyle = isDark ? '#e0f2fe' : '#8cb8de'
            ctx.beginPath()
            ctx.arc(0, 0, p.size * 0.62, 0, Math.PI * 2)
            ctx.fill()
          }
        } else if (kind === 'firework') {
          ctx.fillStyle = p.variant > 0.5 ? '#f5d061' : p.variant > 0.2 ? '#60a5fa' : '#f43f5e'
          drawStar(ctx, p.size * 0.95)
        } else if (kind === 'tet') {
          if (p.variant > 0.85) {
            ctx.fillStyle = '#facc15'
            drawStar(ctx, p.size * 0.8)
          } else {
            ctx.fillStyle = p.variant > 0.42 ? '#f47299' : '#eab308'
            drawPetal(ctx, p.size)
          }
        } else if (kind === 'heart') {
          ctx.fillStyle = p.variant > 0.45 ? '#e11d48' : '#f472b6'
          drawHeart(ctx, p.size)
        } else if (kind === 'sakura') {
          ctx.fillStyle = p.variant > 0.35 ? '#f49cb8' : '#fbcfe8'
          drawPetal(ctx, p.size)
        } else if (kind === 'star') {
          ctx.fillStyle = p.variant > 0.22 ? '#facc15' : '#ef4444'
          drawStar(ctx, p.size)
        } else if (kind === 'leaf') {
          ctx.fillStyle =
            p.variant > 0.66 ? '#d96b38' : p.variant > 0.33 ? '#c2410c' : '#d4a017'
          drawLeaf(ctx, p.size)
        } else if (kind === 'lantern') {
          const fill = p.variant > 0.45 ? '#e26c48' : '#f4b942'
          if (intensity !== 'subtle') {
            ctx.save()
            ctx.globalAlpha *= 0.45
            drawGlowSprite('#f59e0b', p.size * 0.9)
            ctx.restore()
          }
          ctx.fillStyle = fill
          drawLantern(ctx, p.size)
        } else if (kind === 'firefly') {
          const fill = p.variant > 0.4 ? '#38bdf8' : '#fbbf24'
          if (intensity !== 'subtle') {
            drawGlowSprite(fill, p.size * 1.1)
          }
          ctx.fillStyle = fill
          ctx.beginPath()
          ctx.arc(0, 0, p.size * 0.65, 0, Math.PI * 2)
          ctx.fill()
        } else if (kind === 'halloween') {
          if (p.variant > 0.88) {
            ctx.fillStyle = isDark ? '#c4b5fd' : '#4c1d95'
            drawBat(ctx, p.size * 1.4, elapsed * 8 + p.phase)
          } else {
            const fill = p.variant > 0.45 ? '#f07c2e' : '#a78bfa'
            if (intensity !== 'subtle') {
              drawGlowSprite(fill, p.size * 1.1)
            }
            ctx.fillStyle = fill
            ctx.beginPath()
            ctx.arc(0, 0, p.size * 0.72, 0, Math.PI * 2)
            ctx.fill()
          }
        }

        ctx.restore()
      }

      // Draw interactive burst particles
      for (let i = burstParticles.length - 1; i >= 0; i -= 1) {
        const bp = burstParticles[i]
        bp.life += dt
        if (bp.life >= bp.maxLife) {
          burstParticles.splice(i, 1)
          continue
        }
        bp.x += bp.vx * dt
        bp.y += bp.vy * dt
        bp.vy += 120 * dt
        bp.vx *= 0.96
        bp.rotation += bp.spin * dt
        const ratio = 1 - bp.life / bp.maxLife

        ctx.save()
        ctx.translate(bp.x, bp.y)
        ctx.rotate(bp.rotation)
        ctx.globalAlpha = ratio * 0.95
        ctx.fillStyle = bp.color
        if (kind === 'heart') {
          drawHeart(ctx, bp.size)
        } else if (kind === 'snow' || kind === 'frost' || kind === 'firework' || kind === 'star') {
          drawStar(ctx, bp.size)
        } else if (kind === 'tet' || kind === 'sakura') {
          drawPetal(ctx, bp.size)
        } else {
          ctx.beginPath()
          ctx.arc(0, 0, bp.size * 0.7, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      }

      rafId = window.requestAnimationFrame(render)
    }

    const syncPlayback = () => {
      if (disposed) return
      if (shouldPause()) {
        if (rafId) {
          window.cancelAnimationFrame(rafId)
          rafId = 0
        }
        ctx.clearRect(0, 0, width, height)
      } else if (!rafId) {
        lastTs = 0
        rafId = window.requestAnimationFrame(render)
      }
    }

    const unsubUi = useUiStore.subscribe((state, prev) => {
      if ((state.editingNoteId !== null) !== (prev.editingNoteId !== null)) {
        syncPlayback()
      }
    })
    document.addEventListener('visibilitychange', syncPlayback)
    window.addEventListener('resize', resize)
    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    window.addEventListener('pointerdown', handlePointerDown, { passive: true })
    window.addEventListener(BURST_EVENT_NAME, handleCustomBurst)
    syncPlayback()

    return () => {
      disposed = true
      if (rafId) window.cancelAnimationFrame(rafId)
      unsubUi()
      document.removeEventListener('visibilitychange', syncPlayback)
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener(BURST_EVENT_NAME, handleCustomBurst)
    }
  }, [kind, seasonalEffects, theme, intensity, clickBurst])

  if (!seasonalEffects || intensity === 'off' || kind === 'none') return null

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={
        intensity === 'festive'
          ? 'pointer-events-none fixed inset-0 z-[15]'
          : 'pointer-events-none fixed inset-0 z-0'
      }
    />
  )
}
