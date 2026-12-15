import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  Check, ChevronRight, Eye, EyeOff, LockKeyhole, MessagesSquare, Mic, Music,
  ScanFace, ShieldCheck, SkipForward, Sparkles, Trophy, Volume2, VolumeX, Vote,
} from 'lucide-react'
import Avatar from './Avatar'
import type { AppProps, Player, Spy, State } from './types'
import {
  getCurrentSpyTrack, getSpyAudioSettings, nextSpyTrack, playSpySfx, playSpyVoice,
  setSpyMusicMood, stopSpyAudio, subscribeSpyAudioSettings, subscribeSpyTrack,
  unlockSpyAudio, updateSpyAudioSettings,
} from './infiltradoAudio'
import type { SpyAudioSettings, SpyMusicMood, SpyTrackInfo } from './infiltradoAudio'
import { PhaseStinger, burstFromElement, emitBurst, emitShockwave } from './GameFx'
import type { StingerSpec } from './GameFx'

const STEP_LABELS = ['Dicas', 'Votação', 'Revelação'] as const

export function playerLimit(players: Player[]) {
  const n = players.filter(p => p.online).length
  if (n < 3) return n === 2 ? 'Falta 1 jogador para começar.' : 'Faltam 2 jogadores para começar.'
  return n > 12 ? 'A sala comporta até 12 jogadores no Infiltrado.' : ''
}

// ---------------------------------------------------------------------------
// Audio sync & header audio popover (matching Tribunal / Codenames)
// ---------------------------------------------------------------------------

function spyMood(phase: State['phase']): SpyMusicMood {
  if (phase === 'lobby') return 'lobby'
  if (phase === 'clues') return 'clues'
  if (phase === 'vote') return 'vote'
  return 'off'
}

export function SpyAudioSync({ state }: { state: State }) {
  const phase = state.phase
  const round = state.round
  const roundId = state.roundId
  const spy = state.spy
  const turn = spy?.turn ?? 0
  const caught = !!spy?.result?.caught
  const agentId = spy?.result?.agent
  const agentName = agentId ? state.players.find(p => p.id === agentId)?.name ?? null : null
  const trackVariant = phase === 'lobby' ? 0 : Math.max(0, round - 1)

  useEffect(() => {
    const unlock = () => unlockSpyAudio()
    window.addEventListener('pointerdown', unlock, { passive: true })
    window.addEventListener('keydown', unlock, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      stopSpyAudio()
    }
  }, [])

  useEffect(() => {
    setSpyMusicMood(spyMood(phase), trackVariant)
  }, [phase, trackVariant])

  const prevRef = useRef<{ phase: State['phase']; roundId: string; turn: number } | null>(null)
  useEffect(() => {
    const prev = prevRef.current
    prevRef.current = { phase, roundId, turn }
    if (!prev) return

    if (phase === 'clues' && (prev.phase !== 'clues' || prev.roundId !== roundId)) {
      playSpyVoice('clues')
    } else if (phase === 'clues' && prev.phase === 'clues' && prev.roundId === roundId && turn > prev.turn) {
      playSpySfx('turn_next')
    } else if (phase === 'vote' && prev.phase === 'clues') {
      playSpySfx('turn_next')
      playSpyVoice('vote')
    } else if (phase === 'reveal' && prev.phase !== 'reveal') {
      playSpySfx(caught ? 'reveal_caught' : 'reveal_escaped')
      playSpyVoice(caught ? 'caught' : 'escaped', agentName)
    } else if (phase === 'final' && prev.phase !== 'final') {
      playSpySfx('victory')
      playSpyVoice('final')
    }
  }, [phase, roundId, turn, caught, agentName])

  return null
}

export function SpyAudioControl() {
  const [settings, setSettings] = useState<SpyAudioSettings>(() => getSpyAudioSettings())
  const [track, setTrack] = useState<SpyTrackInfo | null>(() => getCurrentSpyTrack())
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setSettings(getSpyAudioSettings())
    return subscribeSpyAudioSettings(setSettings)
  }, [])
  useEffect(() => {
    setTrack(getCurrentSpyTrack())
    return subscribeSpyTrack(setTrack)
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
      title="Áudio do Infiltrado"
      onClick={() => {
        unlockSpyAudio()
        setOpen(v => !v)
      }}
    >
      {isMuted ? <VolumeX /> : <Volume2 />}
      <span>Som</span>
    </button>

    {open && (
      <div className="audio-popover spy-audio-popover" role="dialog" aria-label="Controles de áudio">
        <div className="audio-pop-head">
          <strong>Áudio do Infiltrado</strong>
          <button
            type="button"
            className={'audio-master-pill' + (settings.enabled ? ' is-on' : '')}
            aria-pressed={settings.enabled}
            onClick={() => {
              unlockSpyAudio()
              updateSpyAudioSettings({ enabled: !settings.enabled })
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
              unlockSpyAudio()
              if (!settings.enabled) updateSpyAudioSettings({ enabled: true, music: true })
              else updateSpyAudioSettings({ music: !settings.music })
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
              unlockSpyAudio()
              if (!settings.enabled) updateSpyAudioSettings({ enabled: true, sfx: true })
              else updateSpyAudioSettings({ sfx: !settings.sfx })
            }}
          >
            <span><Sparkles /> Efeitos</span>
            <b className={'audio-state' + (settings.enabled && settings.sfx ? ' is-on' : '')}>
              {settings.enabled && settings.sfx ? 'ON' : 'OFF'}
            </b>
          </button>

          <button
            type="button"
            className="audio-toggle-row spy-voice-toggle"
            aria-pressed={settings.enabled && settings.voice}
            onClick={() => {
              unlockSpyAudio()
              if (!settings.enabled) updateSpyAudioSettings({ enabled: true, voice: true })
              else updateSpyAudioSettings({ voice: !settings.voice })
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
            min={0}
            max={100}
            step={5}
            aria-label="Volume do áudio"
            value={volPercent}
            style={{ '--vol': volPercent + '%' } as CSSProperties}
            onChange={e => {
              unlockSpyAudio()
              const nextVol = Number(e.target.value) / 100
              updateSpyAudioSettings({
                volume: nextVol,
                ...(nextVol > 0 && !settings.enabled ? { enabled: true } : {}),
              })
            }}
          />
        </label>

        {track && (
          <div className="audio-now-playing">
            <div className="audio-track-copy">
              <small>Faixa ({track.index + 1}/{track.total})</small>
              <strong title={track.title}>{track.title}</strong>
            </div>
            {track.total > 1 && (
              <button
                type="button"
                className="audio-next-btn"
                title="Trocar faixa"
                aria-label="Próxima faixa"
                onClick={() => {
                  unlockSpyAudio()
                  if (!settings.enabled || !settings.music) {
                    updateSpyAudioSettings({ enabled: true, music: true })
                  }
                  nextSpyTrack()
                }}
              >
                <SkipForward /> Trocar
              </button>
            )}
          </div>
        )}
      </div>
    )}
  </div>
}

// ---------------------------------------------------------------------------
// Lobby Hero, Instructions & Confidential Dossier Card
// ---------------------------------------------------------------------------

export function SpyHero() {
  return <section className="hero spy-hero">
    <div className="hero-copy">
      <div className="overline">Sala de espera</div>
      <h1>Infil<span>trado</span></h1>
      <p>Dê uma dica na call. Ouça os outros e descubra quem está disfarçando.</p>
      <div className="hero-eras">3 a 12 jogadores <i>·</i> 1 infiltrado</div>
    </div>
    <img className="spy-art" src="/infiltrado-banner.webp" alt="" />
  </section>
}

export function SpyInstructions({ mode }: { mode: Spy['mode'] }) {
  return <section className="instructions">
    <div><LockKeyhole /><p><b>Confira sua carta em segredo</b>
      {mode === 'similar' ? 'Todos recebem a mesma palavra, menos uma pessoa. Ela recebe outra parecida e precisa descobrir se é o infiltrado.'
        : 'O grupo recebe a mesma palavra. O infiltrado recebe uma carta em branco e precisa improvisar.'}</p></div>
    <div><Mic /><p><b>Dê uma dica em voz alta</b>Na sua vez, diga algo relacionado à palavra sem falar o nome dela. Depois, passe a vez. O anfitrião pode pular uma pessoa ausente.</p></div>
    <div><Vote /><p><b>Debatam e votem</b>Depois da última dica, escolham um suspeito cada. O voto é secreto e definitivo. Só os totais são revelados.</p></div>
    <div><Trophy /><p><b>Um ponto por vitória</b>Se o infiltrado for o único mais votado, cada integrante do grupo ganha um ponto. Se houver empate ou acusarem outra pessoa, só o infiltrado pontua.</p></div>
  </section>
}

function Secret({ word }: { word: Spy['word'] }) {
  const [open, setOpen] = useState(false)
  if (word === undefined) return <div className="spy-secret spy-secret-spectator">
    <Eye /><strong>Espectador</strong><span>Você joga na próxima rodada.</span>
  </div>
  // Privacy invariant: never leak role visually when closed or in "similar" mode (word !== null).
  // Use the infiltrator portrait ONLY when word === null ("blank" mode) AND the player opened their card.
  const isKnownAgent = open && word === null
  const portrait = isKnownAgent ? '/infiltrado-role-agent.webp' : '/infiltrado-role-civilian.webp'
  return <button
    type="button"
    className={'spy-secret' + (open ? ' is-open' : '') + (isKnownAgent ? ' is-agent' : '')}
    aria-expanded={open}
    onClick={e => {
      unlockSpyAudio()
      playSpySfx('card_flip')
      if (!open) {
        burstFromElement(e.currentTarget, {
          count: 18,
          colors: word === null ? ['#FF8E88', '#CB453F', '#FDEAA0'] : ['#FDEAA0', '#F8D67B', '#FFFFFF'],
        })
      }
      setOpen(v => !v)
    }}
  >
    <span className="spy-secret-meta"><LockKeyhole /> Só você vê</span>
    <div className="spy-secret-body">
      <img className="spy-role-thumb" src={portrait} alt="" />
      <div className="spy-secret-copy">
        <strong>{open ? word ?? 'Você é o infiltrado' : '••••••••'}</strong>
        <span className="spy-secret-toggle">
          {open ? <><EyeOff /> Ocultar carta</> : <><Eye /> Ver minha carta</>}
        </span>
      </div>
    </div>
  </button>
}

// ---------------------------------------------------------------------------
// Active Round Board (Clues, Secret Ballot, Reveal)
// ---------------------------------------------------------------------------

export function SpyRound({ state, send, connected }: AppProps) {
  const { me, host, players, phase, roundId } = state
  const spy = state.spy!
  const { order, turn, voted = [], myVote, result } = spy
  const [target, setTarget] = useState('')
  const [shaking, setShaking] = useState(false)
  const byId = new Map(players.map(p => [p.id, p]))
  const speaker = order[turn]
  const speakerPlayer = speaker ? byId.get(speaker) : undefined
  const voting = phase === 'vote'
  const canVote = voting && !myVote && order.includes(me)
  const last = state.round === spy.rounds
  const limit = playerLimit(players)
  const spectators = players.filter(p => p.online && !order.includes(p.id))
  const stepIndex = result ? 2 : voting ? 1 : 0
  const rows = [...order]
  if (result) rows.sort((a, b) => (result.totals[b] ?? 0) - (result.totals[a] ?? 0))
  const agentPlayer = result ? byId.get(result.agent) : undefined
  const winners = result
    ? order.filter(id => (id !== result.agent) === result.caught).map(id => byId.get(id)!).filter(Boolean)
    : []

  const stinger: StingerSpec | null = result && agentPlayer
    ? {
        id: `${roundId}:reveal`,
        eyebrow: result.caught ? 'Desmascarado' : 'Escapou',
        title: agentPlayer.name + ' era o infiltrado!',
        badge: result.caught ? 'Grupo venceu (+1)' : 'Infiltrado venceu (+1)',
        portrait: '/infiltrado-role-agent.webp',
        accent: result.caught ? 'mint' : 'crimson',
      }
    : voting
      ? {
          id: `${roundId}:vote`,
          eyebrow: 'Dicas encerradas',
          title: 'Quem é o infiltrado?',
          badge: 'Votação secreta',
          portrait: '/infiltrado-role-agent.webp',
          accent: 'crimson',
        }
      : {
          id: `${roundId}:clues`,
          eyebrow: `Rodada ${String(state.round).padStart(2, '0')}`,
          title: 'Dicas na call!',
          badge: spy.mode === 'similar' ? 'Palavra parecida' : 'Sem palavra',
          portrait: '/infiltrado-role-civilian.webp',
          accent: 'gold',
        }

  const prevResultRef = useRef(!!result)
  useEffect(() => {
    const had = prevResultRef.current
    prevResultRef.current = !!result
    if (result && !had) {
      const accent = result.caught ? '#6EE7A8' : '#FF8E88'
      emitShockwave({ color: accent })
      emitBurst({
        count: 42,
        colors: result.caught ? ['#6EE7A8', '#FDEAA0', '#FFFFFF'] : ['#FF8E88', '#CB453F', '#FDEAA0'],
        speed: 400,
      })
      setShaking(true)
      const t = window.setTimeout(() => setShaking(false), 380)
      return () => window.clearTimeout(t)
    }
  }, [result, roundId])

  return <main className={'shell spy-board' + (shaking ? ' fx-shake' : '')}>
    <PhaseStinger spec={stinger} />
    <section className="spy-panel spy-brief">
      <ol className="spy-steps" aria-label="Etapas da rodada">
        {STEP_LABELS.map((label, i) => (
          <li key={label} className={i < stepIndex ? 'done' : i === stepIndex ? 'active' : ''}>
            {label}
          </li>
        ))}
      </ol>

      {result && agentPlayer ? <>
        <div className="spy-label"><ScanFace /> Identidade revelada</div>
        <div className={'spy-outcome-badge ' + (result.caught ? 'is-caught' : 'is-escaped')}>
          {result.caught ? <><ShieldCheck /> Infiltrado descoberto</> : <><ScanFace /> Infiltrado escapou</>}
        </div>
        <div className="spy-reveal-id">
          <img className="spy-reveal-portrait" src="/infiltrado-role-agent.webp" alt="" />
          <Avatar player={agentPlayer} />
        </div>
        <h1>{agentPlayer.name} era o infiltrado</h1>
        <p>{result.caught ? 'O grupo acertou! Cada integrante ganha 1 ponto.'
          : result.tie ? 'Empate! O infiltrado escapou e ganha 1 ponto.'
          : 'O grupo errou. O infiltrado ganha 1 ponto.'}</p>
        <div className="spy-words">
          <div className="spy-word-common"><small>Grupo</small><strong>{result.common}</strong></div>
          <div className="spy-word-agent"><small>Infiltrado</small><strong>{result.alternate ?? 'Sem palavra'}</strong></div>
        </div>
        {winners.length > 0 && (
          <small className="spy-winners-note">
            <Trophy /> {winners.length === 1 ? 'Pontuou (+1): ' : 'Pontuaram (+1): '}
            {winners.map(p => p.name).join(', ')}
          </small>
        )}
        {me === host ? <>
          {!last && limit && <small>{limit}</small>}
          <button type="button" className="primary" disabled={!connected || (!last && !!limit)}
            onClick={() => {
              unlockSpyAudio()
              send({ type: 'next', roundId })
            }}>
            {last ? 'Ver pódio' : 'Próxima rodada'} <ChevronRight />
          </button>
        </> : <p className="wait">Aguardando o anfitrião continuar</p>}
      </> : <>
        <div className="spy-label">{voting ? <><Vote /> Votação secreta</>
          : <><Mic /> Dica {turn + 1} de {order.length}</>}</div>
        {voting ? (
          <div className="spy-voice-pill is-debate"><MessagesSquare /> Debatam e votem na call</div>
        ) : speaker === me ? (
          <div className="spy-voice-pill is-speaking"><Mic /> Sua vez de falar na call</div>
        ) : (
          <div className="spy-voice-pill is-listening"><Volume2 /> Ouça {speakerPlayer?.name} na call</div>
        )}
        <h1 aria-live="polite">{voting ? 'Quem é o infiltrado?' : speaker === me
          ? 'Sua vez de dar uma dica' : 'Vez de ' + speakerPlayer!.name}</h1>
        <p>{voting ? 'Empate favorece o infiltrado.'
          : 'Fale uma pista sem dizer a palavra.'}</p>
        {!voting && (
          <small className="spy-mode-note">
            {spy.mode === 'similar' ? 'Modo: palavra parecida' : 'Modo: sem palavra'}
          </small>
        )}
        <Secret word={spy.word} />
        {!voting && (speaker === me || me === host) &&
          <button type="button" className={speaker === me ? 'primary' : 'secondary'} disabled={!connected}
            onClick={e => {
              unlockSpyAudio()
              if (speaker === me) burstFromElement(e.currentTarget, { count: 16 })
              send({ type: 'clue', speaker, roundId })
            }}>
            {speaker === me ? 'Já dei minha dica' : 'Pular vez'} <ChevronRight />
          </button>}
        {myVote && <p className="spy-confirmed"><Check /> Voto confirmado em {byId.get(myVote)?.name}</p>}
      </>}
    </section>

    <section className="spy-panel spy-list">
      <h2>{result ? 'Apuração' : voting ? 'Escolha seu suspeito' : 'Ordem das dicas'}
        <span className="count">{voting ? voted.length + (voted.length === 1 ? ' voto' : ' votos') : order.length}</span>
      </h2>
      <div className="spy-rows">
        {rows.map((id, index) => {
          const p = byId.get(id)!
          const n = result?.totals[id] ?? 0
          const active = phase === 'clues' && speaker === id
          const selected = (myVote || target) === id
          const isAgentRow = result?.agent === id
          const content = <>
            {phase === 'clues' && <small className="spy-idx">{index + 1}</small>}
            <Avatar player={p} />
            <strong>{p.name}{id === me && ' (você)'}</strong>
            {!p.online && <small>Ausente</small>}
            {result ? <>
              {isAgentRow && <span className="spy-agent-tag">Infiltrado</span>}
              <small>{n} {n === 1 ? 'voto' : 'votos'}</small>
              {((result.agent !== id) === result.caught) && <b>+1</b>}
            </> : active ? <span className="spy-speaking-tag"><Mic aria-label="Dando dica" /><span>Falando</span></span> :
              (voting ? voted.includes(id) : index < turn) && <Check className="spy-done-icon" aria-label={voting ? 'Votou' : 'Já falou'} />}
            <small className="spy-score">{p.score} {p.score === 1 ? 'pt' : 'pts'}</small>
          </>
          return canVote && me !== id ?
            <button type="button" className="player" key={id} aria-pressed={selected} onClick={() => setTarget(id)}>
              {content}
            </button> :
            <div className={'player' + (active || selected ? ' marked' : '') + (isAgentRow ? ' is-agent-row' : '')} key={id}>{content}</div>
        })}
      </div>
      {canVote && <button type="button" className="primary" disabled={!connected || !target} onClick={e => {
        unlockSpyAudio()
        playSpySfx('vote_cast')
        burstFromElement(e.currentTarget, { count: 22, colors: ['#FDEAA0', '#FF8E88', '#FFFFFF'] })
        send({ type: 'vote', roundId, target })
      }}>Confirmar voto <Vote /></button>}
      {voting && <small>Voto secreto e definitivo · mínimo 2 votos.</small>}
      {spectators.length > 0 && <small>Assistindo: {spectators.map(p => p.name).join(', ')}</small>}
    </section>
  </main>
}
