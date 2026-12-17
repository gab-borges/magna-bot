import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  CalendarDays, Check, Clock3, Compass, Flag, MapPin, Mic, Music, SkipForward,
  Sparkles, Volume2, VolumeX,
} from 'lucide-react'
import type { Player, State } from './types'
import { playTimeGuessrSfx, playTimeGuessrVoice, setTimeGuessrMusicMood, stopTimeGuessrAudio } from './timeguessrAudio'
import type { TimeGuessrMusicMood } from './timeguessrAudio'
import { roundClip } from './engine/audio'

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
  if (phase === 'playing' || phase === 'reveal') return 'playing'
  if (phase === 'final') return 'final'
  return 'off'
}

export function TimeGuessrAudioSync({ state }: { state: State }) {
  const phase = state.phase
  const round = state.round
  const roundId = state.roundId
  const myResult = state.players.find(p => p.id === state.me)?.result
  const myPoints = myResult?.points ?? 0
  const trackVariant = phase === 'lobby' ? 0 : Math.max(0, round - 1)

  useEffect(() => stopTimeGuessrAudio, [])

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
      playTimeGuessrVoice('round', roundClip(round, round === state.settings.rounds))
    } else if (phase === 'reveal' && prev.phase !== 'reveal') {
      const tier = myPoints >= 4000 ? 'reveal_high' : myPoints >= 2000 ? 'reveal_mid' : 'reveal_low'
      playTimeGuessrSfx(tier)
      playTimeGuessrVoice(tier)
    } else if (phase === 'final' && prev.phase !== 'final') {
      playTimeGuessrSfx('victory')
      playTimeGuessrVoice('final')
    }
  }, [phase, roundId, myPoints, state.waiting])

  return null
}

// ---------------------------------------------------------------------------
// Lobby Hero, Era Label, Readiness Pill & Reveal Breakdown
// ---------------------------------------------------------------------------

export function TimeGuessrHero() {
  return <section className="hero tg-hero">
    <div className="hero-copy">
      <div className="overline">Sala de espera</div>
      <h1>Time<span>Guessr</span></h1>
      <p>Onde e quando essa foto foi tirada?</p>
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
