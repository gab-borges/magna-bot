import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  Check, ChevronRight, Eye, EyeOff, LockKeyhole, MessagesSquare, Mic, Music,
  ScanFace, ShieldCheck, SkipForward, Sparkles, Target, Trophy, Volume2, VolumeX, Vote,
} from 'lucide-react'
import Avatar from './Avatar'
import type { AppProps, Player, Spy, State } from './types'
import { playSpySfx, playSpyVoice, setSpyMusicMood, stopSpyAudio } from './infiltradoAudio'
import type { SpyMusicMood } from './infiltradoAudio'
import { roundClip } from './engine/audio'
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
  if (phase === 'vote' || phase === 'lastchance') return 'vote'
  if (phase === 'reveal') return 'clues'
  if (phase === 'final') return 'final'
  return 'off'
}

export function SpyAudioSync({ state }: { state: State }) {
  const phase = state.phase
  const round = state.round
  const roundId = state.roundId
  const spy = state.spy
  const turn = spy?.turn ?? 0
  const caught = !!spy?.result?.caught && !spy?.result?.stolen
  const stolen = !!spy?.result?.stolen
  const agentId = spy?.result?.agent
  const agentName = agentId ? state.players.find(p => p.id === agentId)?.name ?? null : null
  const trackVariant = phase === 'lobby' ? 0 : Math.max(0, round - 1)

  useEffect(() => stopSpyAudio, [])

  useEffect(() => {
    setSpyMusicMood(spyMood(phase), trackVariant)
  }, [phase, trackVariant])

  const prevRef = useRef<{ phase: State['phase']; roundId: string; turn: number } | null>(null)
  useEffect(() => {
    const prev = prevRef.current
    prevRef.current = { phase, roundId, turn }
    if (!prev) return

    if (phase === 'clues' && (prev.phase !== 'clues' || prev.roundId !== roundId)) {
      playSpyVoice('clues', null, roundClip(round, round === spy?.rounds))
    } else if (phase === 'clues' && prev.phase === 'clues' && prev.roundId === roundId && turn > prev.turn) {
      playSpySfx('turn_next')
    } else if (phase === 'vote' && prev.phase === 'clues') {
      playSpySfx('turn_next')
      playSpyVoice('vote')
    } else if (phase === 'lastchance' && prev.phase !== 'lastchance') {
      playSpySfx('last_chance')
      playSpyVoice('lastchance', agentName)
    } else if (phase === 'reveal' && prev.phase !== 'reveal') {
      playSpySfx(caught ? 'reveal_caught' : 'reveal_escaped')
      playSpyVoice(stolen ? 'stolen' : caught ? 'caught' : 'escaped', agentName)
    } else if (phase === 'final' && prev.phase !== 'final') {
      playSpySfx('victory')
      playSpyVoice('final')
    }
  }, [phase, roundId, turn, caught, stolen, agentName])

  return null
}

// ---------------------------------------------------------------------------
// Lobby Hero, Instructions & Confidential Dossier Card
// ---------------------------------------------------------------------------

export function SpyHero() {
  return <section className="hero spy-hero">
    <div className="hero-copy">
      <div className="overline">Sala de espera</div>
      <h1>Infil<span>trado</span></h1>
      <p>Todos têm a mesma palavra. Quase todos.</p>
      <div className="hero-eras">3 a 12 jogadores <i>·</i> 1 infiltrado</div>
    </div>
    <img className="spy-art" src="/infiltrado-banner.webp" alt="" />
  </section>
}

export function SpyInstructions({ mode }: { mode: Spy['mode'] }) {
  return <section className="instructions">
    <div><LockKeyhole /><p><b>Veja sua carta</b>
      {mode === 'similar' ? 'Uma pessoa tem uma palavra diferente e não sabe.' : 'Uma pessoa não tem palavra e sabe.'}</p></div>
    <div><Mic /><p><b>Dê uma dica na call</b>Sem dizer a palavra.</p></div>
    <div><Vote /><p><b>Vote no infiltrado</b>Empate salva o infiltrado.</p></div>
    <div><Target /><p><b>Última chance</b>Pego, o infiltrado tenta acertar a palavra do grupo e roubar a rodada.</p></div>
    <div><Trophy /><p><b>Pontos</b>Grupo vence: +1 cada. Infiltrado vence: +2.</p></div>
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
  const lastChance = phase === 'lastchance'
  const [guess, setGuess] = useState('')
  const [guessSent, setGuessSent] = useState(false)
  const canVote = voting && !myVote && order.includes(me)
  const last = state.round === spy.rounds
  const limit = playerLimit(players)
  const spectators = players.filter(p => p.online && !order.includes(p.id))
  const stepIndex = result ? 2 : voting ? 1 : 0
  const settled = !!result && !lastChance
  const groupWon = !!result?.caught && !result.stolen
  const won = (id: string) => settled && (id !== result!.agent) === groupWon
  const prize = (id: string) => id === result?.agent ? '+2' : '+1'
  const rows = [...order]
  if (result) rows.sort((a, b) => (result.totals[b] ?? 0) - (result.totals[a] ?? 0))
  const agentPlayer = result ? byId.get(result.agent) : undefined
  const winners = order.filter(won).map(id => byId.get(id)!).filter(Boolean)

  const stinger: StingerSpec | null = lastChance && agentPlayer
    ? {
        id: `${roundId}:lastchance`,
        eyebrow: 'Pego!',
        title: 'Última chance',
        badge: 'Qual é a palavra do grupo?',
        portrait: '/infiltrado-role-agent.webp',
        accent: 'crimson',
      }
    : result && agentPlayer
    ? {
        id: `${roundId}:reveal`,
        eyebrow: result.stolen ? 'Roubou a rodada' : result.caught ? 'Desmascarado' : 'Escapou',
        title: agentPlayer.name + ' era o infiltrado!',
        badge: groupWon ? 'Grupo +1' : 'Infiltrado +2',
        portrait: '/infiltrado-role-agent.webp',
        accent: groupWon ? 'mint' : 'crimson',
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

  const prevResultRef = useRef(settled)
  useEffect(() => {
    const had = prevResultRef.current
    prevResultRef.current = settled
    if (settled && !had) {
      const accent = groupWon ? '#6EE7A8' : '#FF8E88'
      emitShockwave({ color: accent })
      emitBurst({
        count: 42,
        colors: groupWon ? ['#6EE7A8', '#FDEAA0', '#FFFFFF'] : ['#FF8E88', '#CB453F', '#FDEAA0'],
        speed: 400,
      })
      setShaking(true)
      const t = window.setTimeout(() => setShaking(false), 380)
      return () => window.clearTimeout(t)
    }
  }, [settled, groupWon, roundId])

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

      {lastChance && agentPlayer ? <>
        <div className="spy-label"><Target /> Última chance</div>
        <div className="spy-reveal-id">
          <img className="spy-reveal-portrait" src="/infiltrado-role-agent.webp" alt="" />
          <Avatar player={agentPlayer} />
        </div>
        {me === result!.agent ? <>
          <h1>Você foi pego</h1>
          <p>Acerte a palavra do grupo e roube a rodada.</p>
          <form className="spy-last-guess" onSubmit={e => {
            e.preventDefault()
            if (!guess.trim() || guessSent) return
            setGuessSent(true)
            playSpySfx('vote_cast')
            send({ type: 'lastGuess', roundId, word: guess.trim() })
          }}>
            <input aria-label="Palavra do grupo" placeholder="Palavra do grupo" autoFocus maxLength={40}
              autoComplete="off" value={guess} onChange={e => setGuess(e.target.value)} disabled={guessSent} />
            <button type="submit" className="primary" disabled={!connected || !guess.trim() || guessSent}>
              Arriscar <Target />
            </button>
          </form>
        </> : <>
          <h1>{agentPlayer.name} foi pego</h1>
          <p>Se acertar a palavra do grupo, rouba a rodada.</p>
          <div className="spy-voice-pill is-listening"><LockKeyhole /> Silêncio na call</div>
          {me === host && !agentPlayer.online &&
            <button type="button" className="secondary" disabled={!connected}
              onClick={() => send({ type: 'lastGuess', roundId, skip: true })}>
              Encerrar a chance <ChevronRight />
            </button>}
        </>}
      </> : result && agentPlayer ? <>
        <div className="spy-label"><ScanFace /> Identidade revelada</div>
        <div className={'spy-outcome-badge ' + (groupWon ? 'is-caught' : 'is-escaped')}>
          {result.stolen ? <><Target /> Roubou a rodada</>
            : result.caught ? <><ShieldCheck /> Infiltrado descoberto</> : <><ScanFace /> Infiltrado escapou</>}
        </div>
        <div className="spy-reveal-id">
          <img className="spy-reveal-portrait" src="/infiltrado-role-agent.webp" alt="" />
          <Avatar player={agentPlayer} />
        </div>
        <h1>{agentPlayer.name} era o infiltrado</h1>
        <p>{result.stolen ? 'Acertou a palavra e roubou a rodada! +2.'
          : result.caught ? 'O grupo venceu! +1 para cada um.'
          : result.tie ? 'Empate! O infiltrado escapou. +2.'
          : 'O grupo errou. O infiltrado escapou. +2.'}</p>
        {result.caught && result.guess && <p className="spy-guess-line">
          Chute: <b>“{result.guess}”</b>
        </p>}
        <div className="spy-words">
          <div className="spy-word-common"><small>Grupo</small><strong>{result.common}</strong></div>
          <div className="spy-word-agent"><small>Infiltrado</small><strong>{result.alternate ?? 'Sem palavra'}</strong></div>
        </div>
        {winners.length > 0 && (
          <small className="spy-winners-note">
            <Trophy /> {groupWon ? 'Pontuaram (+1): ' : 'Pontuou (+2): '}
            {winners.map(p => p.name).join(', ')}
          </small>
        )}
        {me === host ? <>
          {!last && limit && <small>{limit}</small>}
          <button type="button" className="primary" disabled={!connected || (!last && !!limit)}
            onClick={() => {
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
              if (speaker === me) burstFromElement(e.currentTarget, { count: 16 })
              send({ type: 'clue', speaker, roundId })
            }}>
            {speaker === me ? 'Já dei minha dica' : 'Pular vez'} <ChevronRight />
          </button>}
        {myVote && <p className="spy-confirmed"><Check /> Voto confirmado em {byId.get(myVote)?.name}</p>}
      </>}
    </section>

    <section className="spy-panel spy-list">
      <h2>{result ? 'Votos' : voting ? 'Escolha seu suspeito' : 'Ordem das dicas'}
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
              {won(id) && <b>{prize(id)}</b>}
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
        playSpySfx('vote_cast')
        burstFromElement(e.currentTarget, { count: 22, colors: ['#FDEAA0', '#FF8E88', '#FFFFFF'] })
        send({ type: 'vote', roundId, target })
      }}>Confirmar voto <Vote /></button>}
      {voting && <small>Voto secreto e definitivo · mínimo 2 votos.</small>}
      {spectators.length > 0 && <small>Assistindo: {spectators.map(p => p.name).join(', ')}</small>}
    </section>
  </main>
}
