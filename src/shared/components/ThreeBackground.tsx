import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useUiStore } from '@/shared/store/uiStore'
import { SEASONAL_THEMES } from '@/shared/theme/seasonalTheme'

interface FloatingShape {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial>
  baseX: number
  baseY: number
  baseZ: number
  orbitRadiusX: number
  orbitRadiusY: number
  orbitSpeed: number
  floatOffset: number
  speedX: number
  speedY: number
  pulseSpeed: number
  pulseAmp: number
  baseOpacity: number
}

/**
 * Full-viewport ambient Three.js 3D scene with 5 floating geometric meshes,
 * dual-layer particle field, dynamic glowing constellation lines, pointer
 * parallax, scroll velocity boost, and pointer-click energy ripple waves.
 */
export default function ThreeBackground() {
  const containerRef = useRef<HTMLDivElement>(null)
  const theme = useUiStore((s) => s.theme)
  const activeSeason = useUiStore((s) => s.activeSeason)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let renderer: THREE.WebGLRenderer | null = null
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    } catch {
      return
    }

    const isDark = theme === 'dark'
    const isMobile = window.innerWidth < 768
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(55, container.clientWidth / Math.max(1, container.clientHeight), 0.1, 100)
    camera.position.set(0, 0, 14)

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
    renderer.setSize(container.clientWidth, container.clientHeight)
    renderer.setClearColor(0x000000, 0)
    container.appendChild(renderer.domElement)

    const { threePalette: palette, threeMood: mood } = SEASONAL_THEMES[activeSeason]

    // Lighting
    const ambient = new THREE.AmbientLight(
      isDark ? 0x94a3b8 : 0xffffff,
      (isDark ? 0.9 : 1.1) * mood.ambientIntensity,
    )
    scene.add(ambient)
    const dirLight = new THREE.DirectionalLight(
      palette.primary,
      (isDark ? 1.8 : 1.4) * (mood.dirIntensity / 1.5),
    )
    dirLight.position.set(6, 8, 10)
    scene.add(dirLight)
    const rimLight = new THREE.PointLight(
      palette.secondary,
      (isDark ? 2.2 : 1.6) * (mood.rimIntensity / 1.8),
      35,
    )
    rimLight.position.set(-7, -5, 6)
    scene.add(rimLight)

    // Floating 3D geometric group (5 meshes)
    const group = new THREE.Group()
    scene.add(group)

    const primaryColor = palette.primary
    const tealColor = palette.secondary
    const amberColor = palette.tertiary
    const slateColor = isDark ? 0x64748b : 0x94a3b8

    const shapes: FloatingShape[] = []
    const disposables: Array<{ dispose: () => void }> = []

    const icoGeo = new THREE.IcosahedronGeometry(2.05, 0)
    const icoMat = new THREE.MeshPhysicalMaterial({
      color: primaryColor,
      roughness: 0.25,
      metalness: 0.15,
      transparent: true,
      opacity: isDark ? 0.22 : 0.16,
      wireframe: true,
    })
    const icoMesh = new THREE.Mesh(icoGeo, icoMat)
    icoMesh.position.set(4.8, 1.8, -2)
    group.add(icoMesh)
    shapes.push({
      mesh: icoMesh,
      baseX: 4.8,
      baseY: 1.8,
      baseZ: -2,
      orbitRadiusX: 0.55,
      orbitRadiusY: 0.42,
      orbitSpeed: 0.35,
      floatOffset: 0,
      speedX: 0.0022,
      speedY: 0.0031,
      pulseSpeed: 1.1,
      pulseAmp: 0.06,
      baseOpacity: isDark ? 0.22 : 0.16,
    })
    disposables.push(icoGeo, icoMat)

    const torusKnotGeo = new THREE.TorusKnotGeometry(1.35, 0.36, 72, 12)
    const torusKnotMat = new THREE.MeshStandardMaterial({
      color: tealColor,
      roughness: 0.35,
      metalness: 0.3,
      transparent: true,
      opacity: isDark ? 0.2 : 0.14,
      wireframe: true,
    })
    const torusKnotMesh = new THREE.Mesh(torusKnotGeo, torusKnotMat)
    torusKnotMesh.position.set(-5.2, -1.6, -3)
    group.add(torusKnotMesh)
    shapes.push({
      mesh: torusKnotMesh,
      baseX: -5.2,
      baseY: -1.6,
      baseZ: -3,
      orbitRadiusX: 0.65,
      orbitRadiusY: 0.48,
      orbitSpeed: 0.28,
      floatOffset: 1.8,
      speedX: -0.0018,
      speedY: 0.0025,
      pulseSpeed: 0.9,
      pulseAmp: 0.055,
      baseOpacity: isDark ? 0.2 : 0.14,
    })
    disposables.push(torusKnotGeo, torusKnotMat)

    const octGeo = new THREE.OctahedronGeometry(1.15, 0)
    const octMat = new THREE.MeshStandardMaterial({
      color: slateColor,
      roughness: 0.4,
      metalness: 0.2,
      transparent: true,
      opacity: isDark ? 0.26 : 0.2,
      wireframe: true,
    })
    const octMesh = new THREE.Mesh(octGeo, octMat)
    octMesh.position.set(-1.4, 3.6, -5)
    group.add(octMesh)
    shapes.push({
      mesh: octMesh,
      baseX: -1.4,
      baseY: 3.6,
      baseZ: -5,
      orbitRadiusX: 0.45,
      orbitRadiusY: 0.35,
      orbitSpeed: 0.42,
      floatOffset: 3.1,
      speedX: 0.0028,
      speedY: -0.002,
      pulseSpeed: 1.25,
      pulseAmp: 0.07,
      baseOpacity: isDark ? 0.26 : 0.2,
    })
    disposables.push(octGeo, octMat)

    const dodecaGeo = new THREE.DodecahedronGeometry(1.25, 0)
    const dodecaMat = new THREE.MeshPhysicalMaterial({
      color: amberColor,
      roughness: 0.3,
      metalness: 0.2,
      transparent: true,
      opacity: isDark ? 0.18 : 0.13,
      wireframe: true,
    })
    const dodecaMesh = new THREE.Mesh(dodecaGeo, dodecaMat)
    dodecaMesh.position.set(2.8, -3.2, -4)
    group.add(dodecaMesh)
    shapes.push({
      mesh: dodecaMesh,
      baseX: 2.8,
      baseY: -3.2,
      baseZ: -4,
      orbitRadiusX: 0.5,
      orbitRadiusY: 0.38,
      orbitSpeed: 0.31,
      floatOffset: 4.4,
      speedX: -0.0021,
      speedY: -0.0026,
      pulseSpeed: 1.0,
      pulseAmp: 0.06,
      baseOpacity: isDark ? 0.18 : 0.13,
    })
    disposables.push(dodecaGeo, dodecaMat)

    const orbitalRingGeo = new THREE.TorusGeometry(3.2, 0.045, 16, 96)
    const orbitalRingMat = new THREE.MeshStandardMaterial({
      color: primaryColor,
      roughness: 0.25,
      metalness: 0.45,
      transparent: true,
      opacity: isDark ? 0.24 : 0.17,
      wireframe: true,
    })
    const orbitalRingMesh = new THREE.Mesh(orbitalRingGeo, orbitalRingMat)
    orbitalRingMesh.position.set(0, 0.2, -4.5)
    orbitalRingMesh.rotation.set(Math.PI * 0.34, Math.PI * 0.14, 0)
    group.add(orbitalRingMesh)
    shapes.push({
      mesh: orbitalRingMesh,
      baseX: 0,
      baseY: 0.2,
      baseZ: -4.5,
      orbitRadiusX: 0.28,
      orbitRadiusY: 0.22,
      orbitSpeed: 0.22,
      floatOffset: 5.2,
      speedX: 0.0009,
      speedY: 0.0019,
      pulseSpeed: 0.75,
      pulseAmp: 0.04,
      baseOpacity: isDark ? 0.24 : 0.17,
    })
    disposables.push(orbitalRingGeo, orbitalRingMat)

    // Layer 1: Background ambient dust particle field
    const ambientCount = isMobile ? 45 : 90
    const ambientPositions = new Float32Array(ambientCount * 3)
    for (let i = 0; i < ambientCount; i += 1) {
      ambientPositions[i * 3] = (Math.random() - 0.5) * 30
      ambientPositions[i * 3 + 1] = (Math.random() - 0.5) * 20
      ambientPositions[i * 3 + 2] = (Math.random() - 0.5) * 14 - 3
    }
    const ambientGeo = new THREE.BufferGeometry()
    ambientGeo.setAttribute('position', new THREE.BufferAttribute(ambientPositions, 3))
    const ambientMat = new THREE.PointsMaterial({
      color: isDark ? 0xe2e8f0 : 0x8b6f5c,
      size: 0.065,
      transparent: true,
      opacity: isDark ? 0.36 : 0.24,
    })
    const ambientParticles = new THREE.Points(ambientGeo, ambientMat)
    scene.add(ambientParticles)
    disposables.push(ambientGeo, ambientMat)

    // Layer 2: Dynamic glowing constellation nodes + connecting LineSegments (28 mobile / 48 desktop)
    const nodeCount = isMobile ? 28 : 48
    const nodeBounds = { x: 11.5, y: 7.2, zMin: -5.5, zMax: 2.5 }
    const nodePositions = new Float32Array(nodeCount * 3)
    const nodeVelocities = new Float32Array(nodeCount * 3)

    for (let i = 0; i < nodeCount; i += 1) {
      nodePositions[i * 3] = (Math.random() - 0.5) * nodeBounds.x * 2
      nodePositions[i * 3 + 1] = (Math.random() - 0.5) * nodeBounds.y * 2
      nodePositions[i * 3 + 2] = nodeBounds.zMin + Math.random() * (nodeBounds.zMax - nodeBounds.zMin)

      nodeVelocities[i * 3] = (Math.random() - 0.5) * 0.65
      nodeVelocities[i * 3 + 1] = (Math.random() - 0.5) * 0.5
      nodeVelocities[i * 3 + 2] = (Math.random() - 0.5) * 0.35
    }

    const nodeGeo = new THREE.BufferGeometry()
    const nodePosAttr = new THREE.BufferAttribute(nodePositions, 3)
    nodePosAttr.setUsage(THREE.DynamicDrawUsage)
    nodeGeo.setAttribute('position', nodePosAttr)

    const nodeMat = new THREE.PointsMaterial({
      color: isDark ? 0x5db8a6 : 0xcc785c,
      size: 0.11,
      transparent: true,
      opacity: isDark ? 0.68 : 0.48,
    })
    const constellationNodes = new THREE.Points(nodeGeo, nodeMat)
    group.add(constellationNodes)
    disposables.push(nodeGeo, nodeMat)

    const maxSegments = (nodeCount * (nodeCount - 1)) / 2
    const linePositions = new Float32Array(maxSegments * 6)
    const lineColors = new Float32Array(maxSegments * 6)
    const lineGeo = new THREE.BufferGeometry()
    const linePosAttr = new THREE.BufferAttribute(linePositions, 3)
    const lineColAttr = new THREE.BufferAttribute(lineColors, 3)
    linePosAttr.setUsage(THREE.DynamicDrawUsage)
    lineColAttr.setUsage(THREE.DynamicDrawUsage)
    lineGeo.setAttribute('position', linePosAttr)
    lineGeo.setAttribute('color', lineColAttr)

    const lineMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: isDark ? 0.42 : 0.28,
      blending: isDark ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false,
    })
    const constellationLines = new THREE.LineSegments(lineGeo, lineMat)
    group.add(constellationLines)
    disposables.push(lineGeo, lineMat)

    const lineColorA = new THREE.Color(isDark ? 0x5db8a6 : 0xcc785c)
    const lineColorB = new THREE.Color(isDark ? 0xcc785c : 0x5db8a6)
    const maxConnectDist = isMobile ? 3.5 : 3.35
    const maxConnectDistSq = maxConnectDist * maxConnectDist

    // Interactive state: pointer parallax, scroll velocity boost, pointer-click energy ripple
    const targetRot = { x: 0, y: 0 }
    const targetOffset = { x: 0, y: 0 }
    let scrollBoost = 0
    const ripple = {
      active: false,
      age: 0,
      duration: 1.6,
      origin: new THREE.Vector3(),
    }

    function handlePointerMove(e: PointerEvent) {
      const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1
      const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1
      targetRot.y = nx * 0.14
      targetRot.x = -ny * 0.1
      targetOffset.x = nx * 0.35
      targetOffset.y = -ny * 0.25
    }

    function handlePointerDown(e: PointerEvent) {
      if (reducedMotion) return
      const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1
      const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1
      ripple.origin.set(nx * 10, -ny * 6.2, -1)
      ripple.age = 0
      ripple.active = true
    }

    function handleScroll() {
      if (reducedMotion) return
      scrollBoost = Math.min(scrollBoost + 0.12, 1.35)
    }

    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    window.addEventListener('pointerdown', handlePointerDown, { passive: true })
    window.addEventListener('scroll', handleScroll, { capture: true, passive: true })

    function handleResize() {
      if (!container || !renderer) return
      const w = container.clientWidth
      const h = Math.max(1, container.clientHeight)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    }
    window.addEventListener('resize', handleResize)

    let rafId = 0
    let disposed = false
    const MIN_FRAME_MS = 30
    let lastFrameTime = 0
    const clock = new THREE.Clock()

    const shouldPause = () =>
      document.hidden || useUiStore.getState().editingNoteId !== null

    function updateConstellations(dt: number, rippleRadius: number, rippleStrength: number) {
      const speedScale = 1 + scrollBoost * 2.2
      for (let i = 0; i < nodeCount; i += 1) {
        const idx = i * 3
        let x = nodePositions[idx] + nodeVelocities[idx] * dt * speedScale
        let y = nodePositions[idx + 1] + nodeVelocities[idx + 1] * dt * speedScale
        let z = nodePositions[idx + 2] + nodeVelocities[idx + 2] * dt * speedScale

        if (ripple.active && rippleStrength > 0) {
          const dx = x - ripple.origin.x
          const dy = y - ripple.origin.y
          const dist = Math.sqrt(dx * dx + dy * dy) || 0.001
          const band = Math.abs(dist - rippleRadius)
          if (band < 2.2) {
            const wave = (1 - band / 2.2) * rippleStrength * 1.45 * dt
            x += (dx / dist) * wave
            y += (dy / dist) * wave
          }
        }

        if (x > nodeBounds.x || x < -nodeBounds.x) {
          nodeVelocities[idx] *= -1
          x = Math.max(-nodeBounds.x, Math.min(nodeBounds.x, x))
        }
        if (y > nodeBounds.y || y < -nodeBounds.y) {
          nodeVelocities[idx + 1] *= -1
          y = Math.max(-nodeBounds.y, Math.min(nodeBounds.y, y))
        }
        if (z > nodeBounds.zMax || z < nodeBounds.zMin) {
          nodeVelocities[idx + 2] *= -1
          z = Math.max(nodeBounds.zMin, Math.min(nodeBounds.zMax, z))
        }

        nodePositions[idx] = x
        nodePositions[idx + 1] = y
        nodePositions[idx + 2] = z
      }
      nodePosAttr.needsUpdate = true

      let segIndex = 0
      for (let i = 0; i < nodeCount; i += 1) {
        const i3 = i * 3
        const ax = nodePositions[i3]
        const ay = nodePositions[i3 + 1]
        const az = nodePositions[i3 + 2]

        for (let j = i + 1; j < nodeCount; j += 1) {
          const j3 = j * 3
          const bx = nodePositions[j3]
          const by = nodePositions[j3 + 1]
          const bz = nodePositions[j3 + 2]

          const dx = ax - bx
          const dy = ay - by
          const dz = az - bz
          const distSq = dx * dx + dy * dy + dz * dz
          if (distSq >= maxConnectDistSq) continue

          const intensity = 1 - Math.sqrt(distSq) / maxConnectDist
          const out = segIndex * 6

          linePositions[out] = ax
          linePositions[out + 1] = ay
          linePositions[out + 2] = az
          linePositions[out + 3] = bx
          linePositions[out + 4] = by
          linePositions[out + 5] = bz

          const boost = ripple.active ? 1 + rippleStrength * 0.45 : 1
          const weight = Math.min(1, intensity * boost)
          lineColors[out] = lineColorA.r * weight
          lineColors[out + 1] = lineColorA.g * weight
          lineColors[out + 2] = lineColorA.b * weight
          lineColors[out + 3] = lineColorB.r * weight
          lineColors[out + 4] = lineColorB.g * weight
          lineColors[out + 5] = lineColorB.b * weight

          segIndex += 1
        }
      }

      lineGeo.setDrawRange(0, segIndex * 2)
      linePosAttr.needsUpdate = true
      lineColAttr.needsUpdate = true
    }

    // Initialize static constellation connections once (also ensures reduced-motion users see the scene)
    updateConstellations(0, 0, 0)

    function renderFrame(now = performance.now()) {
      if (disposed) return
      rafId = 0
      if (!reducedMotion && lastFrameTime > 0 && now - lastFrameTime < MIN_FRAME_MS) {
        if (!shouldPause()) {
          rafId = window.requestAnimationFrame(renderFrame)
        }
        return
      }
      lastFrameTime = now
      const dt = Math.min(clock.getDelta(), 0.05)
      const t = clock.elapsedTime

      if (!reducedMotion) {
        scrollBoost *= 0.94
        if (scrollBoost < 0.001) scrollBoost = 0

        let rippleRadius = 0
        let rippleStrength = 0
        if (ripple.active) {
          ripple.age += dt
          if (ripple.age >= ripple.duration) {
            ripple.active = false
          } else {
            rippleRadius = ripple.age * 10.5
            rippleStrength = 1 - ripple.age / ripple.duration
          }
        }

        const spinBoost = (1 + scrollBoost * 2.8) * mood.speedMultiplier
        for (const item of shapes) {
          item.mesh.rotation.x += item.speedX * spinBoost
          item.mesh.rotation.y += item.speedY * spinBoost

          item.mesh.position.x = item.baseX + Math.cos(t * item.orbitSpeed + item.floatOffset) * item.orbitRadiusX
          item.mesh.position.y = item.baseY + Math.sin(t * (item.orbitSpeed * 1.45) + item.floatOffset) * item.orbitRadiusY

          let pulse = 1 + Math.sin(t * item.pulseSpeed + item.floatOffset) * item.pulseAmp
          let opacity = item.baseOpacity

          if (ripple.active && rippleStrength > 0) {
            const dx = item.mesh.position.x - ripple.origin.x
            const dy = item.mesh.position.y - ripple.origin.y
            const dist = Math.sqrt(dx * dx + dy * dy)
            const band = Math.abs(dist - rippleRadius)
            if (band < 3.5) {
              const wave = (1 - band / 3.5) * rippleStrength
              pulse += wave * 0.18
              opacity = Math.min(0.65, item.baseOpacity + wave * 0.22)
            }
          }

          item.mesh.scale.setScalar(pulse)
          item.mesh.material.opacity = opacity
        }

        ambientParticles.rotation.y = t * 0.015 + scrollBoost * 0.08
        ambientParticles.rotation.x = Math.sin(t * 0.08) * 0.04

        updateConstellations(dt, rippleRadius, rippleStrength)

        group.rotation.x += (targetRot.x - group.rotation.x) * 0.045
        group.rotation.y += (targetRot.y - group.rotation.y) * 0.045
        group.position.x += (targetOffset.x - group.position.x) * 0.045
        group.position.y += (targetOffset.y - group.position.y) * 0.045
      }

      renderer?.render(scene, camera)
      if (!reducedMotion && !shouldPause()) {
        rafId = window.requestAnimationFrame(renderFrame)
      }
    }

    function syncPlayback() {
      if (reducedMotion || disposed) return
      if (shouldPause()) {
        if (rafId) {
          window.cancelAnimationFrame(rafId)
          rafId = 0
        }
      } else if (!rafId) {
        lastFrameTime = 0
        clock.getDelta()
        rafId = window.requestAnimationFrame(renderFrame)
      }
    }

    const unsubUi = useUiStore.subscribe((state, prevState) => {
      if ((state.editingNoteId !== null) !== (prevState.editingNoteId !== null)) {
        syncPlayback()
      }
    })
    document.addEventListener('visibilitychange', syncPlayback)

    renderFrame()

    return () => {
      disposed = true
      if (rafId) window.cancelAnimationFrame(rafId)
      unsubUi()
      document.removeEventListener('visibilitychange', syncPlayback)
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('scroll', handleScroll, { capture: true })
      window.removeEventListener('resize', handleResize)
      for (const item of disposables) {
        item.dispose()
      }
      if (renderer) {
        renderer.dispose()
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement)
        }
      }
    }
  }, [theme, activeSeason])

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
    />
  )
}
