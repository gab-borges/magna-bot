import { useEffect, useRef, useState } from 'react'
import type { PointerEvent, ReactNode } from 'react'
import { ImageOff, Minus, Plus, RefreshCw, Scan } from 'lucide-react'

const initial = { zoom: 1, x: 0, y: 0 }
type Contact = { x: number; y: number }

function gesture(contacts: Map<number, Contact>) {
  const [first, second = first] = contacts.values()
  return {
    x: (first.x + second.x) / 2,
    y: (first.y + second.y) / 2,
    distance: Math.hypot(first.x - second.x, first.y - second.y),
  }
}

// onSettle: the photo loaded or failed. cover: shown instead of the photo while it loads.
export default function Photo({ src, onSettle, cover }: {
  src: string; onSettle?: () => void; cover?: ReactNode
}) {
  const frame = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const contacts = useRef(new Map<number, Contact>())
  const [view, setView] = useState(initial)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const settledRef = useRef(false)
  const settle = () => {
    if (settledRef.current) return
    settledRef.current = true
    onSettle?.()
  }
  useEffect(() => {
    settledRef.current = false
    const img = image.current
    if (img && img.complete && img.naturalWidth > 0) {
      settle()
    }
  }, [src, attempt])

  // Keep the image under the cursor or the midpoint of the two touches.
  function move(by: number, dx = 0, dy = 0, anchor?: Contact) {
    if (!frame.current || !image.current) return
    const rect = frame.current.getBoundingClientRect()
    const { naturalWidth, naturalHeight } = image.current
    if (!naturalWidth || !naturalHeight || !rect.width || !rect.height) return
    const fit = Math.min(rect.width / naturalWidth, rect.height / naturalHeight)
    const width = naturalWidth * fit, height = naturalHeight * fit
    setView(old => {
      const zoom = Math.min(8, Math.max(1, old.zoom * by))
      const scale = zoom / old.zoom
      function axis(offset: number, pan: number, cursor: number, size: number, viewport: number) {
        const limit = Math.max(0, (size * zoom - viewport) / 2)
        const value = offset * scale + pan + cursor * (1 - scale)
        return Math.max(-limit, Math.min(limit, value))
      }
      return {
        zoom,
        x: axis(old.x, dx, anchor ? anchor.x - rect.x - rect.width / 2 : 0, width, rect.width),
        y: axis(old.y, dy, anchor ? anchor.y - rect.y - rect.height / 2 : 0, height, rect.height),
      }
    })
  }

  useEffect(() => {
    const el = frame.current!
    function wheel(event: WheelEvent) {
      event.preventDefault()
      move(event.deltaY < 0 ? 1.2 : 1 / 1.2, 0, 0, { x: event.clientX, y: event.clientY })
    }
    const observer = new ResizeObserver(() => move(1))
    observer.observe(el)
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      observer.disconnect()
      el.removeEventListener('wheel', wheel)
    }
  }, [])

  function drag(event: PointerEvent) {
    const points = contacts.current
    if (!points.has(event.pointerId)) return
    const prev = gesture(points)
    points.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const next = gesture(points)
    move(prev.distance ? next.distance / prev.distance : 1, next.x - prev.x, next.y - prev.y, prev)
  }

  return <div className="photo">
    {cover && <div className="photo-cover" role="status">{cover}</div>}
    <div ref={frame} className={'frame' + (view.zoom > 1 ? ' enlarged' : '') + (cover ? ' covered' : '')}
      tabIndex={0} role="group" aria-label="Foto da rodada. Use + e - para o zoom e as setas para mover."
      onDoubleClick={() => view.zoom > 1 ? setView(initial) : move(2)}
      onKeyDown={e => {
        const delta: Record<string, number[]> = {
          '+': [1.5], '=': [1.5], '-': [1 / 1.5], '0': [0],
          ArrowLeft: [1, 45], ArrowRight: [1, -45], ArrowUp: [1, 0, 45], ArrowDown: [1, 0, -45],
        }
        if (!(e.key in delta)) return
        e.preventDefault()
        const [by, dx, dy] = delta[e.key]
        move(by, dx, dy)
      }}
      onPointerDown={e => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        contacts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      }}
      onPointerMove={drag}
      onLostPointerCapture={e => contacts.current.delete(e.pointerId)}>
      <img key={attempt} ref={image} src={src} alt="Foto da rodada" draggable={false}
        hidden={failed} onLoad={settle} onError={() => { setFailed(true); settle() }}
        style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.zoom})` }} />
    </div>
    {cover ? null : failed ? <div className="photo-error">
      <ImageOff /> A foto não carregou.
      <button className="secondary" onClick={() => { setFailed(false); setAttempt(attempt + 1) }}>
        <RefreshCw /> Tentar de novo
      </button>
    </div> :
      <div className="zoom-tools">
        <button aria-label="Reduzir foto" disabled={view.zoom <= 1} onClick={() => move(1 / 1.5)}><Minus /></button>
        <output>{Math.round(view.zoom * 100)}%</output>
        <button aria-label="Ampliar foto" disabled={view.zoom >= 8} onClick={() => move(1.5)}><Plus /></button>
        <button aria-label="Enquadrar foto" title="Enquadrar foto" onClick={() => setView(initial)}><Scan /></button>
      </div>}
  </div>
}
