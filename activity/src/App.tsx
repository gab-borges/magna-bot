import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  ArrowRight, CalendarDays, Check, ChevronRight, CircleHelp, Clock3, Crown,
  Flag, Hourglass, Image as ImageIcon, LoaderCircle, MapPin, Maximize2, Medal,
  Minus, Plane, Play, Plus, RotateCcw, Shuffle, SlidersHorizontal, Trophy, UserPlus, Users, X,
} from 'lucide-react'
import type { AppProps, MapProps, Player, Point, Settings, State } from './types'
import WorldMap from './WorldMap'
import Photo from './Photo'
import '@fontsource-variable/plus-jakarta-sans/index.css'
import '@fontsource-variable/space-grotesk/index.css'
import './style.css'

const colors = ['#3a6bd8', '#bc477c', '#137864', '#8853cb', '#ad512b', '#126b8b']
const format = (n: number) => Math.round(n).toLocaleString('pt-BR')
const lastYear = new Date().getUTCFullYear()
const isHost = (state: State) => state.host === state.me
const hostName = (state: State) => state.players.find(p => p.id === state.host)?.name ?? 'anfitrião'
const rank = (players: Player[]) => [...players].sort((a, b) => b.score - a.score)

function Avatar({ player }: { player: Player }) {
  const [broken, setBroken] = useState(false)
  const color = colors[player.id.charCodeAt(player.id.length - 1) % colors.length]
  return <span className="avatar" aria-hidden style={{ backgroundColor: color }}>
    {player.avatar && !broken
      ? <img src={player.avatar} alt="" onError={() => setBroken(true)} />
      : Array.from(player.name)[0]?.toUpperCase()}
  </span>
}

function Modal({ title, children, onClose, wide }: {
  title: string; children: ReactNode; onClose: () => void; wide?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => { dialog.current!.showModal() }, [])
  return <dialog ref={dialog} className={wide ? 'expanded' : ''} aria-label={title} onCancel={onClose}
    onClick={e => { if (e.target === e.currentTarget) onClose() }}>
    <div className="dialog-inner">
      <div className="row">
        <h2>{title}</h2>
        <button type="button" aria-label="Fechar" className="icon-btn" onClick={onClose}><X /></button>
      </div>
      {children}
    </div>
  </dialog>
}

// While players load the photo, the clock is paused at the full round time.
const Deadline = createContext({ end: 0, paused: false })

function Timer({ state }: { state: State }) {
  const { end, paused } = useContext(Deadline)
  const left = () => Math.max(0, end - performance.now())
  const [ms, setMs] = useState(left)
  useEffect(() => {
    setMs(left)
    if (paused) return
    const timer = window.setInterval(() => setMs(left), 100)
    return () => window.clearInterval(timer)
  }, [end, paused])
  const secs = Math.ceil(ms / 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return <>
    <span className={'timer' + (secs <= 10 ? ' urgent' : '')} role="timer">
      <Clock3 />{pad(Math.floor(secs / 60))}:{pad(secs % 60)}
    </span>
    <div className="time-line"><span style={{ width: (100 * ms / (state.settings.seconds * 1000)) + '%' }} /></div>
  </>
}

function Header({ state, send }: AppProps) {
  const [modal, setModal] = useState<'rules' | 'stop' | null>(null)
  const inGame = state.phase === 'playing' || state.phase === 'reveal'
  const close = () => setModal(null)
  const map = state.settings.location === 'map'
  return <header>
    <div className="shell row">
      <div className="brand">
        <svg width="34" height="30" viewBox="0 0 34 30" aria-hidden="true">
          <path fill="currentColor" d="M0 27 9 3h4l4 10 4-10h4l9 24h-7l-4-12-6 14-6-14-4 12z" />
          <circle cx="17" cy="3.5" r="2" fill="currentColor" />
        </svg>
        <strong>MAGNA</strong>
      </div>
      {inGame && <div className="round">
        <span>Rodada {state.round}<span> / {state.settings.rounds}</span></span>
        {state.phase === 'playing' ? <Timer state={state} /> : <b>Resultado</b>}
      </div>}
      <div className="actions">
        <button className="quiet help" aria-label="Como jogar" onClick={() => setModal('rules')}>
          <CircleHelp /><span>Como jogar</span>
        </button>
        {isHost(state) && (inGame || state.phase === 'loading') &&
          <button className="icon-btn" title="Encerrar partida" aria-label="Encerrar partida"
            onClick={() => setModal('stop')}><X /></button>}
      </div>
    </div>
    {modal === 'rules' && <Modal title="Como jogar" onClose={close}>
      <section className="instructions">
        <div><ImageIcon /><p><b>Procure pistas na foto</b>
          Observe roupas, placas e edifícios. Amplie com a roda do mouse, com dois dedos ou pelos botões.</p></div>
        <div><MapPin /><p><b>{map ? 'Marque um ponto no mapa' : 'Escolha o país'}</b>
          {map ? 'Quanto mais perto do local da foto, mais pontos você ganha. O máximo é 2.500.'
            : 'O país correto vale 2.500 pontos. Se errar, vale a distância do centro do país até a foto.'}</p></div>
        <div><CalendarDays /><p><b>Acerte o ano</b>
          O ano exato vale 2.500 pontos. Cada ano de diferença tira 100 pontos dessa parte do palpite.</p></div>
        <div><Hourglass /><p><b>Confirme antes que o tempo acabe</b>
          O palpite é secreto e pode ser alterado até todos responderem ou o tempo acabar.
          Vence quem somar mais pontos.</p></div>
      </section>
      <button className="primary" onClick={close}>Entendi</button>
    </Modal>}
    {modal === 'stop' && <Modal title="Encerrar a partida?" onClose={close}>
      <p>Todos voltarão à sala de espera e o placar será zerado.</p>
      <div className="actions">
        <button className="secondary" onClick={close}>Cancelar</button>
        <button className="primary" onClick={() => { close(); send({ type: 'stop' }) }}>Encerrar</button>
      </div>
    </Modal>}
  </header>
}

function Postcards() {
  return <div className="postcards" aria-hidden>
    <svg viewBox="0 0 250 112" fill="none">
      <path d="M2 105c24-56 117-6 102-67-10-38-53 1-13 18S161 17 211 16"
        stroke="currentColor" strokeWidth="2" strokeDasharray="6 6" />
    </svg>
    <Plane />
    <div className="postcard"><img src="/postcard2.jpg" alt="" /></div>
    <div className="postcard"><img src="/postcard.jpg" alt="" /></div>
  </div>
}

function Stepper({ name, value, min, max, step = 1, onChange, unit = '' }: {
  name: string; value: number; min: number; max: number; step?: number; unit?: string
  onChange: (n: number) => void
}) {
  const [input, setInput] = useState<string | null>(null)
  function finish() {
    if (input) onChange(Math.min(max, Math.max(min, +input)))
    setInput(null)
  }
  return <div className="stepper">
    <button type="button" disabled={value <= min} aria-label={'Diminuir ' + name}
      onClick={() => onChange(Math.max(min, value - step))}><Minus /></button>
    <label>
      <input aria-label={name} inputMode="numeric" value={input ?? value} maxLength={String(max).length}
        style={{ width: (unit ? 3 : String(max).length) + 'ch' }}
        onFocus={e => e.target.select()} onChange={e => {
          const text = e.target.value
          if (!/^\d*$/.test(text)) return
          setInput(text)
          if (+text >= min && +text <= max) onChange(+text)
        }}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }}
        onBlur={finish} />
      {unit}
    </label>
    <button type="button" disabled={value >= max} aria-label={'Aumentar ' + name}
      onClick={() => onChange(Math.min(max, value + step))}><Plus /></button>
  </div>
}

function Lobby({ state, send, connected, error, invite }: AppProps) {
  const [inviteError, setInviteError] = useState(false)
  const { players } = state
  const host = isHost(state)
  // Consecutive clicks can precede the first server echo. Compose them locally.
  const [pending, setPending] = useState<Settings>()
  useEffect(() => {
    if (!host || !connected || error || (pending && Object.entries(pending).every(
      ([key, value]) => state.settings[key as keyof Settings] === value
    ))) setPending(undefined)
  }, [connected, error, host, pending, state.settings])
  const settings = pending ?? state.settings
  const { location, mode, seconds, rounds } = settings
  const configure = (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch }
    if (next.mode === 'diario') next.rounds = Math.min(5, next.rounds)
    setPending(next)
    send({ type: 'configure', settings: next })
  }
  return <main className="shell lobby">
    <div className="hero">
      <div>
        <div className="overline">Sala de espera</div>
        <h1><span>Magna</span> TimeGuessr</h1>
        <p>Descubra onde e em que ano cada foto foi tirada.</p>
      </div>
      <Postcards />
    </div>
    <div className="lobby-grid">
      <section className="panel rules">
        <h2><SlidersHorizontal /> Regras da partida</h2>
        <fieldset disabled={!host || !connected}>
          <div>
            <h3>Localização</h3>
            <div className="toggle">
              <button aria-pressed={location === 'map'} onClick={() => configure({ location: 'map' })}><MapPin />Mapa</button>
              <button aria-pressed={location === 'country'} onClick={() => configure({ location: 'country' })}><Flag />País</button>
            </div>
          </div>
          <div>
            <h3>Seleção de fotos</h3>
            <div className="toggle">
              <button aria-pressed={mode === 'aleatorio'} onClick={() => configure({ mode: 'aleatorio' })}><Shuffle />Aleatória</button>
              <button aria-pressed={mode === 'diario'} onClick={() => configure({ mode: 'diario' })}><CalendarDays />Desafio diário</button>
            </div>
          </div>
          <div className="settings-row">
            <div>
              <h3>Rodadas</h3>
              <Stepper name="rodadas" value={rounds} min={1} max={mode === 'diario' ? 5 : 15}
                onChange={n => configure({ rounds: n })} />
            </div>
            <div>
              <h3>Tempo por rodada</h3>
              <Stepper name="tempo" value={seconds} min={10} max={120} step={5} unit="s"
                onChange={n => configure({ seconds: n })} />
            </div>
          </div>
        </fieldset>
      </section>
      <section className="panel roster">
        <h2><Users /> Jogadores <span className="count">{players.filter(p => p.online).length}</span></h2>
        <div className="players">
          {players.map(p => <div key={p.id} className={'player' + (p.online ? '' : ' offline')}>
            <Avatar player={p} />
            <strong>{p.name}</strong>
            {p.id === state.me && <small>Você</small>}
            {p.id === state.host ? <span className="badge"><Crown /> Anfitrião</span> :
              <small className="presence">{p.online ? 'Na sala' : 'Ausente'}</small>}
          </div>)}
        </div>
        {invite && <button className="secondary" disabled={!connected} onClick={async () => {
          setInviteError(false)
          try { await invite() } catch { setInviteError(true) }
        }}><UserPlus /> Convidar pelo Discord</button>}
        {inviteError && <small>Convites indisponíveis. Seus amigos podem entrar pela atividade na call.</small>}
        {host ? <button className="primary" disabled={!connected} onClick={() => send({ type: 'start' })}>
          <Play fill="currentColor" /> Iniciar partida
        </button> : <p className="wait">Aguardando {hostName(state)} iniciar a partida</p>}
      </section>
    </div>
  </main>
}

function MapPanel({ timer, ...props }: MapProps & { timer?: State }) {
  const [expanded, setExpanded] = useState(false)
  const [draft, setDraft] = useState<Point>()
  return <div className="map-panel">
    <div className="map-view"><WorldMap {...props} /></div>
    <button type="button" className="expand-map" title="Ampliar mapa" aria-label="Ampliar mapa"
      onClick={() => { setDraft(props.point); setExpanded(true) }}><Maximize2 /></button>
    {expanded && <Modal title={props.answer ? 'Mapa dos palpites' : 'Marque o local'} wide onClose={() => setExpanded(false)}>
      <div className="map-view"><WorldMap {...props} point={draft} onSelect={props.onSelect && setDraft} /></div>
      {timer && <Timer state={timer} />}
      <button className="primary" type="button" onClick={() => {
        if (draft) props.onSelect?.(draft)
        setExpanded(false)
      }}>
        {draft ? 'Usar este ponto' : 'Voltar à rodada'} <Check />
      </button>
    </Modal>}
  </div>
}

function Guesses({ state, send, connected, countries }: AppProps) {
  const { mine, roundId } = state
  const map = state.settings.location === 'map'
  const [point, setPoint] = useState<Point | undefined>(mine?.point)
  const [country, setCountry] = useState(mine?.country ?? '')
  useEffect(() => { if (mine?.country) setCountry(mine.country) }, [mine?.country])
  const [year, setYear] = useState(mine?.year ?? 1950)
  const saved = mine?.year === year && (map
    ? point?.lat === mine.point?.lat && point?.lng === mine.point?.lng
    : country.trim() === mine.country)
  const valid = map ? !!point : !!country.trim()
  return <form className="panel guesses" onSubmit={e => {
    e.preventDefault()
    if (valid && !saved && connected) {
      send({ type: 'guess', roundId, guess: map ? { year, point } : { year, country: country.trim() } })
    }
  }}>
    <div className="location">
      <div className="row">
        <h2><MapPin /> Onde?</h2>
        {map && <small>{point ? 'Ponto marcado' : 'Marque no mapa'}</small>}
      </div>
      {map ? <MapPanel point={point} onSelect={setPoint} timer={state} /> : <>
        <input className="country" aria-label="País" list="countries" placeholder="Digite o país" autoComplete="off"
          value={country} onChange={e => setCountry(e.target.value)} maxLength={60} />
        <datalist id="countries">{countries.map(name => <option key={name} value={name} />)}</datalist>
      </>}
    </div>
    <div className="year">
      <div className="row">
        <h2><CalendarDays /> Quando?</h2>
        <Stepper name="ano" value={year} min={1800} max={lastYear} onChange={setYear} />
      </div>
      <input type="range" min="1800" max={lastYear} value={year} aria-label="Linha do tempo"
        onChange={e => setYear(+e.target.value)} />
      <div className="row"><small>1800</small><small>{lastYear}</small></div>
    </div>
    <button className={'primary' + (saved ? ' saved' : '')} disabled={!connected || !valid || saved || !!state.waiting}>
      {saved ? <> <Check /> Palpite confirmado </> :
        <> {mine ? 'Atualizar palpite' : 'Confirmar palpite'} <ArrowRight /> </>}
    </button>
  </form>
}

function Round(props: AppProps) {
  const { state, send, connected } = props
  const { roundId, waiting } = state
  const [loaded, setLoaded] = useState(false)
  // Sent again after a reconnect. The server ignores repeats.
  useEffect(() => {
    if (loaded && waiting && connected) send({ type: 'ready', roundId })
  }, [loaded, !!waiting, connected, roundId])
  return <main className="shell live">
    <Scores state={state} />
    <div className="board">
      <Photo src={state.photo!} onSettle={() => setLoaded(true)} cover={waiting && <>
        <LoaderCircle />
        <strong>Carregando a foto para todos</strong>
        <small>{waiting.ready} de {waiting.total} prontos. O tempo começa quando todos virem a foto.</small>
      </>} />
      <Guesses {...props} />
    </div>
  </main>
}

// Keep the next photos referenced until they finish downloading into the browser cache.
const early = new Map<string, HTMLImageElement>()
function prefetch(src: string) {
  if (early.has(src)) return
  const image = new Image()
  image.src = src
  early.set(src, image)
  for (const old of early.keys()) if (early.size > 2) early.delete(old)
}

function Scores({ state }: { state: State }) {
  const ordered = rank(state.players)
  return <section className="scores" aria-label="Placar">
    <h3><Trophy /> Placar</h3>
    <div>
      {ordered.map(p =>
        <div key={p.id} className={'player' + (p.online ? '' : ' offline')} title={p.name}>
          <Avatar player={p} /><strong>{p.id === state.me ? 'Você' : p.name}</strong><b>{format(p.score)}</b>
          {p.guessed ? <Check aria-label="Já palpitou" /> : <Clock3 aria-label="Aguardando" />}
        </div>)}
    </div>
  </section>
}

function Reveal({ state, send, connected }: AppProps) {
  const answer = state.answer!
  const last = state.round === state.settings.rounds
  const players = [...state.players].sort((a, b) => (b.result?.points ?? -1) - (a.result?.points ?? -1))
  const pins = players.flatMap((p, i) => p.result?.guess.point
    ? [{ ...p.result.guess.point, name: p.name, color: colors[i % colors.length] }] : [])
  return <main className="shell board reveal">
    <section className="answer panel">
      <Photo src={state.photo!} />
      <div className="caption">
        <h1><MapPin /> {answer.country} <span>{answer.year}</span></h1>
        {answer.description && <p>{answer.description}</p>}
      </div>
    </section>
    <section className="panel results">
      <MapPanel answer={answer.point} pins={pins} />
      <h2><Medal /> Palpites</h2>
      <div className="players">
        {players.map((p, i) => {
          const result = p.result
          const years = result ? Math.abs(result.guess.year - answer.year) : 0
          return <div className="player" key={p.id}>
            <span className="pin-dot" style={{ background: result?.guess.point ? colors[i % colors.length] : 'transparent' }} />
            <Avatar player={p} />
            <div>
              <strong>{p.id === state.me ? 'Você' : p.name}</strong>
              {result ? <small>
                {result.guess.country && result.guess.country + ' · '}
                {result.guess.year} ({years ? (result.guess.year > answer.year ? '+' : '-') + years : 'exato'})
                {result.correctCountry ? ' · País certo' : result.km !== null && ' · ' + format(result.km) + ' km'}
              </small> : <small>Sem palpite</small>}
            </div>
            <div className="points">
              <b>+{format(result?.points ?? 0)}</b><small>{format(p.score)} pts</small>
            </div>
          </div>
        })}
      </div>
      {isHost(state) ? <button className="primary" disabled={!connected} onClick={() => send({ type: 'next' })}>
        {last ? 'Ver pódio' : 'Próxima rodada'} <ChevronRight />
      </button> : <p className="wait">Aguardando {hostName(state)} continuar</p>}
    </section>
  </main>
}

function Final({ state, send, connected }: AppProps) {
  const ordered = rank(state.players)
  const place = (player: Player) => ordered.findIndex(p => p.score === player.score) + 1
  return <main className="shell final">
    <div className="overline">Fim de jogo</div>
    <h1>Placar final</h1>
    <section className="podium">
      {ordered.slice(0, 3).map(p =>
        <div key={p.id}>
          {place(p) === 1 && <Crown />}
          <Avatar player={p} /><strong>{p.name}</strong>
          <b>{format(p.score)} pts</b>
          <div>{place(p)}º</div>
        </div>)}
    </section>
    {ordered.length > 3 && <div className="panel players">
      {ordered.slice(3).map(p => <div key={p.id} className="player">
        {place(p)}º <Avatar player={p} /><strong>{p.name}</strong><b>{format(p.score)} pts</b>
      </div>)}
    </div>}
    {isHost(state) ? <button className="primary" disabled={!connected} onClick={() => send({ type: 'rematch' })}>
      <RotateCcw /> Jogar de novo
    </button> : <p className="wait">Aguardando {hostName(state)} pedir revanche</p>}
  </main>
}

export default function App(props: AppProps) {
  const { state, error, connected } = props
  const message = !connected ? 'Reconectando à sala…' : (error || state.error)
  const deadline = useMemo(() => ({ end: performance.now() + state.remaining, paused: !!state.waiting }), [state])
  // Wait until everyone has this round's photo: the server's upload is shared.
  const ahead = state.phase === 'reveal' || state.phase === 'playing' && !state.waiting ? state.next : null
  useEffect(() => { if (ahead) prefetch(ahead) }, [ahead])
  return <div className={'app phase-' + state.phase}>
    <Deadline value={deadline}>
      <Header key={state.phase} {...props} />
      {message && <div role="alert">{message}</div>}
      {state.phase === 'lobby' && <Lobby {...props} />}
      {state.phase === 'loading' && <main className="preparing">
        <LoaderCircle /><h2>Preparando as fotos…</h2>
      </main>}
      {state.phase === 'playing' && <Round key={state.roundId} {...props} />}
      {state.phase === 'reveal' && <Reveal {...props} />}
      {state.phase === 'final' && <Final {...props} />}
    </Deadline>
  </div>
}
