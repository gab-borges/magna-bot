import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  CalendarDays, Check, Clock3, Compass, Flag, MapPin, Mic, Music, SkipForward,
  Sparkles, Volume2, VolumeX,
} from 'lucide-react'
import type { Player, State } from './types'
import {
  getCurrentTimeGuessrTrack, getTimeGuessrAudioSettings, nextTimeGuessrTrack,
  playTimeGuessrSfx, playTimeGuessrVoice, setTimeGuessrMusicMood, stopTimeGuessrAudio,
  subscribeTimeGuessrAudioSettings, subscribeTimeGuessrTrack, unlockTimeGuessrAudio,
  updateTimeGuessrAudioSettings,
} from './timeguessrAudio'
import type {
  TimeGuessrAudioSettings, TimeGuessrMusicMood, TimeGuessrTrackInfo,
} from './timeguessrAudio'

const formatPoints = (n: number) => Math.round(n).toLocaleString('pt-BR')

// ---------------------------------------------------------------------------
// Sound helpers for App.tsx wiring
// ---------------------------------------------------------------------------

export function playTimeGuessrTick(): void {
  playTimeGuessrSfx('tick')
}

export function playTimeGuessrPin(): void {
  playTimeGuessrSfx('pin_drop')
}

export function playTimeGuessrConfirm(): void {
  playTimeGuessrSfx('confirm')
}

// ---------------------------------------------------------------------------
// Audio sync & header audio popover (matching Codenames & Tribunal da WG)
// ---------------------------------------------------------------------------

function timeGuessrMood(phase: State['phase']): TimeGuessrMusicMood {
  if (phase === 'lobby') return 'lobby'
  if (phase === 'playing') return 'playing'
  return 'off'
}

export function TimeGuessrAudioSync({ state }: { state: State }) {
  const phase = state.phase
  const round = state.round
  const roundId = state.roundId
  const myResult = state.players.find(p => p.id === state.me)?.result
  const myPoints = myResult?.points ?? 0
  const trackVariant = phase === 'lobby' ? 0 : Math.max(0, round - 1)

  useEffect(() => {
    const unlock = () => unlockTimeGuessrAudio()
    window.addEventListener('pointerdown', unlock, { passive: true })
    window.addEventListener('keydown', unlock, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      stopTimeGuessrAudio()
    }
  }, [])

  useEffect(() => {
    setTimeGuessrMusicMood(timeGuessrMood(phase), trackVariant)
  }, [phase, trackVariant])

  const prevRef = useRef<{ phase: State['phase']; roundId: string } | null>(null)
  useEffect(() => {
    const prev = prevRef.current
    prevRef.current = { phase, roundId }
    if (!prev) return
    if (prev.phase === phase && prev.roundId === roundId) return

    if (phase === 'playing' && !state.waiting) {
      playTimeGuessrVoice('round')
    } else if (phase === 'reveal' && prev.phase !== 'reveal') {
      const high = myPoints >= 4000
      playTimeGuessrSfx(high ? 'reveal_high' : 'reveal_mid')
      playTimeGuessrVoice(high ? 'reveal_high' : 'reveal_mid')
    } else if (phase === 'final' && prev.phase !== 'final') {
      playTimeGuessrSfx('victory')
      playTimeGuessrVoice('final')
    }
  }, [phase, roundId, myPoints, state.waiting])

  return null
}

export function TimeGuessrAudioControl() {
  const [settings, setSettings] = useState<TimeGuessrAudioSettings>(() => getTimeGuessrAudioSettings())
  const [track, setTrack] = useState<TimeGuessrTrackInfo | null>(() => getCurrentTimeGuessrTrack())
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setSettings(getTimeGuessrAudioSettings())
    return subscribeTimeGuessrAudioSettings(setSettings)
  }, [])

  useEffect(() => {
    setTrack(getCurrentTimeGuessrTrack())
    return subscribeTimeGuessrTrack(setTrack)
  }, [])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const isMuted = !settings.enabled || settings.volume <= 0 || (!settings.music && !settings.sfx && !settings.voice)
  const volPercent = Math.round(settings.volume * 100)

  return <div className="audio-control" ref={wrapRef}>
    <button
      type="button"
      className={'quiet audio-btn' + (isMuted ? ' is-muted' : '')}
      aria-label={isMuted ? 'Áudio mudo - abrir controles' : 'Controles de áudio'}
      aria-expanded={open}
      aria-haspopup="dialog"
      title="Áudio do TimeGuessr"
      onClick={() => {
        unlockTimeGuessrAudio()
        setOpen(v => !v)
      }}
    >
      {isMuted ? <VolumeX /> : <Volume2 />}
      <span>Som</span>
    </button>

    {open && (
      <div className="audio-popover tg-audio-popover" role="dialog" aria-label="Controles de áudio">
        <div className="audio-pop-head">
          <strong>Áudio do TimeGuessr</strong>
          <button
            type="button"
            className={'audio-master-pill' + (settings.enabled ? ' is-on' : '')}
            aria-pressed={settings.enabled}
            onClick={() => {
              unlockTimeGuessrAudio()
              updateTimeGuessrAudioSettings({ enabled: !settings.enabled })
            }}
          >
            {settings.enabled ? <><Volume2 /> Ligado</> : <><VolumeX /> Mudo</>}
          </button>
        </div>

        <div className="audio-toggles">
          <button
            type="button"
            className="audio-toggle-row"
            aria-pressed={settings.enabled && settings.music}
            onClick={() => {
              unlockTimeGuessrAudio()
              if (!settings.enabled) updateTimeGuessrAudioSettings({ enabled: true, music: true })
              else updateTimeGuessrAudioSettings({ music: !settings.music })
            }}
          >
            <span><Music /> Música</span>
            <b className={'audio-state' + (settings.enabled && settings.music ? ' is-on' : '')}>
              {settings.enabled && settings.music ? 'ON' : 'OFF'}
            </b>
          </button>

          <button
            type="button"
            className="audio-toggle-row"
            aria-pressed={settings.enabled && settings.sfx}
            onClick={() => {
              unlockTimeGuessrAudio()
              if (!settings.enabled) updateTimeGuessrAudioSettings({ enabled: true, sfx: true })
              else updateTimeGuessrAudioSettings({ sfx: !settings.sfx })
            }}
          >
            <span><Sparkles /> Efeitos</span>
            <b className={'audio-state' + (settings.enabled && settings.sfx ? ' is-on' : '')}>
              {settings.enabled && settings.sfx ? 'ON' : 'OFF'}
            </b>
          </button>

          <button
            type="button"
            className="audio-toggle-row tg-voice-toggle"
            aria-pressed={settings.enabled && settings.voice}
            onClick={() => {
              unlockTimeGuessrAudio()
              if (!settings.enabled) updateTimeGuessrAudioSettings({ enabled: true, voice: true })
              else updateTimeGuessrAudioSettings({ voice: !settings.voice })
            }}
          >
            <span><Mic /> Narrador (O Magna)</span>
            <b className={'audio-state' + (settings.enabled && settings.voice ? ' is-on' : '')}>
              {settings.enabled && settings.voice ? 'ON' : 'OFF'}
            </b>
          </button>
        </div>

        <label className="audio-volume">
          <span className="audio-volume-head">
            <span>Volume</span>
            <b>{volPercent}%</b>
          </span>
          <input
            type="range"
            min="0"
            max="100"
            step="5"
            aria-label="Volume do áudio"
            value={volPercent}
            style={{ '--vol': volPercent + '%', '--p': volPercent + '%' } as CSSProperties}
            onChange={e => {
              unlockTimeGuessrAudio()
              const nextVol = Number(e.target.value) / 100
              updateTimeGuessrAudioSettings({
                volume: nextVol,
                enabled: nextVol > 0 ? true : settings.enabled,
              })
            }}
          />
        </label>

        {track && (
          <div className="audio-track">
            <div className="audio-track-meta">
              <small>Faixa ({track.index + 1}/{track.total})</small>
              <strong title={track.title}>{track.title}</strong>
            </div>
            {track.total > 1 && (
              <button
                type="button"
                className="audio-track-next"
                aria-label="Próxima faixa"
                title="Trocar faixa"
                onClick={() => {
                  unlockTimeGuessrAudio()
                  if (!settings.enabled || !settings.music) {
                    updateTimeGuessrAudioSettings({ enabled: true, music: true })
                  }
                  nextTimeGuessrTrack()
                }}
              >
                <SkipForward />
                <span>Trocar</span>
              </button>
            )}
          </div>
        )}
      </div>
    )}
  </div>
}

// ---------------------------------------------------------------------------
// Lobby Hero, Era Label, Readiness Pill & Reveal Breakdown
// ---------------------------------------------------------------------------

export function TimeGuessrHero() {
  return <section className="hero tg-hero">
    <div className="hero-copy">
      <div className="overline">Sala de espera</div>
      <h1>Time<span>Guessr</span></h1>
      <p>Descubra onde e em que ano cada foto foi tirada.</p>
      <div className="hero-eras" aria-hidden="true">
        <span>1880</span><i>·</i><span>1930</span><i>·</i><span>1970</span><i>·</i><span>2000</span><i>·</i><span>2026</span>
      </div>
    </div>
    <img className="tg-art" src="/timeguessr-banner.webp" alt="" />
  </section>
}

export function eraLabel(year: number): string {
  if (year < 1900) return 'Séc. XIX'
  if (year >= 2020) return 'Atual'
  return 'Anos ' + Math.floor(year / 10) * 10
}

export function TimeGuessrReadiness({ valid, saved, map, waiting }: {
  valid: boolean
  saved: boolean
  map: boolean
  waiting?: boolean
}) {
  if (waiting) {
    return <div className="tg-readiness is-waiting" role="status" aria-live="polite">
      <Clock3 />
      <span>Aguardando fotos carregarem</span>
    </div>
  }
  if (!valid) {
    return <div className="tg-readiness is-missing" role="status" aria-live="polite">
      {map ? <MapPin /> : <Flag />}
      <span>{map ? 'Falta marcar no mapa' : 'Digite o país'}</span>
    </div>
  }
  if (saved) {
    return <div className="tg-readiness is-saved" role="status" aria-live="polite">
      <Check />
      <span>Palpite salvo - pode ajustar até o fim</span>
    </div>
  }
  return <div className="tg-readiness is-ready" role="status" aria-live="polite">
    <Compass />
    <span>Pronto para confirmar</span>
  </div>
}

export function TimeGuessrRevealScore({ result, answerYear }: {
  result: NonNullable<Player['result']>
  answerYear: number
}) {
  const yearsOff = Math.abs(result.guess.year - answerYear)
  const yearPoints = Math.max(0, 2500 - yearsOff * 100)
  const locationPoints = Math.max(0, result.points - yearPoints)
  const exactYear = yearsOff === 0
  const exactLocation = result.correctCountry || locationPoints >= 2500

  return <div className="tg-breakdown" aria-label="Detalhamento da pontuação">
    <span className={'tg-chip' + (exactLocation ? ' is-exact' : '')}>
      <MapPin />
      <span>Local</span>
      <b>{formatPoints(locationPoints)}</b>
      {exactLocation && <em>Exato!</em>}
    </span>
    <span className={'tg-chip' + (exactYear ? ' is-exact' : '')}>
      <CalendarDays />
      <span>Ano</span>
      <b>{formatPoints(yearPoints)}</b>
      {exactYear && <em>Exato!</em>}
    </span>
  </div>
}
