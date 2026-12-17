// The parts that make Magna Games feel like a game and not a web page: the title screen,
// the options panel, scene wipes between screens and the click and hover sounds of every button.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { Settings2, SkipForward, Volume2, VolumeX, X } from 'lucide-react'
import {
  currentTrack, getMix, isUnlocked, nextTrack, onUnlock, playSfx, say, setMix,
  subscribeMix, subscribeTrack, unlockAudio,
} from './audio'
import type { Mix } from './audio'
import { CREDITS } from './manifest'
import './shell.css'

// Automated browsers (the CI test) skip the intro, like a dev build of a console game.
const automated = typeof navigator !== 'undefined' && navigator.webdriver
// Layout checks measure the final positions, so entrance animations are off for automation.
if (automated) document.documentElement.classList.add('automated')
let entered = automated
const enterListeners = new Set<() => void>()

export function useEntered() {
  return useSyncExternalStore(
    listener => { enterListeners.add(listener); return () => { enterListeners.delete(listener) } },
    () => entered,
  )
}

function enter() {
  if (entered) return
  entered = true
  unlockAudio()
  playSfx('stinger')
  playSfx('whoosh', { delay: 0.05 })
  say('/vo/magna/title.mp3', { delay: 0.25 })
  for (const listener of enterListeners) listener()
}

/** "Toque para entrar": the first gesture also unlocks audio, so the narrator can greet the room. */
export function TitleScreen({ players }: { players: number }) {
  const show = !useEntered()
  const [leaving, setLeaving] = useState(false)
  const [gone, setGone] = useState(!show)
  useEffect(() => {
    if (!show && !gone) {
      setLeaving(true)
      const timer = window.setTimeout(() => setGone(true), 900)
      return () => window.clearTimeout(timer)
    }
  }, [show, gone])
  useEffect(() => {
    if (!show) return
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') enter()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [show])
  if (gone) return null
  return <div className={'title-screen' + (leaving ? ' leaving' : '')} onPointerDown={enter} role="button"
    tabIndex={0} aria-label="Entrar no Magna Games">
    <div className="title-rays" aria-hidden />
    <div className="title-embers" aria-hidden>{Array.from({ length: 18 }, (_, i) =>
      <i key={i} style={{ '--i': i } as React.CSSProperties} />)}</div>
    <img className="title-logo" src="/magna-games.webp" alt="" draggable={false} />
    <h1 className="title-name"><span>Magna</span> <em>Games</em></h1>
    <p className="title-press">Toque para entrar</p>
    {players > 1 && <p className="title-room">{players} na sala</p>}
  </div>
}

function useMix(): Mix {
  return useSyncExternalStore(subscribeMix, getMix)
}

function Slider({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return <label className="opt-slider">
    <span>{label}</span>
    <input type="range" min={0} max={100} value={Math.round(value * 100)}
      style={{ '--p': value * 100 + '%' } as React.CSSProperties}
      onChange={e => onChange(Number(e.target.value) / 100)}
      onPointerUp={() => playSfx('tick')} />
    <b>{Math.round(value * 100)}</b>
  </label>
}

/** The options panel: volumes, the song that is playing and the credits. */
export function AudioMenu() {
  const [open, setOpen] = useState(false)
  const mix = useMix()
  const [track, setTrack] = useState(currentTrack)
  useEffect(() => subscribeTrack(setTrack), [])
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false)
    }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', key)
    }
  }, [open])
  const silent = mix.muted || mix.master === 0
  return <div className="opt" ref={ref}>
    <button className={'quiet opt-btn' + (silent ? ' muted' : '')} aria-label="Opções" title="Opções"
      aria-expanded={open} onClick={() => setOpen(!open)} data-sfx={open ? 'ui_close' : 'ui_open'}>
      {silent ? <VolumeX /> : <Settings2 />}
    </button>
    {open && <div className="opt-panel" role="dialog" aria-label="Opções">
      <div className="opt-head">
        <strong>Opções</strong>
        <button className="icon-btn" aria-label="Fechar" onClick={() => setOpen(false)} data-sfx="ui_close"><X /></button>
      </div>
      <button className={'opt-mute' + (mix.muted ? '' : ' on')} onClick={() => setMix({ muted: !mix.muted })}
        data-sfx="ui_toggle">
        {mix.muted ? <VolumeX /> : <Volume2 />} {mix.muted ? 'Som desligado' : 'Som ligado'}
      </button>
      <fieldset disabled={mix.muted}>
        <Slider label="Geral" value={mix.master} onChange={n => setMix({ master: n })} />
        <Slider label="Música" value={mix.music} onChange={n => setMix({ music: n })} />
        <Slider label="Efeitos" value={mix.sfx} onChange={n => setMix({ sfx: n })} />
        <Slider label="Narradora" value={mix.voice} onChange={n => setMix({ voice: n })} />
      </fieldset>
      {track && <div className="opt-track">
        <div><small>Tocando</small><strong>{track.title}</strong><small>{track.author}</small></div>
        <button className="icon-btn" aria-label="Próxima música" title="Próxima música" onClick={nextTrack}>
          <SkipForward />
        </button>
      </div>}
      <details className="opt-credits">
        <summary>Créditos</summary>
        {CREDITS.map(c => <p key={c.role}><b>{c.role}</b>{c.names}</p>)}
      </details>
    </div>}
  </div>
}

/** Plays a diagonal wipe and a whoosh whenever the scene key changes. */
// The curtain closes over the old screen, the scene swaps behind it, then it opens.
const COVERED_MS = 500
const WIPE_MS = 1000
let wipeIds = 0
type Wipe<T> = { id: number; tone: string; covered: boolean; from: T }

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Holds `value` (what the screen draws) on the old scene while the curtain closes, so
 * the new screen never flashes before the transition. Returns what to draw and the curtain.
 */
export function useSceneTransition<T>(scene: string, tone: string, value: T): [T, ReactNode] {
  const shown = useRef({ scene, value })
  const [wipe, setWipe] = useState<Wipe<T> | null>(null)
  let current = wipe
  if (!current && scene !== shown.current.scene && entered && !automated && !reducedMotion()) {
    // Set during render, so React never commits the new scene uncovered.
    current = { id: ++wipeIds, tone, covered: false, from: shown.current.value }
    setWipe(current)
  }
  const display = current && !current.covered ? current.from : value
  useLayoutEffect(() => {
    if (!current || current.covered) shown.current = { scene, value: display }
  })
  const id = current?.id
  useEffect(() => {
    if (!id) return
    playSfx('whoosh')
    const cover = window.setTimeout(() => setWipe(w => w && w.id === id ? { ...w, covered: true } : w), COVERED_MS)
    const done = window.setTimeout(() => setWipe(w => w && w.id === id ? null : w), WIPE_MS)
    return () => { window.clearTimeout(cover); window.clearTimeout(done) }
  }, [id])
  const curtain = current
    ? <div key={current.id} className={'scene-wipe tone-' + current.tone} aria-hidden><i /><i /><i /></div>
    : null
  return [display, curtain]
}

/** Hover and click sounds for every enabled button, chosen by role. data-sfx overrides, "none" mutes. */
export function useInterfaceSounds() {
  useEffect(() => {
    let lastHover: Element | null = null
    const target = (event: Event) => {
      const el = (event.target as Element | null)?.closest?.('button, [role="button"], summary, a[href], input[type="range"]')
      if (!el || (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return null
      return el
    }
    const over = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      const el = target(event)
      if (!el || el === lastHover || el.getAttribute('data-sfx') === 'none') return
      lastHover = el
      playSfx('ui_hover')
    }
    const out = (event: PointerEvent) => {
      if (target(event) === lastHover) lastHover = null
    }
    const click = (event: MouseEvent) => {
      const el = target(event)
      if (!el || el.matches('input[type="range"]')) return
      const custom = el.getAttribute('data-sfx')
      if (custom === 'none') return
      if (custom) return playSfx(custom as Parameters<typeof playSfx>[0])
      if (el.matches('.primary')) return playSfx('ui_confirm')
      if (el.matches('[aria-pressed]')) return playSfx('ui_toggle')
      if (el.matches('.secondary, .quiet, .icon-btn')) return playSfx('ui_click', { volume: 0.8 })
      playSfx('ui_click')
    }
    document.addEventListener('pointerover', over, { passive: true })
    document.addEventListener('pointerout', out, { passive: true })
    document.addEventListener('click', click, { capture: true, passive: true })
    // Games don't have a browser context menu or drag ghosts, except where you type.
    const menu = (event: MouseEvent) => {
      if (!(event.target as Element).closest('input, textarea, [contenteditable="true"]')) event.preventDefault()
    }
    const drag = (event: DragEvent) => {
      if ((event.target as Element).closest?.('img, a')) event.preventDefault()
    }
    document.addEventListener('contextmenu', menu)
    document.addEventListener('dragstart', drag)
    return () => {
      document.removeEventListener('pointerover', over)
      document.removeEventListener('pointerout', out)
      document.removeEventListener('click', click, { capture: true })
      document.removeEventListener('contextmenu', menu)
      document.removeEventListener('dragstart', drag)
    }
  }, [])
}

export { isUnlocked, onUnlock }
