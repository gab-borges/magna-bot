import { useEffect, useMemo, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import {
  Check, ChevronRight, Crosshair, Eye, Flame, Lightbulb, LockKeyhole, Megaphone,
  MessagesSquare, Pause, RotateCcw, Search, Send, Shuffle, Snowflake, Star, Trophy, X,
} from 'lucide-react'
import Avatar from './Avatar'
import Stepper from './Stepper'
import type { AppProps, Codenames, CodenamesSide, CodenamesStep, Player, State, Team } from './types'

// The name players see. The doc calls the game Codenames for now.
export const TITLE = 'Conexões'
const TEAMS: Team[] = ['red', 'blue']
const NAMES: Record<Team, string> = { red: 'Vermelho', blue: 'Azul' }
const MIN_PLAYERS = 4
const MAX_PLAYERS = 16
const TARGETS = 3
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

// Same comparison as the server: case, accents, hyphens and simple plurals.
const fold = (text: string) => text.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const same = (a: string, b: string) => a === b || a === b + 's' || a === b + 'es' || b === a + 's' || b === a + 'es'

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

export function CodenamesHero() {
  return <section className="hero cn-hero">
    <div className="hero-copy">
      <div className="overline">Sala de espera</div>
      <h1>Cone<span>xões</span></h1>
      <p>Uma palavra de pista, três alvos secretos e o outro time ouvindo tudo.</p>
      <div className="hero-eras">4 a 16 jogadores <i>·</i> 2 times</div>
    </div>
    <img className="cn-art" src="/conexoes-banner.webp" alt="" />
  </section>
}

export function CodenamesInstructions() {
  return <section className="instructions">
    <div><LockKeyhole /><p><b>Três alvos secretos por time</b>
      Todos veem as mesmas 16 palavras. A cada rodada, só o capitão de cada time vê os 3 alvos do próprio time.</p></div>
    <div><Lightbulb /><p><b>Uma palavra de pista</b>
      Os dois capitães escrevem ao mesmo tempo. As pistas aparecem juntas, e o outro time também lê.</p></div>
    <div><Crosshair /><p><b>Interceptação em silêncio</b>
      Antes do debate, o porta-voz de cada time aposta numa palavra do adversário. Ninguém fala nessa etapa.</p></div>
    <div><MessagesSquare /><p><b>Debate e palpites</b>
      Discutam na call. Investigadores sugerem com cliques e o porta-voz confirma até 3 palavras. O capitão só assiste.</p></div>
    <div><Trophy /><p><b>Até 4 pontos por rodada</b>
      Cada alvo do próprio time vale 1 ponto e a interceptação certa vale mais 1. Empate no fim leva a uma rodada extra.</p></div>
  </section>
}

export function CodenamesSettings({ cn, send, disabled }: {
  cn: Codenames; send: AppProps['send']; disabled: boolean
}) {
  const configure = (rounds: number, pace: Codenames['pace']) => send({ type: 'codenamesSettings', rounds, pace })
  const { hint, intercept, guess } = cn.seconds
  return <fieldset disabled={disabled}>
    <div className="settings-row">
      <div>
        <h3>Rodadas</h3>
        <Stepper name="rodadas" value={cn.rounds} min={1} max={10} onChange={n => configure(n, cn.pace)} />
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
      <div className="toggle">
        <button aria-pressed={cn.pace === 'normal'} onClick={() => configure(cn.rounds, 'normal')}>Padrão</button>
        <button aria-pressed={cn.pace === 'relaxed'} onClick={() => configure(cn.rounds, 'relaxed')}>Com calma</button>
      </div>
      <p className="cn-hint">Pista {duration(hint)} · interceptação {duration(intercept)} · debate {duration(guess)}</p>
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
  const secs = Math.ceil(ms / 1000)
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
    const clue = step === 'hint' ? (own && cn.myClue) || null : side.clue
    const status = step === 'hint' ? (side.sent ? 'Pista enviada' : 'Escrevendo…')
      : step === 'intercept' ? (side.locked ? 'Aposta travada' : 'Interceptando…')
      : step === 'guess' ? (side.confirmed ? 'Palpites confirmados' : 'Debatendo…')
      : '+' + points(result![team].points) + ' na rodada'
    const captain = byId.get(side.captain)
    return <div className={'cn-clue-card cn-' + team + (own ? ' mine' : '')}>
      <div className="cn-clue-head">
        <TeamIcon team={team} /><span>{NAMES[team]}</span><b>{points(total(cn, team))}</b>
      </div>
      <strong className={'cn-clue' + (clue ? '' : ' empty')} aria-live="polite">
        {clue ?? (step === 'hint' ? '• • •' : 'Sem pista')}
      </strong>
      <small>{captain && <Avatar player={captain} />}<span>{status}</span></small>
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

function Constellation({ team, indices, faint }: { team: Team; indices: number[]; faint?: boolean }) {
  const points = indices.map(i => `${i % 4 + 0.5},${Math.floor(i / 4) + 0.5}`).join(' ')
  return <polygon className={'cn-line cn-' + team + (faint ? ' faint' : '')} points={points} />
}

type Mode = 'intercept' | 'pick' | 'suggest' | null

function Board({ view, mode }: { view: View; mode: Mode }) {
  const { cn, board, byId, state, send, team } = view
  const { result } = cn
  const picks = cn.picks ?? []
  const fans = (i: number) => Object.entries(cn.suggestions ?? {})
    .filter(([, marks]) => marks.includes(i)).flatMap(([uid]) => byId.get(uid) ?? [])
  function choose(index: number) {
    if (mode === 'intercept') send({ type: 'intercept', index: cn.intercept === index ? null : index, roundId: state.roundId })
    else if (mode) send({ type: mode, index, roundId: state.roundId })
  }
  return <section className="cn-board" aria-label="Tabuleiro">
    <div className={'cn-grid' + (mode ? ' choosing' : '')}>
      <svg className="cn-lines" viewBox="0 0 4 4" preserveAspectRatio="none" aria-hidden="true">
        {result ? TEAMS.map(t => <Constellation key={t} team={t} indices={result[t].targets} />)
          : cn.targets && team && <Constellation team={team} indices={cn.targets} faint />}
      </svg>
      {board.map((word, i) => {
        const owner = result ? TEAMS.find(t => result[t].targets.includes(i)) : cn.targets?.includes(i) ? team : undefined
        const picked = !result && picks.includes(i)
        const aimed = !result && cn.intercept === i
        const backers = fans(i)
        const mine = !!cn.suggestions?.[state.me]?.includes(i)
        const full = mode === 'pick' && !picked && picks.length >= TARGETS
        const pressed = mode === 'pick' ? picked : mode === 'intercept' ? aimed : mode === 'suggest' ? mine : undefined
        const marks = result ? TEAMS.flatMap(t => [
          ...(result[t].picks.includes(i) ? [{ team: t, aim: false, ok: result[t].hits.includes(i) }] : []),
          ...(result[t].intercept === i ? [{ team: t, aim: true, ok: result[t].intercepted }] : []),
        ]) : []
        const className = 'cn-card' + (owner ? ' cn-' + owner + (result ? ' owned' : ' target') : result ? ' decoy' : '')
          + (picked ? ' picked' : '') + (aimed ? ' aimed' : '') + (mine ? ' backed' : '')
        const content = <>
          <span className="cn-word" style={{ '--len': Math.max(5, word.length) } as CSSProperties}>{word}</span>
          {owner && <span className="cn-owner" title={result ? 'Alvo do ' + NAMES[owner] : 'Alvo do seu time'}>
            <TeamIcon team={owner} /></span>}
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

function ClueForm({ view }: { view: View }) {
  const { board, send, state, connected, error, cn } = view
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  useEffect(() => { if (error || !connected) setSending(false) }, [error, connected])
  const problem = clueProblem(text, board)
  const clue = text.trim()
  return <form className="cn-clue-form" onSubmit={e => {
    e.preventDefault()
    if (!clue || problem) return
    setSending(true)
    send({ type: 'clue', clue, roundId: state.roundId })
  }}>
    <input aria-label="Sua pista" placeholder="Uma palavra" maxLength={24} value={text} autoComplete="off"
      spellCheck={false} enterKeyHint="send" onChange={e => setText(e.target.value)} />
    {problem && <small className="cn-problem" role="status">{problem}</small>}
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
  const { cn, board } = view
  const result = cn.result!
  return <div className="cn-tally">
    {TEAMS.map(team => {
      const r = result[team]
      return <div key={team} className={'cn-tally-team cn-' + team}>
        <h3><TeamIcon team={team} /> {NAMES[team]} <b>+{r.points}</b></h3>
        <p><small>Palpites</small><span className="cn-words">
          {r.picks.length ? r.picks.map(i => <b key={i} className={r.hits.includes(i) ? 'ok' : 'miss'}>
            {r.hits.includes(i) ? <Check /> : <X />}{board[i]}</b>) : <i>Nenhum</i>}
        </span></p>
        <p><small>Interceptação</small><span className="cn-words">
          {r.intercept === null ? <i>Nenhuma</i> : <b className={r.intercepted ? 'ok' : 'miss'}>
            {r.intercepted ? <Check /> : <X />}{board[r.intercept]}</b>}
        </span></p>
      </div>
    })}
  </div>
}

function Brief({ view }: { view: View }) {
  const { cn, step, state, send, connected, byId, team, side, board } = view
  const me = cn.me
  const name = (uid?: string) => uid === state.me ? 'você' : byId.get(uid ?? '')?.name ?? 'alguém'
  const enemy = team && NAMES[rival(team)]
  let icon: ReactNode = <Eye />
  let role = 'Assistindo'
  if (me) {
    icon = me.role === 'captain' ? <Star /> : me.role === 'speaker' ? <Megaphone /> : <Search />
    role = me.role === 'captain' ? 'Capitão' : me.role === 'speaker' ? 'Porta-voz' : 'Investigador'
  }
  let title: string
  let text: ReactNode
  let action: ReactNode = null
  if (step === 'reveal') {
    const last = state.round >= cn.rounds
    const tie = total(cn, 'red') === total(cn, 'blue')
    title = cn.tiebreak ? 'Apuração da rodada extra' : 'Apuração da rodada'
    text = <Tally view={view} />
    action = isHost(state)
      ? <button className="primary" disabled={!connected} onClick={() => send({ type: 'next', roundId: state.roundId })}>
        {!last ? 'Próxima rodada' : !cn.tiebreak && tie ? 'Rodada de desempate' : 'Ver placar final'} <ChevronRight />
      </button>
      : <p className="wait">Aguardando {hostName(state)} continuar</p>
  } else if (cn.paused) {
    const short = cn.short ?? []
    const present = (s: CodenamesSide) => s.members.filter(uid => byId.get(uid)?.online).length
    const canCover = short.filter(t => !side || (team !== t && me?.role !== 'captain' && present(side) >= 3))
    title = 'Partida pausada'
    text = <>{short.length > 1 ? 'Os dois times precisam' : 'O time ' + NAMES[short[0]] + ' precisa'} de pelo menos
      2 pessoas conectadas. O relógio volta quando alguém reconectar ou entrar.</>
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
      text = <>Uma palavra que ligue as <b>3 palavras destacadas</b>. O time {enemy} também vai ler.</>
      action = <ClueForm view={view} />
    } else if (me.role === 'captain') {
      title = 'Pista enviada'
      text = <>As duas pistas aparecem juntas. A partir de agora, cara de paisagem.</>
    } else {
      title = 'Capitães escrevendo'
      text = <>{name(side.captain)} escreve a pista do seu time. As duas aparecem juntas quando ficarem prontas.</>
    }
  } else if (step === 'intercept') {
    const aim = cn.intercept ?? null
    if (me.role === 'speaker' && !side.locked) {
      title = 'Intercepte o time ' + enemy
      text = <>Em silêncio, marque um provável alvo do {enemy} e trave a aposta.</>
      action = <>
        <p className="cn-current"><small>Aposta</small><Words indices={aim === null ? [] : [aim]} board={board} empty="Nenhuma palavra marcada" /></p>
        <button className="primary" disabled={!connected || aim === null}
          onClick={() => send({ type: 'lock', roundId: state.roundId })}>Travar interceptação <LockKeyhole /></button>
      </>
    } else {
      title = 'Silêncio na call'
      text = me.role === 'speaker' ? 'Aposta travada. Agora é esperar o outro time.'
        : me.role === 'captain' ? <>{name(side.speaker)} escolhe a interceptação do seu time. Capitães não participam.</>
        : <>Clique numa palavra do {enemy} para sugerir. {name(side.speaker)} decide a aposta.</>
      action = <p className="cn-current"><small>Aposta do time</small><Words indices={aim === null ? [] : [aim]} board={board} empty="Nenhuma ainda" /></p>
    }
  } else {
    const picks = cn.picks ?? []
    const list = <p className="cn-current"><small>Palpites do time</small><Words indices={picks} board={board} empty="Nenhum ainda" /></p>
    if (me.role === 'speaker' && !side.confirmed) {
      title = 'Registre os palpites'
      text = 'Ouça o time e escolha até 3 palavras. Vale mudar de ideia até confirmar.'
      action = <>{list}<button className="primary" disabled={!connected || !picks.length}
        onClick={() => send({ type: 'confirm', roundId: state.roundId })}>
        Confirmar palpites ({picks.length}/{TARGETS}) <Check /></button></>
    } else {
      title = side.confirmed ? 'Palpites confirmados' : me.role === 'captain' ? 'Cara de paisagem' : 'Debatam em voz alta'
      text = side.confirmed ? 'Agora é esperar o outro time.'
        : me.role === 'captain' ? 'Você vê as sugestões do time, mas não pode ajudar. Nem suspirar.'
        : <>Clique para sugerir. {name(side.speaker)} confirma até 3 palavras.</>
      action = list
    }
  }
  return <section className="cn-brief">
    <div className="cn-role">{icon}<span>{role}</span>{team && <TeamChip team={team} />}</div>
    <h2>{title}</h2>
    <div className="cn-text">{text}</div>
    {action}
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
  const ms = useRemaining(state, latency)
  const role = cn.me?.role
  const live = connected && !cn.paused && !!side
  const mode: Mode = !live ? null
    : step === 'intercept' ? (role === 'speaker' ? (side!.locked ? null : 'intercept') : role === 'investigator' ? 'suggest' : null)
    : step === 'guess' ? (role === 'speaker' ? (side!.confirmed ? null : 'pick') : role === 'investigator' ? 'suggest' : null)
    : null
  return <main className={'cn-round cn-step-' + step + (team ? ' cn-' + team : '') + (cn.paused ? ' paused' : '')}>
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
  let note = 'Os dois times dividem a vitória.'
  if (winner) {
    const w = cn.score[winner], l = cn.score[rival(winner)]
    note = w.guesses > l.guesses && w.intercepts > l.intercepts ? 'Entendeu o próprio capitão e também o dos outros.'
      : w.guesses > l.guesses ? 'Venceu nos palpites: entendeu melhor o próprio capitão.'
      : 'Venceu nas interceptações: entendeu melhor o capitão dos outros.'
  }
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
          {TEAMS.map(t => <td key={t}><span>{entry.clues[t] ?? 'Sem pista'}</span><b>+{entry.points[t]}</b></td>)}
        </tr>)}</tbody>
      </table>
    </div>}
    {isHost(state) ? <button className="primary" disabled={!connected} onClick={() => send({ type: 'rematch' })}>
      <RotateCcw /> Jogar de novo
    </button> : <p className="wait">Aguardando {hostName(state)} pedir revanche</p>}
  </main>
}
