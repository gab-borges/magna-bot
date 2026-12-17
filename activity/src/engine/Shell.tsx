// The parts that make Magna Games feel like a game and not a web page: the title screen,
// the options panel, scene wipes between screens and the click and hover sounds of every button.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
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
export function SceneWipe({ scene, tone }: { scene: string; tone: string }) {
  const [wipe, setWipe] = useState<{ id: number; tone: string } | null>(null)
  const previous = useRef(scene)
  useEffect(() => {
    if (previous.current === scene) return
    previous.current = scene
    if (automated) return
    playSfx('whoosh')
    setWipe({ id: Date.now(), tone })
    const timer = window.setTimeout(() => setWipe(null), 900)
    return () => window.clearTimeout(timer)
  }, [scene, tone])
  if (!wipe) return null
  return <div key={wipe.id} className={'scene-wipe tone-' + wipe.tone} aria-hidden>
    <i /><i /><i />
  </div>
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
