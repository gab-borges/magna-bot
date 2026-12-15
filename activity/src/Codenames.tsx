import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import {
  Check, ChevronRight, Crosshair, Eye, FastForward, Flame, Infinity as InfinityIcon,
  LayoutGrid, Lightbulb, LockKeyhole, Megaphone, MessagesSquare, Mic, MicOff, Music,
  Pause, RotateCcw, Search, Send, Shuffle, SkipForward, Skull, Snowflake, Sparkles, Star,
  Trophy, Volume2, VolumeX, X,
} from 'lucide-react'
import Avatar from './Avatar'
import Stepper from './Stepper'
import type { AppProps, Codenames, CodenamesSide, CodenamesStep, Player, State, Team } from './types'
import {
  getCodenamesAudioSettings, getCurrentCodenamesTrack, nextCodenamesTrack,
  playCodenamesSfx, playCodenamesVoice, setCodenamesMusicMood, stopCodenamesAudio,
  subscribeCodenamesAudioSettings, subscribeCodenamesTrack, unlockCodenamesAudio,
  updateCodenamesAudioSettings,
} from './codenamesAudio'
import type { CodenamesAudioSettings, CodenamesMusicMood, CodenamesTrackInfo } from './codenamesAudio'
import { PhaseStinger, burstFromElement, emitBurst, emitConfetti, emitShockwave } from './GameFx'
import type { StingerSpec } from './GameFx'

export const TITLE = 'Codenames'
const TEAMS: Team[] = ['red', 'blue']
const NAMES: Record<Team, string> = { red: 'Vermelho', blue: 'Azul' }
const MIN_PLAYERS = 4
const MAX_PLAYERS = 16
const TARGETS = 3
// Board sizes the host can pick, as columns × rows.
const GRIDS: Record<number, [number, number]> = { 12: [4, 3], 16: [4, 4], 20: [5, 4], 25: [5, 5] }
const grid = (size: number) => GRIDS[size] ?? [Math.ceil(Math.sqrt(size)), Math.ceil(size / Math.ceil(Math.sqrt(size)))]
const words = (n: number) => n + (n === 1 ? ' palavra' : ' palavras')
const STEP_ORDER: CodenamesStep[] = ['hint', 'intercept', 'guess', 'reveal']
export const STEPS: Record<CodenamesStep, string> = {
  hint: 'Pistas', intercept: 'Interceptação', guess: 'Debate', reveal: 'Apuração',
}
const rival = (team: Team): Team => team === 'red' ? 'blue' : 'red'
const total = (cn: Codenames, team: Team) => cn.score[team].guesses + cn.score[team].intercepts
const points = (n: number) => n + (n === 1 ? ' pt' : ' pts')
const duration = (s: number) => s < 60 ? s + 's' : Math.floor(s / 60) + 'min' + (s % 60 ? String(s % 60).padStart(2, '0') : '')
const isHost = (state: State) => state.me === state.host
const hostName = (state: State) => state.players.find(p => p.id === state.host)?.name ?? 'o anfitrião'

export function TeamIcon({ team }: { team: Team }) {
  return team === 'red' ? <Flame /> : <Snowflake />
}

function TeamChip({ team }: { team: Team }) {
  return <span className={'cn-chip cn-' + team}><TeamIcon team={team} />{NAMES[team]}</span>
}

function rolePortrait(role?: 'captain' | 'speaker' | 'investigator'): string | null {
  switch (role) {
    case 'captain': return '/codenames-role-captain.webp'
    case 'speaker': return '/codenames-role-speaker.webp'
    case 'investigator': return '/codenames-role-investigator.webp'
    default: return null
  }
}

// Same comparison as the server: case, accents, hyphens and Portuguese plurals.
const fold = (text: string) => text.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
function forms(key: string): Set<string> {
  const out = new Set([key, key + 's', key + 'es'])
  if (key.length > 3 && key.endsWith('ao')) {
    const stem = key.slice(0, -2)
    out.add(stem + 'oes')
    out.add(stem + 'aes')
    out.add(stem + 'aos')
  }
  if (key.length > 2 && key.endsWith('m')) out.add(key.slice(0, -1) + 'ns')
  if (key.length > 3 && (key.endsWith('al') || key.endsWith('el') || key.endsWith('ol') || key.endsWith('ul'))) {
    out.add(key.slice(0, -1) + 'is')
  }
  return out
}
function same(a: string, b: string): boolean {
  const fb = forms(b)
  for (const x of forms(a)) if (fb.has(x)) return true
  return false
}

function clueProblem(text: string, board: string[]) {
  const value = text.trim()
  if (!value) return ''
  if (/\s/.test(value)) return 'A pista precisa ser uma palavra só.'
  if (!/^[\p{L}\p{N}'’.-]+$/u.test(value) || !fold(value)) return 'Use só letras, números e hífen.'
  const word = board.find(word => same(fold(value), fold(word)))
  return word ? word.toUpperCase() + ' está no tabuleiro.' : ''
}

export function codenamesLimit(players: Player[], cn: Codenames) {
  const online = players.filter(p => p.online)
  const missing = MIN_PLAYERS - online.length
  if (missing > 0) return missing === 1 ? 'Falta 1 jogador para começar.' : `Faltam ${missing} jogadores para começar.`
  if (online.length > MAX_PLAYERS) return `A sala comporta até ${MAX_PLAYERS} jogadores em ${TITLE}.`
  const count = { red: 0, blue: 0 }
  let free = 0
  for (const p of online) {
    const team = cn.teams[p.id]
    if (team) count[team]++
    else free++
  }
  // Whoever has no team is dealt into the smaller one when the match starts.
  for (; free > 0; free--) count[count.red <= count.blue ? 'red' : 'blue']++
  return Math.min(count.red, count.blue) < 2 ? 'Cada time precisa de pelo menos 2 pessoas.' : ''
}

// ---------------------------------------------------------------------------
// Audio sync & header audio popover (matching Tribunal da WG)
// ---------------------------------------------------------------------------

function codenamesMood(phase: State['phase'], paused?: boolean): CodenamesMusicMood {
  if (paused) return 'off'
  if (phase === 'lobby') return 'lobby'
  if (phase === 'hint') return 'hint'
  if (phase === 'intercept') return 'intercept'
  if (phase === 'guess') return 'guess'
  return 'off'
}

export function CodenamesAudioSync({ state }: { state: State }) {
  const phase = state.phase
  const round = state.round
  const roundId = state.roundId
  const cn = state.codenames
  const paused = !!cn?.paused
  const myTeam = cn?.me?.team
  const myPoints = myTeam && cn?.result ? cn.result[myTeam].points : null
  const myIntercepted = myTeam && cn?.result ? cn.result[myTeam].intercepted : false
  const myBlack = myTeam && cn?.result ? cn.result[myTeam].black : false
  const winner = cn?.winner
  const trackVariant = phase === 'lobby' ? 0 : Math.max(0, round - 1)

  useEffect(() => {
    const unlock = () => unlockCodenamesAudio()
    window.addEventListener('pointerdown', unlock, { passive: true })
    window.addEventListener('keydown', unlock, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      stopCodenamesAudio()
    }
  }, [])

  useEffect(() => {
    setCodenamesMusicMood(codenamesMood(phase, paused), trackVariant)
  }, [phase, paused, trackVariant])

  const prevRef = useRef<{ phase: State['phase']; roundId: string } | null>(null)
  useEffect(() => {
    const prev = prevRef.current
    prevRef.current = { phase, roundId }
    if (!prev) return
    if (prev.phase === phase && prev.roundId === roundId) return

    if (phase === 'hint') {
      playCodenamesVoice('hint')
    } else if (phase === 'intercept' && prev.phase === 'hint') {
      playCodenamesSfx('clues_reveal')
      playCodenamesVoice('intercept')
    } else if (phase === 'guess' && prev.phase === 'intercept') {
      playCodenamesSfx('intercept_lock')
      playCodenamesVoice('guess')
    } else if (phase === 'reveal' && prev.phase !== 'reveal') {
      playCodenamesSfx(!myBlack && (myIntercepted || (myPoints !== null && myPoints >= 2)) ? 'reveal_good' : 'reveal_even')
      playCodenamesVoice('reveal')
    } else if (phase === 'final' && prev.phase !== 'final') {
      playCodenamesSfx('victory')
      playCodenamesVoice(winner === 'red' ? 'red_wins' : winner === 'blue' ? 'blue_wins' : 'tie')
    }
  }, [phase, roundId, myPoints, myIntercepted, myBlack, winner])

  return null
}

export function CodenamesAudioControl() {
  const [settings, setSettings] = useState<CodenamesAudioSettings>(() => getCodenamesAudioSettings())
  const [track, setTrack] = useState<CodenamesTrackInfo | null>(() => getCurrentCodenamesTrack())
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setSettings(getCodenamesAudioSettings())
    return subscribeCodenamesAudioSettings(setSettings)
  }, [])
  useEffect(() => {
    setTrack(getCurrentCodenamesTrack())
    return subscribeCodenamesTrack(setTrack)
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
      title="Áudio do Codenames"
      onClick={() => {
        unlockCodenamesAudio()
        setOpen(v => !v)
      }}
    >
      {isMuted ? <VolumeX /> : <Volume2 />}
      <span>Som</span>
    </button>

    {open && (
      <div className="audio-popover cn-audio-popover" role="dialog" aria-label="Controles de áudio">
        <div className="audio-pop-head">
          <strong>Áudio do Codenames</strong>
          <button
            type="button"
            className={'audio-master-pill' + (settings.enabled ? ' is-on' : '')}
            aria-pressed={settings.enabled}
            onClick={() => {
              unlockCodenamesAudio()
              updateCodenamesAudioSettings({ enabled: !settings.enabled })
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
              unlockCodenamesAudio()
              if (!settings.enabled) updateCodenamesAudioSettings({ enabled: true, music: true })
              else updateCodenamesAudioSettings({ music: !settings.music })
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
              unlockCodenamesAudio()
              if (!settings.enabled) updateCodenamesAudioSettings({ enabled: true, sfx: true })
              else updateCodenamesAudioSettings({ sfx: !settings.sfx })
            }}
          >
            <span><Sparkles /> Efeitos</span>
            <b className={'audio-state' + (settings.enabled && settings.sfx ? ' is-on' : '')}>
              {settings.enabled && settings.sfx ? 'ON' : 'OFF'}
            </b>
          </button>

          <button
            type="button"
            className="audio-toggle-row cn-voice-toggle"
            aria-pressed={settings.enabled && settings.voice}
            onClick={() => {
              unlockCodenamesAudio()
              if (!settings.enabled) updateCodenamesAudioSettings({ enabled: true, voice: true })
              else updateCodenamesAudioSettings({ voice: !settings.voice })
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
            style={{ '--p': volPercent + '%' } as CSSProperties}
            onChange={e => {
              unlockCodenamesAudio()
              const nextVol = Number(e.target.value) / 100
              updateCodenamesAudioSettings({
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
                  unlockCodenamesAudio()
                  nextCodenamesTrack()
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
// Lobby Hero, Instructions, Settings & Teams
// ---------------------------------------------------------------------------

export function CodenamesHero() {
  return <section className="hero cn-hero">
    <div className="hero-copy">
      <div className="overline">Sala de espera</div>
      <h1>Code<span>names</span></h1>
      <p>Uma palavra de pista, três alvos secretos e o outro time tentando interceptar.</p>
      <div className="hero-eras">4 a 16 jogadores <i>·</i> 2 times <i>·</i> Simultâneo</div>
    </div>
    <img className="cn-art" src="/conexoes-banner.webp" alt="" />
  </section>
}

export function CodenamesInstructions() {
  return <section className="instructions">
    <div><LockKeyhole /><p><b>Três alvos secretos por time</b>
      Todos veem o mesmo tabuleiro. Só o capitão de cada time vê os 3 alvos do próprio time, que sempre têm ligação entre si.</p></div>
    <div><Lightbulb /><p><b>Uma palavra de pista e um número</b>
      Os dois capitães escrevem ao mesmo tempo e dizem para quantas palavras, de 1 a 3, é a pista. As pistas são reveladas juntas, e o outro time também lê.</p></div>
    <div><Crosshair /><p><b>Interceptação em silêncio</b>
      Ninguém fala na call! Olhe a pista do adversário e aposte em 1 palavra que você acha que é alvo dele.</p></div>
    <div><MessagesSquare /><p><b>Debate e palpites na call</b>
      Agora vale falar! Investigadores sugerem com cliques e o porta-voz confirma quantas palavras a pista disser. Errar não tira ponto, e o capitão faz cara de paisagem.</p></div>
    <div><Skull /><p><b>Cuidado com a carta preta</b>
      Só os capitães sabem qual é. O time que marcar a carta preta, no palpite ou na interceptação, perde a partida na hora.</p></div>
    <div><Trophy /><p><b>Até 5 pontos por rodada</b>
      Cada alvo certo vale 1 ponto. Acertar todas as palavras da pista vale +1, e a interceptação certa vale +1. Empate no fim leva a uma rodada extra.</p></div>
  </section>
}

export function CodenamesSettings({ cn, send, disabled }: {
  cn: Codenames; send: AppProps['send']; disabled: boolean
}) {
  type Options = { rounds: number; pace: Codenames['pace']; size: number; black: boolean }
  const configure = (change: Partial<Options>) => send({
    type: 'codenamesSettings', rounds: cn.rounds, pace: cn.pace, size: cn.size, black: cn.blackCard, ...change,
  })
  const { hint, intercept, guess } = cn.seconds
  const paceSummary = cn.pace === 'free'
    ? 'Sem limite de tempo: avança quando os dois times concluírem.'
    : `Pista ${duration(hint)} · interceptação ${duration(intercept)} · debate ${duration(guess)}`
  return <fieldset disabled={disabled}>
    <div className="settings-row">
      <div>
        <h3>Rodadas</h3>
        <Stepper name="rodadas" value={cn.rounds} min={1} max={10} onChange={rounds => configure({ rounds })} />
      </div>
      <div className="cn-team-setting">
        <h3>Times</h3>
        <button type="button" className="cn-shuffle" onClick={() => send({ type: 'shuffleTeams' })}>
          <Shuffle /> Sortear
        </button>
      </div>
    </div>
    <div>
      <h3>Ritmo</h3>
      <div className="toggle cn-pace-toggle">
        <button aria-pressed={cn.pace === 'normal'} onClick={() => configure({ pace: 'normal' })}>Padrão</button>
        <button aria-pressed={cn.pace === 'relaxed'} onClick={() => configure({ pace: 'relaxed' })}>Com calma</button>
        <button aria-pressed={cn.pace === 'free'} onClick={() => configure({ pace: 'free' })}>Sem tempo</button>
      </div>
      <p className="cn-hint">{paceSummary}</p>
    </div>
    <div className="settings-row cn-board-settings">
      <div>
        <h3>Palavras</h3>
        <div className="toggle cn-size-toggle" role="group" aria-label="Palavras no tabuleiro">
          {Object.keys(GRIDS).map(Number).map(size => <button key={size} aria-pressed={cn.size === size}
            onClick={() => configure({ size })}>{size}</button>)}
        </div>
      </div>
      <div>
        <h3>Carta preta</h3>
        <div className="toggle" role="group" aria-label="Carta preta">
          <button aria-pressed={cn.blackCard} onClick={() => configure({ black: true })}><Skull />Com</button>
          <button aria-pressed={!cn.blackCard} onClick={() => configure({ black: false })}>Sem</button>
        </div>
      </div>
    </div>
  </fieldset>
}

export function CodenamesTeams({ state, send, connected }: Pick<AppProps, 'state' | 'send' | 'connected'>) {
  const cn = state.codenames!
  const mine = cn.teams[state.me]
  const free = state.players.filter(p => !cn.teams[p.id])
  return <div className="cn-lobby-teams">
    <div className="cn-columns">
      {TEAMS.map(team => {
        const members = state.players.filter(p => cn.teams[p.id] === team)
        return <section key={team} className={'cn-column cn-' + team} aria-label={'Time ' + NAMES[team]}>
          <h3><TeamIcon team={team} /> {NAMES[team]} <span className="count">{members.length}</span></h3>
          <div className="players">
            {members.map(p => <div key={p.id} className={'player' + (p.online ? '' : ' offline')}>
              <Avatar player={p} />
              <strong>{p.name}</strong>
              {p.id === state.me && <small>Você</small>}
            </div>)}
            {!members.length && <small className="cn-empty">Ninguém ainda</small>}
          </div>
          <button className="cn-join" disabled={!connected || mine === team}
            onClick={() => send({ type: 'team', team })}>
            {mine === team ? <><Check /> Seu time</> : 'Entrar'}
          </button>
        </section>
      })}
    </div>
    {free.length > 0 && <small className="cn-free">
      Sem time: {free.map(p => p.name).join(', ')}. Quem não escolher entra no time menor.
    </small>}
  </div>
}

// ---------------------------------------------------------------------------
// Match Components: Clock, Scoreline, Board, Brief, Roster
// ---------------------------------------------------------------------------

// Counts down locally from each server update, ending early by this player's round trip.
function useRemaining(state: State, latency: number | null) {
  const paused = !!state.codenames?.paused
  const end = useMemo(() => performance.now() + state.remaining - Math.min(latency ?? 0, 3000), [state])
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    setNow(performance.now())
    if (paused || !state.remaining) return
    const timer = window.setInterval(() => setNow(performance.now()), 200)
    return () => window.clearInterval(timer)
  }, [end, paused])
  return paused ? state.remaining : Math.max(0, end - now)
}

function Clock({ ms, seconds, paused, label }: { ms: number; seconds: number; paused: boolean; label: string }) {
  const untimed = seconds <= 0
  const secs = untimed ? 0 : Math.ceil(ms / 1000)
  const lastTick = useRef<number | null>(null)
  useEffect(() => {
    if (untimed || paused || secs <= 0 || secs > 5) {
      lastTick.current = null
      return
    }
    if (lastTick.current !== secs) {
      lastTick.current = secs
      playCodenamesSfx('tick')
    }
  }, [secs, paused, untimed])

  if (untimed) {
    return <div className={'cn-clock cn-untimed' + (paused ? ' is-paused' : '')}>
      <span className="cn-ring" role="status" aria-label={paused ? 'Partida pausada' : 'Sem limite de tempo'}>
        {paused ? <Pause /> : <InfinityIcon />}
      </span>
      <small>{paused ? 'Pausa' : label}</small>
    </div>
  }

  const text = secs >= 60 ? Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0') : String(secs)
  return <div className={'cn-clock' + (!paused && secs <= 5 ? ' urgent' : '')}
    style={{ '--share': Math.min(1, ms / (seconds * 1000)) } as CSSProperties}>
    <span className="cn-ring" role="timer" aria-label={paused ? 'Tempo pausado' : secs + ' segundos'}>
      {paused ? <Pause /> : <b>{text}</b>}
    </span>
    <small>{paused ? 'Pausa' : label}</small>
  </div>
}

type View = AppProps & {
  cn: Codenames; step: CodenamesStep; board: string[]; sides: Record<Team, CodenamesSide>
  byId: Map<string, Player>; team?: Team; side?: CodenamesSide
}

function Scoreline({ view, ms }: { view: View; ms: number }) {
  const { cn, step, sides, byId } = view
  const { result } = cn
  const card = (team: Team) => {
    const side = sides[team]
    const own = view.team === team
    const isInterceptTarget = step === 'intercept' && !!view.team && !own
    const isActiveFocus = (step === 'hint' || step === 'guess') && own
    const clue = step === 'hint' ? (own && cn.myClue) || null : side.clue
    const count = step === 'hint' ? (own ? cn.myCount : null) : side.count
    const out = step === 'reveal' && result![team].black
    const status = step === 'hint' ? (side.sent ? 'Pista enviada' : 'Escrevendo…')
      : step === 'intercept' ? (side.locked ? 'Aposta travada' : 'Interceptando…')
      : step === 'guess' ? (side.confirmed ? 'Palpites confirmados' : 'Debatendo…')
      : '+' + points(result![team].points) + ' na rodada'
    const captain = byId.get(side.captain)
    return <div className={'cn-clue-card cn-' + team
      + (isActiveFocus ? ' mine' : '')
      + (isInterceptTarget ? ' target-clue' : '') + (out ? ' out' : '')}>
      <div className="cn-clue-head">
        <TeamIcon team={team} />
        <span className="cn-team-name">{NAMES[team]}</span>
        {isInterceptTarget && <em className="cn-aim-tag"><Crosshair /> Alvo</em>}
        <b>{points(total(cn, team))}</b>
      </div>
      <strong className={'cn-clue' + (clue ? '' : ' empty')} aria-live="polite">
        {clue ?? (step === 'hint' ? '• • •' : 'Sem pista')}
        {clue && count ? <ClueCount n={count} /> : null}
      </strong>
      <small>{captain && <Avatar player={captain} />}<span>{out ? 'Pegou a carta preta' : status}</span></small>
    </div>
  }
  const center = step === 'reveal'
    ? <div className="cn-clock cn-final-score"><span className="cn-ring"><b>{result!.red.points}×{result!.blue.points}</b></span>
      <small>{cn.tiebreak ? 'Rodada extra' : 'Rodada ' + view.state.round}</small></div>
    : <Clock ms={ms} seconds={cn.seconds[step]} paused={cn.paused} label={STEPS[step]} />
  return <section className="cn-scoreline" aria-label="Pistas e placar">
    {card('red')}{center}{card('blue')}
  </section>
}

function ClueCount({ n }: { n: number }) {
  return <span className="cn-clue-count" title={'Pista para ' + words(n)} aria-label={'para ' + words(n)}>{n}</span>
}

function Constellation({ team, indices, cols, faint }: { team: Team; indices: number[]; cols: number; faint?: boolean }) {
  const points = indices.map(i => `${i % cols + 0.5},${Math.floor(i / cols) + 0.5}`).join(' ')
  return <polygon className={'cn-line cn-' + team + (faint ? ' faint' : '')} points={points} />
}

type Mode = 'intercept' | 'pick' | 'suggest' | null

function Board({ view, mode }: { view: View; mode: Mode }) {
  const { cn, board, byId, state, send, team, side } = view
  const { result } = cn
  const picks = cn.picks ?? []
  const limit = side?.count || TARGETS
  const [cols, rows] = grid(board.length)
  const fans = (i: number) => Object.entries(cn.suggestions ?? {})
    .filter(([, marks]) => marks.includes(i)).flatMap(([uid]) => byId.get(uid) ?? [])
  function choose(index: number) {
    playCodenamesSfx('card_tap')
    if (mode === 'intercept') send({ type: 'intercept', index: cn.intercept === index ? null : index, roundId: state.roundId })
    else if (mode) send({ type: mode, index, roundId: state.roundId })
  }
  return <section className="cn-board" aria-label="Tabuleiro">
    <div className={'cn-grid' + (mode ? ' choosing' : '')} style={{ '--cols': cols, '--rows': rows } as CSSProperties}>
      <svg className="cn-lines" viewBox={`0 0 ${cols} ${rows}`} preserveAspectRatio="none" aria-hidden="true">
        {result ? TEAMS.map(t => <Constellation key={t} team={t} indices={result[t].targets} cols={cols} />)
          : cn.targets && team && <Constellation team={team} indices={cn.targets} cols={cols} faint />}
      </svg>
      {board.map((word, i) => {
        const owner = result ? TEAMS.find(t => result[t].targets.includes(i)) : cn.targets?.includes(i) ? team : undefined
        const picked = !result && picks.includes(i)
        const aimed = !result && cn.intercept === i
        const backers = fans(i)
        const mine = !!cn.suggestions?.[state.me]?.includes(i)
        const black = cn.black === i
        const full = mode === 'pick' && !picked && picks.length >= limit
        const pressed = mode === 'pick' ? picked : mode === 'intercept' ? aimed : mode === 'suggest' ? mine : undefined
        const marks = result ? TEAMS.flatMap(t => [
          ...(result[t].picks.includes(i) ? [{ team: t, aim: false, ok: result[t].hits.includes(i) }] : []),
          ...(result[t].intercept === i ? [{ team: t, aim: true, ok: result[t].intercepted }] : []),
        ]) : []
        const className = 'cn-card' + (owner ? ' cn-' + owner + (result ? ' owned' : ' target')
          : black ? ' black' : result ? ' decoy' : '')
          + (picked ? ' picked' : '') + (aimed ? ' aimed' : '') + (mine ? ' backed' : '')
        const content = <>
          <span className="cn-word" style={{ '--len': Math.max(5, word.length) } as CSSProperties}>{word}</span>
          {owner && <span className="cn-owner" title={result ? 'Alvo do ' + NAMES[owner] : 'Alvo do seu time'}>
            <TeamIcon team={owner} /></span>}
          {black && <span className="cn-owner" title="Carta preta: quem marcar perde a partida"><Skull /></span>}
          {(picked || aimed) && <span className="cn-badge" title={picked ? 'Palpite do time' : 'Aposta de interceptação'}>
            {picked ? <Check /> : <Crosshair />}</span>}
          {backers.length > 0 && <span className="cn-fans" title={'Sugerida por ' + backers.map(p => p.name).join(', ')}>
            {backers.slice(0, 3).map(p => <Avatar key={p.id} player={p} />)}
            {backers.length > 3 && <b>+{backers.length - 3}</b>}
          </span>}
          {marks.length > 0 && <span className="cn-marks">{marks.map(m =>
            <span key={m.team + m.aim} className={'cn-mark cn-' + m.team + (m.ok ? ' ok' : ' miss')}
              title={(m.aim ? 'Interceptação do ' : 'Palpite do ') + NAMES[m.team] + (m.ok ? ': acertou' : ': errou')}>
              {m.aim ? <Crosshair /> : <TeamIcon team={m.team} />}{m.ok ? <Check /> : <X />}
            </span>)}</span>}
        </>
        return <div className="cn-cell" key={i}>
          {mode ? <button className={className} aria-pressed={pressed} disabled={full}
            onClick={() => choose(i)}>{content}</button>
            : <div className={className}>{content}</div>}
        </div>
      })}
    </div>
  </section>
}

function Words({ indices, board, empty }: { indices: number[]; board: string[]; empty: string }) {
  return <span className="cn-words">
    {indices.length ? indices.map(i => <b key={i}>{board[i]}</b>) : <i>{empty}</i>}
  </span>
}

function StepBar({ step }: { step: CodenamesStep }) {
  const current = STEP_ORDER.indexOf(step)
  return <ol className="cn-steps" aria-label="Etapas da rodada">
    {STEP_ORDER.map((s, idx) => <li key={s} className={idx < current ? 'done' : idx === current ? 'active' : ''}>
      <span>{STEPS[s]}</span>
    </li>)}
  </ol>
}

function ClueForm({ view }: { view: View }) {
  const { board, send, state, connected, error, cn } = view
  const [text, setText] = useState('')
  const [count, setCount] = useState(TARGETS)
  const [sending, setSending] = useState(false)
  useEffect(() => { if (error || !connected) setSending(false) }, [error, connected])
  const problem = clueProblem(text, board)
  const clue = text.trim()
  return <form className="cn-clue-form" onSubmit={e => {
    e.preventDefault()
    if (!clue || problem) return
    setSending(true)
    playCodenamesSfx('clue_send')
    send({ type: 'clue', clue, count, roundId: state.roundId })
  }}>
    <input aria-label="Sua pista" placeholder="Digite 1 palavra de pista" maxLength={24} value={text} autoComplete="off"
      spellCheck={false} enterKeyHint="send" onChange={e => setText(e.target.value)} />
    {problem && <small className="cn-problem" role="status">{problem}</small>}
    <div className="cn-count-row">
      <small>Para quantas?</small>
      <div className="toggle cn-count-toggle" role="group" aria-label="Para quantas palavras">
        {Array.from({ length: TARGETS }, (_, i) => i + 1).map(n => <button key={n} type="button"
          aria-pressed={count === n} aria-label={'Para ' + words(n)} onClick={() => setCount(n)}>{n}</button>)}
      </div>
    </div>
    <button className="primary" disabled={!connected || cn.paused || !clue || !!problem || sending}>
      Enviar pista <Send />
    </button>
  </form>
}

function JoinButtons({ view, teams, label }: { view: View; teams: Team[]; label: (team: Team) => string }) {
  const { send, connected, cn, state, step } = view
  // Mid-round choices wait in pending; between rounds they change the team at once.
  const chosen = step === 'reveal' ? cn.teams[state.me] : cn.pending[state.me]
  return <div className="cn-join-row">
    {teams.map(team => <button key={team} className={'secondary cn-' + team} disabled={!connected}
      aria-pressed={chosen === team} onClick={() => send({ type: 'team', team })}>
      <TeamIcon team={team} /> {label(team)}
    </button>)}
  </div>
}

function Tally({ view }: { view: View }) {
  const { cn, board, sides } = view
  const result = cn.result!
  return <div className="cn-tally">
    {TEAMS.map(team => {
      const r = result[team]
      const { clue, count } = sides[team]
      return <div key={team} className={'cn-tally-team cn-' + team + (r.black ? ' out' : '')}>
        <h3>
          <TeamIcon team={team} />
          <span>{NAMES[team]}</span>
          <em className="cn-tally-clue">{clue ?? 'Sem pista'}{clue && count ? <ClueCount n={count} /> : null}</em>
          <b>+{r.points}</b>
        </h3>
        {r.black && <p className="cn-tally-black"><Skull /> Pegou a carta preta e está fora</p>}
        <p className="cn-tally-targets"><small>Alvos</small><span className="cn-words">
          {r.targets.map(i => <b key={i} className="target-word">{board[i]}</b>)}
        </span></p>
        <p><small>Palpites</small><span className="cn-words">
          {r.picks.length ? r.picks.map(i => <b key={i} className={r.hits.includes(i) ? 'ok' : i === cn.black ? 'black' : 'miss'}>
            {r.hits.includes(i) ? <Check /> : i === cn.black ? <Skull /> : <X />}{board[i]}</b>) : <i>Nenhum</i>}
        </span></p>
        {r.perfect && <p className="cn-tally-perfect"><Sparkles /> Pista certeira: +1</p>}
        <p><small>Interceptação</small><span className="cn-words">
          {r.intercept === null ? <i>Nenhuma</i> : <b className={r.intercepted ? 'ok' : r.intercept === cn.black ? 'black' : 'miss'}>
            {r.intercepted ? <Check /> : r.intercept === cn.black ? <Skull /> : <X />}{board[r.intercept]}</b>}
        </span></p>
      </div>
    })}
  </div>
}

function Brief({ view }: { view: View }) {
  const { cn, step, state, send, connected, byId, team, side, sides, board } = view
  const me = cn.me
  const name = (uid?: string) => uid === state.me ? 'você' : byId.get(uid ?? '')?.name ?? 'alguém'
  const enemyTeam = team ? rival(team) : undefined
  const enemy = enemyTeam && NAMES[enemyTeam]
  const rivalClue = enemyTeam ? sides[enemyTeam].clue : null
  const rivalCount = enemyTeam ? sides[enemyTeam].count : null
  const ownClue = team ? sides[team].clue : null
  const limit = side?.count || TARGETS
  const blackWarning = cn.blackCard
    ? <p className="cn-black-note"><Skull /> Cuidado: marcar a carta preta elimina o time.</p> : null

  let icon: ReactNode = <Eye />
  let role = 'Assistindo'
  if (me) {
    icon = me.role === 'captain' ? <Star /> : me.role === 'speaker' ? <Megaphone /> : <Search />
    role = me.role === 'captain' ? 'Capitão' : me.role === 'speaker' ? 'Porta-voz' : 'Investigador'
  }
  const portrait = rolePortrait(me?.role)

  // Clear voice-call speaking badge so nobody accidentally blurts out during silence!
  let voiceBadge: { talk: boolean; label: string } | null = null
  if (me && !cn.paused) {
    if (step === 'hint') voiceBadge = { talk: false, label: 'Silêncio - pensando' }
    else if (step === 'intercept') voiceBadge = { talk: false, label: 'Silêncio na call' }
    else if (step === 'guess') {
      voiceBadge = me.role === 'captain'
        ? { talk: false, label: 'Silêncio - cara de paisagem' }
        : { talk: true, label: 'Pode falar na call' }
    }
  }

  let title: string
  let text: ReactNode
  let focus: ReactNode = null
  let action: ReactNode = null

  if (step === 'reveal') {
    const last = state.round >= cn.rounds || cn.eliminated.length > 0
    const tie = total(cn, 'red') === total(cn, 'blue')
    const out = cn.eliminated
    title = out.length === 2 ? 'Os dois times pegaram a carta preta'
      : out.length ? 'O ' + NAMES[out[0]] + ' pegou a carta preta'
      : cn.tiebreak ? 'Apuração da rodada extra' : 'Apuração da rodada'
    text = <>
      {out.length > 0 && <p className="cn-black-note">{out.length === 2
        ? <><Skull /> Fim de jogo: o placar decide.</>
        : <><Skull /> Fim de jogo: vitória do {NAMES[rival(out[0])]}.</>}</p>}
      <Tally view={view} />
    </>
    action = isHost(state)
      ? <button className="primary" disabled={!connected} onClick={() => send({ type: 'next', roundId: state.roundId })}>
        {!last ? 'Próxima rodada' : !out.length && !cn.tiebreak && tie ? 'Rodada de desempate' : 'Ver placar final'} <ChevronRight />
      </button>
      : <p className="wait">Aguardando {hostName(state)} continuar</p>
  } else if (cn.paused) {
    const short = cn.short ?? []
    const present = (s: CodenamesSide) => s.members.filter(uid => byId.get(uid)?.online).length
    const canCover = short.filter(t => !side || (team !== t && me?.role !== 'captain' && present(side) >= 3))
    title = 'Partida pausada'
    text = <>{short.length > 1 ? 'Os dois times precisam' : 'O time ' + NAMES[short[0]] + ' precisa'} de pelo menos
      2 pessoas conectadas. A rodada retoma quando alguém reconectar ou entrar.</>
    if (canCover.length) action = <JoinButtons view={view} teams={canCover} label={t => 'Entrar no ' + NAMES[t]} />
  } else if (!me || !side || !team) {
    const pending = cn.pending[state.me]
    title = 'Você assiste esta rodada'
    text = pending ? <>Você entra no time {NAMES[pending]} na próxima rodada.</>
      : 'Escolha um time para jogar a partir da próxima rodada. Os alvos ficam escondidos para você.'
    action = <JoinButtons view={view} teams={TEAMS} label={t => 'Jogar no ' + NAMES[t]} />
  } else if (step === 'hint') {
    if (me.role === 'captain' && !side.sent) {
      title = 'Sua vez de dar a pista'
      text = <>Digite <b>1 palavra</b> e diga para quantos alvos ela vale. Se o time acertar todos, ganha +1. O time {enemy} também vai ler!
        {cn.black !== undefined && <> Fuja de <b>{board[cn.black].toUpperCase()}</b>, a carta preta.</>}</>
      if (cn.targets && cn.targets.length > 0) {
        focus = <div className={'cn-focus-box cn-' + team}>
          <small>Seus 3 alvos secretos</small>
          <Words indices={cn.targets} board={board} empty="" />
        </div>
      }
      action = <ClueForm view={view} />
    } else if (me.role === 'captain') {
      title = 'Pista enviada'
      text = <>As duas pistas serão reveladas juntas. A partir de agora, cara de paisagem.</>
      if (cn.myClue) {
        focus = <div className={'cn-focus-box cn-' + team}>
          <small>Sua pista secreta</small>
          <strong className="cn-focus-clue">{cn.myClue}{cn.myCount ? <ClueCount n={cn.myCount} /> : null}</strong>
        </div>
      }
    } else {
      title = 'Capitães criando pistas'
      text = <>{name(side.captain)} está escrevendo a pista do seu time. As duas pistas aparecem juntas quando ambos confirmarem.</>
    }
  } else if (step === 'intercept') {
    const aim = cn.intercept ?? null
    focus = <div className={'cn-focus-box cn-' + enemyTeam}>
      <small><Crosshair /> Pista do {enemy} (alvo)</small>
      <strong className={'cn-focus-clue' + (rivalClue ? '' : ' muted')}>
        {rivalClue ?? 'Sem pista'}{rivalClue && rivalCount ? <ClueCount n={rivalCount} /> : null}
      </strong>
    </div>
    if (me.role === 'speaker' && !side.locked) {
      title = 'Intercepte o time ' + enemy
      text = rivalClue
        ? <>Leia a pista <b>{rivalClue.toUpperCase()}</b> e clique em 1 palavra que você acha que pertence ao {enemy}.</>
        : <>O time {enemy} não enviou pista. Você pode chutar 1 palavra ou pular esta etapa.</>
      action = <>
        {blackWarning}
        <p className="cn-current"><small>Aposta</small><Words indices={aim === null ? [] : [aim]} board={board} empty="Clique numa palavra do tabuleiro" /></p>
        <div className="cn-action-stack">
          <button className="primary" disabled={!connected || aim === null}
            onClick={e => {
              playCodenamesSfx('intercept_lock')
              burstFromElement(e.currentTarget, { count: 18, colors: ['#FDEAA0', '#FF7B6B', '#63B4FF'] })
              send({ type: 'lock', roundId: state.roundId })
            }}>Travar interceptação <LockKeyhole /></button>
          {(cn.pace === 'free' || !rivalClue || cn.blackCard) && (
            <button type="button" className="quiet cn-skip-btn" disabled={!connected}
              onClick={() => send({ type: 'skipIntercept', roundId: state.roundId })}>
              Pular interceptação
            </button>
          )}
        </div>
      </>
    } else {
      title = 'Silêncio na call'
      text = me.role === 'speaker' ? 'Aposta travada! Aguarde o outro time concluir.'
        : me.role === 'captain' ? <>{name(side.speaker)} está tentando interceptar o {enemy}. Capitães não ajudam.</>
        : <>Clique em 1 palavra do {enemy} para sugerir. {name(side.speaker)} trava a aposta final.</>
      action = <p className="cn-current"><small>Aposta do time</small><Words indices={aim === null ? [] : [aim]} board={board} empty="Nenhuma ainda" /></p>
    }
  } else {
    const picks = cn.picks ?? []
    focus = <div className={'cn-focus-box cn-' + team}>
      <small>Pista do seu time</small>
      <strong className={'cn-focus-clue' + (ownClue ? '' : ' muted')}>
        {ownClue ?? 'Sem pista'}{ownClue && side.count ? <ClueCount n={side.count} /> : null}
      </strong>
    </div>
    const list = <p className="cn-current"><small>Palpites do time</small><Words indices={picks} board={board} empty="Nenhum ainda" /></p>
    if (me.role === 'speaker' && !side.confirmed) {
      title = 'Registre os palpites'
      text = <>Debata com o time e clique em até <b>{words(limit)}</b>. Errar não tira ponto{side.count
        ? <>, e acertar {side.count === 1 ? 'a palavra' : 'todas'} vale +1</> : null}!</>
      action = <>{blackWarning}{list}<button className="primary" disabled={!connected || !picks.length}
        onClick={e => {
          playCodenamesSfx('confirm')
          burstFromElement(e.currentTarget, { count: 22, colors: ['#FDEAA0', '#6EE7A8', '#FFFFFF'] })
          send({ type: 'confirm', roundId: state.roundId })
        }}>
        Confirmar palpites ({picks.length}/{limit}) <Check /></button></>
    } else {
      title = side.confirmed ? 'Palpites confirmados' : me.role === 'captain' ? 'Cara de paisagem' : 'Debatam em voz alta'
      text = side.confirmed ? 'Agora é aguardar o outro time confirmar.'
        : me.role === 'captain' ? 'Você vê as escolhas do time, mas não pode dar dica - nem suspirar!'
        : <>Discuta na call e clique para sugerir. {name(side.speaker)} confirma até {words(limit)}{side.count
          ? <>. Acertar {side.count === 1 ? 'a palavra' : 'todas'} vale +1</> : null} (errar não tira ponto).</>
      action = list
    }
  }

  const showHostAdvance = cn.pace === 'free' && isHost(state) && step !== 'reveal' && !cn.paused

  return <section className={'cn-brief' + (team ? ' cn-' + team : '')}>
    <StepBar step={step} />
    <div className="cn-role-card">
      {portrait && <img className="cn-role-art" src={portrait} alt="" />}
      <div className="cn-role-meta">
        <div className="cn-role">{icon}<span>{role}</span>{team && <TeamChip team={team} />}</div>
        {voiceBadge && (
          <span className={'cn-voice-pill' + (voiceBadge.talk ? ' can-talk' : ' quiet-mode')}>
            {voiceBadge.talk ? <Mic /> : <MicOff />}
            {voiceBadge.label}
          </span>
        )}
      </div>
    </div>
    <h2>{title}</h2>
    {focus}
    <div className="cn-text">{text}</div>
    {action}
    {showHostAdvance && (
      <button type="button" className="quiet cn-host-advance" disabled={!connected}
        onClick={() => send({ type: 'advance', roundId: state.roundId })}>
        <FastForward /> Avançar etapa (anfitrião)
      </button>
    )}
  </section>
}

function Roster({ view }: { view: View }) {
  const { sides, byId, state, cn, step, send, connected, team } = view
  const seated = new Set(TEAMS.flatMap(t => sides[t].members))
  const watching = state.players.filter(p => p.online && !seated.has(p.id))
  const next = cn.teams[state.me] ?? team
  return <section className="cn-roster" aria-label="Times">
    {TEAMS.map(t => <div key={t} className={'cn-roster-team cn-' + t}>
      <h3><TeamIcon team={t} /> {NAMES[t]}</h3>
      {sides[t].members.map(uid => {
        const p = byId.get(uid)
        if (!p) return null
        const tag = uid === sides[t].captain ? <><Star /> capitão</> : uid === sides[t].speaker ? <><Megaphone /> porta-voz</> : null
        return <div key={uid} className={'player' + (p.online ? '' : ' offline')}>
          <Avatar player={p} /><strong>{p.name}{uid === state.me && ' (você)'}</strong>
          {tag && <small className="cn-tag">{tag}</small>}
        </div>
      })}
    </div>)}
    {watching.length > 0 && <small className="cn-watching">Assistindo: {watching.map(p =>
      p.name + (cn.pending[p.id] ? ' (' + NAMES[cn.pending[p.id]] + ' na próxima)' : '')).join(', ')}</small>}
    {step === 'reveal' && (next && team ? <button className="quiet cn-switch" disabled={!connected}
      onClick={() => send({ type: 'team', team: rival(next) })}>
      <TeamIcon team={rival(next)} /> {(next === team ? 'Trocar para o ' : 'Voltar para o ') + NAMES[rival(next)]}
    </button> : <JoinButtons view={view} teams={TEAMS} label={t => 'Jogar no ' + NAMES[t]} />)}
  </section>
}

export function CodenamesRound(props: AppProps) {
  const { state, connected, latency } = props
  const cn = state.codenames!
  const step = state.phase as CodenamesStep
  const sides = cn.sides!
  const team = cn.me?.team
  const side = team && sides[team]
  const view: View = {
    ...props, cn, step, sides, team, side: side || undefined, board: cn.board!,
    byId: new Map(state.players.map(p => [p.id, p])),
  }
  const [shaking, setShaking] = useState(false)
  const ms = useRemaining(state, latency)
  const role = cn.me?.role
  const portrait = rolePortrait(role)
  const live = connected && !cn.paused && !!side
  const mode: Mode = !live ? null
    : step === 'intercept' ? (role === 'speaker' ? (side!.locked ? null : 'intercept') : role === 'investigator' ? 'suggest' : null)
    : step === 'guess' ? (role === 'speaker' ? (side!.confirmed ? null : 'pick') : role === 'investigator' ? 'suggest' : null)
    : null

  const stinger: StingerSpec | null = cn.paused ? null
    : step === 'hint'
      ? {
          id: `${state.roundId}:hint`,
          eyebrow: cn.tiebreak ? 'Rodada extra' : `Rodada ${String(state.round).padStart(2, '0')}`,
          title: 'Pistas secretas!',
          badge: role === 'captain' ? 'Capitão · crie a pista' : 'Aguarde os capitães',
          portrait,
          accent: 'gold',
        }
      : step === 'intercept'
        ? {
            id: `${state.roundId}:intercept`,
            eyebrow: 'Pistas na mesa',
            title: 'Interceptação!',
            badge: 'Silêncio na call',
            portrait,
            accent: 'crimson',
          }
        : step === 'guess'
          ? {
              id: `${state.roundId}:guess`,
              eyebrow: 'Microfones abertos',
              title: 'Hora do debate!',
              badge: role === 'captain' ? 'Capitão em silêncio' : 'Debatam no time',
              portrait,
              accent: 'mint',
            }
          : {
              id: `${state.roundId}:reveal`,
              eyebrow: cn.eliminated.length ? 'Carta preta!' : 'Apostas encerradas',
              title: cn.eliminated.length ? 'Eliminação!' : 'Apuração!',
              portrait: '/conexoes-logo.webp',
              accent: cn.eliminated.length ? 'crimson' : 'gold',
            }

  const prevStepRef = useRef(step)
  useEffect(() => {
    const prev = prevStepRef.current
    prevStepRef.current = step
    if (step === 'reveal' && prev !== 'reveal') {
      const blackHit = cn.eliminated.length > 0
      emitShockwave({ color: blackHit ? '#FF7B6B' : '#F8D67B' })
      emitBurst({
        count: 42,
        colors: blackHit ? ['#FF7B6B', '#CB453F', '#FFFFFF'] : ['#FF7B6B', '#63B4FF', '#FDEAA0', '#FFFFFF'],
        speed: 410,
      })
      setShaking(true)
      const t = window.setTimeout(() => setShaking(false), 380)
      return () => window.clearTimeout(t)
    }
  }, [step, state.roundId, cn.eliminated.length])

  return <main className={'cn-round cn-step-' + step + (team ? ' cn-' + team : '') + (cn.paused ? ' paused' : '') + (shaking ? ' fx-shake' : '')}>
    <PhaseStinger spec={stinger} />
    <Scoreline view={view} ms={ms} />
    <Board view={view} mode={mode} />
    <aside className="cn-side">
      <Brief view={view} />
      <Roster view={view} />
    </aside>
  </main>
}

export function CodenamesFinal({ state, send, connected }: AppProps) {
  const cn = state.codenames!
  const { winner } = cn
  const out = cn.eliminated
  let note = 'Os dois times dividem a vitória.'
  if (out.length === 2) {
    note = 'Os dois times pegaram a carta preta na mesma rodada, e o placar decidiu.'
      + (winner ? '' : ' Deu empate até nisso.')
  } else if (out.length === 1) {
    note = 'O ' + NAMES[out[0]] + ' pegou a carta preta e foi eliminado.'
  } else if (winner) {
    const w = cn.score[winner], l = cn.score[rival(winner)]
    note = w.guesses > l.guesses && w.intercepts > l.intercepts ? 'Entendeu o próprio capitão e também o dos outros.'
      : w.guesses > l.guesses ? 'Venceu nos palpites: entendeu melhor o próprio capitão.'
      : 'Venceu nas interceptações: entendeu melhor o capitão dos outros.'
  }
  useEffect(() => {
    emitConfetti({
      count: 110,
      colors: winner === 'red'
        ? ['#FF7B6B', '#FDEAA0', '#FFFFFF', '#FF9F8F']
        : winner === 'blue'
          ? ['#63B4FF', '#FDEAA0', '#FFFFFF', '#9FD4FF']
          : ['#FF7B6B', '#63B4FF', '#FDEAA0', '#FFFFFF'],
    })
  }, [winner])

  return <main className="shell final cn-final">
    <img className="final-crest" src={winner ? `/conexoes-${winner}.webp` : '/conexoes-logo.webp'} alt="" />
    <div className="overline">Fim de jogo</div>
    <h1>{winner ? 'Vitória do ' + NAMES[winner] : 'Empate!'}</h1>
    <p className="cn-note">{note}</p>
    <section className="cn-totals">
      {TEAMS.map(team => <div key={team} className={'cn-total cn-' + team + (winner === team ? ' won' : '')}>
        <h2><TeamIcon team={team} /> {NAMES[team]}</h2>
        <b>{points(total(cn, team))}</b>
        <small>{cn.score[team].guesses} em palpites · {cn.score[team].intercepts} em interceptações</small>
        <span className="menu-faces">{state.players.filter(p => cn.teams[p.id] === team).slice(0, 6)
          .map(p => <Avatar key={p.id} player={p} />)}</span>
      </div>)}
    </section>
    {cn.history.length > 0 && <div className="cn-history">
      <table>
        <thead><tr><th>Rodada</th>{TEAMS.map(t => <th key={t} className={'cn-' + t}><TeamIcon team={t} /> {NAMES[t]}</th>)}</tr></thead>
        <tbody>{cn.history.map(entry => <tr key={entry.round}>
          <th>{entry.tiebreak ? 'Extra' : entry.round}</th>
          {TEAMS.map(t => <td key={t}><span>{entry.clues[t] ?? 'Sem pista'}</span>
            {entry.clues[t] && entry.counts?.[t] ? <ClueCount n={entry.counts[t]!} /> : null}
            <b>+{entry.points[t]}</b>{entry.eliminated?.includes(t) && <Skull className="cn-history-black" aria-label="carta preta" />}</td>)}
        </tr>)}</tbody>
      </table>
    </div>}
    {isHost(state) ? <div className="cn-final-actions">
      <button className="primary" disabled={!connected} onClick={() => send({ type: 'rematch' })}>
        <RotateCcw /> Jogar de novo
      </button>
      <button className="secondary" disabled={!connected} onClick={() => send({ type: 'openMenu' })}>
        <LayoutGrid /> Trocar jogo
      </button>
    </div> : <p className="wait">Aguardando {hostName(state)} pedir revanche</p>}
  </main>
}
