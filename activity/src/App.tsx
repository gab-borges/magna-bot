import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import {
  ArrowRight, CalendarDays, Check, ChevronRight, CircleHelp, Clock3, Crown,
  Flag, Hourglass, Image as ImageIcon, LoaderCircle, MapPin, Maximize2, Minimize2,
  Play, RotateCcw, Shuffle, LayoutGrid, X,
} from 'lucide-react'
import type { AppProps, Guess, MapProps, Player, Point, Settings, State } from './types'
import GameMenu, { Invite, gameCall } from './GameMenu'
import WorldMap from './WorldMap'
import Photo from './Photo'
import Avatar, { colors } from './Avatar'
import Stepper from './Stepper'
import { SpyAudioSync, SpyHero, SpyInstructions, SpyRound, playerLimit } from './Infiltrado'
import {
  TribunalAudioSync, TribunalFinal, TribunalHero,
  TribunalInstructions, TribunalRound, tribunalPlayerLimit, tribunalStageLabel,
} from './Tribunal'
import { playCourtSfx } from './tribunalAudio'
import {
  CodenamesAudioSync, CodenamesFinal, CodenamesHero,
  CodenamesInstructions, CodenamesRound, CodenamesSettings, CodenamesTeams,
  STEPS, codenamesLimit,
} from './Codenames'
import {
  QuemAudioSync, QuemDeck, QuemDiscord, QuemFinal, QuemHero,
  QuemInstructions, QuemRound, QuemSettings, quemLimit, quemStepLabel,
} from './QuemDisse'
import {
  TimeGuessrAudioSync, TimeGuessrHero, TimeGuessrReadiness,
  TimeGuessrRevealScore, eraLabel, playTimeGuessrConfirm, playTimeGuessrPin, playTimeGuessrTick,
} from './TimeGuessr'
import { PhaseStinger, StageCanvas, burstFromElement, emitBurst, emitConfetti, emitShockwave } from './GameFx'
import type { StingerSpec } from './GameFx'
import { AudioMenu, TitleScreen, useInterfaceSounds, useSceneTransition } from './engine/Shell'
import { clockWarning, playMusic, say } from './engine/audio'
import '@fontsource-variable/plus-jakarta-sans/index.css'
import '@fontsource-variable/space-grotesk/index.css'
import '@fontsource-variable/cinzel/index.css'
import './style.css'
import './game-fx.css'
import './timeguessr.css'
import './infiltrado.css'
import './tribunal.css'
import './codenames.css'
import './quemdisse.css'
import { receivedAt } from './engine/clock'
import './menu.css'

const format = (n: number) => Math.round(n).toLocaleString('pt-BR')
const scoreLabel = (n: number) => format(n) + (n === 1 ? ' pt' : ' pts')
const distance = (km: number) => km < 1 ? format(km * 1000) + ' m' : format(km) + ' km'
const lastYear = new Date().getUTCFullYear()
const isHost = (state: State) => state.host === state.me
const hostName = (state: State) => state.players.find(p => p.id === state.host)?.name ?? 'anfitrião'
const rank = (players: Player[]) => [...players].sort((a, b) => b.score - a.score)
const same = (a?: Guess, b?: Guess) => !!a && !!b && a.year === b.year && a.country === b.country &&
  a.point?.lat === b.point?.lat && a.point?.lng === b.point?.lng

function Ping({ player }: { player: Player }) {
  const ms = player.latency
  if (ms === null || !player.online) return null
  const level = ms < 400 ? 'good' : ms < 1000 ? 'fair' : 'poor'
  return <small className={'ping ' + level} title="Tempo de resposta da conexão">
    {ms < 1000 ? ms + ' ms' : (ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' s'}
  </small>
}

function Modal({ title, children, onClose }: {
  title: string; children: ReactNode; onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => { dialog.current!.showModal() }, [])
  return <dialog ref={dialog} aria-label={title} onCancel={onClose}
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

function Timer({ state, totalSeconds, onUrgentTick }: {
  state: State; totalSeconds?: number; onUrgentTick?: (secs: number) => void
}) {
  const { end, paused } = useContext(Deadline)
  const left = () => paused ? state.remaining : Math.max(0, end - performance.now())
  const [ms, setMs] = useState(left)
  useEffect(() => {
    setMs(left)
    if (paused) return
    const timer = window.setInterval(() => setMs(left), 100)
    return () => window.clearInterval(timer)
  }, [end, paused])
  const secs = Math.ceil(ms / 1000)
  const lastTick = useRef<number | null>(null)
  useEffect(() => {
    if (!onUrgentTick || paused) {
      lastTick.current = null
      return
    }
    if (secs <= 10 && secs > 0) {
      if (lastTick.current !== secs) {
        lastTick.current = secs
        onUrgentTick(secs)
        clockWarning(secs, totalSeconds ?? state.settings.seconds, String(end))
      }
    } else {
      lastTick.current = null
    }
  }, [secs, paused, onUrgentTick])
  const total = totalSeconds ?? state.settings.seconds
  const urgentAt = total <= 20 ? 5 : 10
  const pad = (n: number) => String(n).padStart(2, '0')
  return <>
    <span className={'timer' + (secs <= urgentAt ? ' urgent' : '')} role="timer">
      <Clock3 />{pad(Math.floor(secs / 60))}:{pad(secs % 60)}
    </span>
    <div className="time-line"><span style={{ width: (total > 0 ? Math.min(100, 100 * ms / (total * 1000)) : 0) + '%' }} /></div>
  </>
}

const playTribunalTick = () => playCourtSfx('tick')

function TribunalTimer({ state }: { state: State }) {
  return <Timer state={state} totalSeconds={state.tribunal!.stageSeconds} onUrgentTick={playTribunalTick} />
}

function Header({ state, send, connected }: AppProps) {
  const [modal, setModal] = useState<'rules' | 'stop' | null>(null)
  const { spy, tribunal, codenames, quem } = state
  const inGame = !['lobby', 'loading', 'final'].includes(state.phase)
  const rounds = spy?.rounds ?? tribunal?.rounds ?? codenames?.rounds ?? quem?.total ?? state.settings.rounds
  const close = () => setModal(null)
  const map = state.settings.location === 'map'
  return <header>
    <div className="shell row">
      <div className="brand">
        {spy
          ? <span className="brand-mark spy-mark"><img src="/infiltrado-logo.webp" alt="" /></span>
          : tribunal
            ? <span className="brand-mark tribunal-mark"><img src="/tribunal-logo.webp" alt="" /></span>
            : <img className="brand-mark" src={codenames ? '/conexoes-mark.webp' : quem ? '/quem-mark.webp' : '/logo-mark.webp'} alt="" />}
        <span className="brand-lockup">
          <strong>{spy ? 'Infiltrado' : tribunal ? <>Tribunal <span>da WG</span></>
            : codenames ? <>Code<span>names</span></> : quem ? <>Quem disse <span>isso?</span></>
            : <>Time<span>Guessr</span></>}</strong>
        </span>
      </div>
      {inGame && <div className="round">
        {codenames?.tiebreak ? <span>Rodada extra</span> :
          <span>{tribunal ? 'Caso' : 'Rodada'} {String(state.round).padStart(2, '0')}<span> / {String(rounds).padStart(2, '0')}</span></span>}
        <div className="progress" aria-hidden>
          {Array.from({ length: rounds }, (_, i) =>
            <i key={i} className={i < state.round ? 'lit' : ''} />)}
        </div>
        {state.phase === 'playing'
          ? <Timer state={state} onUrgentTick={playTimeGuessrTick} />
          : tribunal
            ? (state.phase === 'trial' && tribunal.stage !== 'prep' && tribunal.timed && tribunal.stageSeconds > 0
              ? <TribunalTimer state={state} />
              : <b>{tribunalStageLabel(state.phase, tribunal.stage)}</b>)
            : codenames
              ? <b>{STEPS[state.phase as keyof typeof STEPS]}</b>
              : quem ? <b>{quemStepLabel(state.phase, quem)}</b>
              : <b>{state.phase === 'clues' ? 'Dicas' : state.phase === 'vote' ? 'Votação'
                : state.phase === 'lastchance' ? 'Última chance' : 'Resultado'}</b>}
      </div>}
      <div className="actions">
        {state.phase === 'lobby' && isHost(state) &&
          <button className="quiet change-game" aria-label="Trocar jogo" title="Trocar jogo" disabled={!connected} onClick={() => send({type: 'openMenu'})}>
            <LayoutGrid /><span>Trocar jogo</span>
          </button>}
        <AudioMenu />
        <button className="quiet help" aria-label="Como jogar" onClick={() => setModal('rules')}>
          <CircleHelp /><span>Como jogar</span>
        </button>
        {isHost(state) && (inGame || state.phase === 'loading') &&
          <button className="icon-btn" title="Encerrar partida" aria-label="Encerrar partida"
            onClick={() => setModal('stop')}><X /></button>}
      </div>
    </div>
    {modal === 'rules' && <Modal title="Como jogar" onClose={close}>
      {spy ? <SpyInstructions mode={spy.mode} /> : tribunal ? <TribunalInstructions />
        : codenames ? <CodenamesInstructions /> : quem ? <QuemInstructions /> : <section className="instructions">
        <div><ImageIcon /><p><b>Procure pistas</b>Placas, roupas, carros. Use o zoom.</p></div>
        <div><MapPin /><p><b>{map ? 'Marque o local' : 'Escolha o país'}</b>
          {map ? 'Quanto mais perto, mais pontos: até 2.500.' : 'País certo: 2.500 pontos.'}</p></div>
        <div><CalendarDays /><p><b>Acerte o ano</b>Ano exato: 2.500. Cada ano de erro: -100.</p></div>
        <div><Hourglass /><p><b>Confirme a tempo</b>Dá para mudar até o relógio zerar.</p></div>
      </section>}
      <button className="primary" onClick={close}>Entendi</button>
    </Modal>}
    {modal === 'stop' && <Modal title="Encerrar a partida?" onClose={close}>
      <p>Todos voltam à sala. O placar zera.</p>
      <div className="actions">
        <button className="secondary" onClick={close}>Cancelar</button>
        <button className="primary" onClick={() => { close(); send({ type: 'stop' }) }}>Encerrar</button>
      </div>
    </Modal>}
  </header>
}

function Lobby({ state, send, connected, error, invite }: AppProps) {
  const { players, spy, tribunal, codenames, quem } = state
  const limit = spy ? playerLimit(players) : tribunal ? tribunalPlayerLimit(players)
    : codenames ? codenamesLimit(players, codenames) : quem ? quemLimit(players, quem) : ''
  function spySettings(mode: 'similar' | 'blank', rounds: number) {
    send({ type: 'spySettings', mode, rounds })
  }
  function tribunalSettings(patch: Partial<{ rounds: number; twists: boolean; timed: boolean }>) {
    if (!tribunal) return
    send({
      type: 'tribunalSettings',
      rounds: patch.rounds ?? tribunal.rounds,
      twists: patch.twists ?? tribunal.twists,
      timed: patch.timed ?? tribunal.timed,
    })
  }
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
  return <main className={spy ? 'shell lobby spy-lobby' : tribunal ? 'shell lobby tribunal-lobby'
    : codenames ? 'shell lobby cn-lobby' : quem ? 'shell lobby qd-lobby' : 'shell lobby'}>
    {spy ? <SpyHero /> : tribunal ? <TribunalHero /> : codenames ? <CodenamesHero /> : quem ? <QuemHero />
      : <TimeGuessrHero />}
    <div className={quem?.deck?.discord ? 'lobby-grid qd-with-source' : 'lobby-grid'}>
      {quem?.deck?.discord && <QuemDiscord state={state} send={send} connected={connected} />}
      <section className="panel rules">
        <h2>Regras da partida</h2>
        {spy ? <fieldset disabled={!host || !connected}>
          <div>
            <h3>O que o infiltrado recebe?</h3>
            <div className="toggle">
              <button aria-pressed={spy.mode === 'similar'}
                onClick={() => spySettings('similar', spy.rounds)}>Palavra parecida</button>
              <button aria-pressed={spy.mode === 'blank'}
                onClick={() => spySettings('blank', spy.rounds)}>Sem palavra</button>
            </div>
            <p className="spy-hint">{spy.mode === 'similar'
              ? 'O infiltrado recebe outra palavra e não sabe que é ele.'
              : 'O infiltrado sabe seu papel e improvisa a dica.'}</p>
          </div>
          <div className="spy-rounds">
            <h3>Rodadas</h3>
            <Stepper name="rodadas" value={spy.rounds} min={1} max={10}
              onChange={n => spySettings(spy.mode, n)} />
          </div>
        </fieldset> : tribunal ? <fieldset disabled={!host || !connected}>
          <div className="tribunal-rounds">
            <h3>Casos</h3>
            <Stepper name="casos" value={tribunal.rounds} min={1} max={10}
              onChange={n => tribunalSettings({ rounds: n })} />
          </div>
          <div>
            <h3>Reviravoltas</h3>
            <div className="toggle">
              <button aria-pressed={tribunal.twists}
                onClick={() => tribunalSettings({ twists: true })}>Ativadas</button>
              <button aria-pressed={!tribunal.twists}
                onClick={() => tribunalSettings({ twists: false })}>Desativadas</button>
            </div>
            <p className="tribunal-hint">O Magna abre uma prova surpresa antes das alegações finais.</p>
          </div>
          <div>
            <h3>Cronômetro</h3>
            <div className="toggle">
              <button aria-pressed={tribunal.timed}
                onClick={() => tribunalSettings({ timed: true })}>Oficial</button>
              <button aria-pressed={!tribunal.timed}
                onClick={() => tribunalSettings({ timed: false })}>Livre</button>
            </div>
            <p className="tribunal-hint">{tribunal.timed
              ? 'Preparo sem tempo. Falas de 1m a 1m30s, 2m no júri e 45s na reviravolta.'
              : 'Sem relógio, no ritmo da call.'}</p>
          </div>
        </fieldset> : codenames ? <CodenamesSettings cn={codenames} send={send} disabled={!host || !connected} />
        : quem ? <QuemSettings quem={quem} send={send} disabled={!host || !connected} />
        : <fieldset disabled={!host || !connected}>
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
        </fieldset>}
      </section>
      {quem?.deck && <QuemDeck state={state} send={send} connected={connected} />}
      <section className="panel roster">
        <h2>Jogadores <span className="count">{players.filter(p => p.online).length}</span></h2>
        {codenames ? <CodenamesTeams state={state} send={send} connected={connected} /> : <div className="players">
          {players.map(p => <div key={p.id} className={'player' + (p.online ? '' : ' offline')}>
            <Avatar player={p} />
            <strong>{p.name}</strong>
            {p.id === state.me && <small>Você</small>}
            <Ping player={p} />
            {p.id === state.host ? <span className="badge"><Crown /> Anfitrião</span> :
              <small className="presence">{p.online ? 'Na sala' : 'Ausente'}</small>}
          </div>)}
        </div>}
        <Invite connected={connected} invite={invite} />
        {limit && <small>{limit}</small>}
        {!limit && quem?.deck?.discord && <small role="status">
          {quem.deck.planned} {quem.deck.planned === 1 ? 'rodada' : 'rodadas'} · {quem.deck.fair
            ? 'Com placar' : 'Sem placar porque alguns jogadores já conhecem muitas respostas'}
        </small>}
        {host ? <button className="primary" disabled={!connected || !!limit} onClick={() => send({ type: 'start' })}>
          <Play fill="currentColor" /> {tribunal ? 'Iniciar sessão' : 'Iniciar partida'}
        </button> : <p className="wait">Aguardando {hostName(state)} iniciar {tribunal ? 'a sessão' : 'a partida'}</p>}
      </section>
    </div>
  </main>
}

// Keep both views mounted so switching focus preserves the photo and map.
function Board({ photo, map, children }: { photo: ReactNode; map?: MapProps; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    if (!map) return
    function key(event: KeyboardEvent) {
      if (event.repeat || event.ctrlKey || event.altKey || event.metaKey ||
          document.querySelector('dialog[open]')) return
      if (event.key === 'Escape') setExpanded(false)
      if (event.key.toLowerCase() === 'm' && !(event.target instanceof HTMLInputElement)) {
        setExpanded(value => !value)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [!!map])
  const action = expanded ? 'Recolher mapa' : 'Ampliar mapa'
  return <main className={'board' + (expanded ? ' map-first' : '') + (map ? '' : ' country-mode')}>
    <section className="viewer">{photo}</section>
    {map && <section className="map-panel">
      <WorldMap {...map} />
      <button type="button" className="expand-map" aria-label={action} title={action + ' (M)'}
        aria-expanded={expanded} aria-keyshortcuts="M" onClick={() => setExpanded(!expanded)}>
        {expanded ? <Minimize2 /> : <Maximize2 />}
        {action} <kbd>M</kbd>
      </button>
    </section>}
    {children}
  </main>
}

function Round({ state, send, connected, countries, error }: AppProps) {
  const { mine, roundId, waiting } = state
  const [loaded, setLoaded] = useState(false)
  // Sent again after a reconnect. The server ignores repeats.
  useEffect(() => {
    if (loaded && waiting && connected) send({ type: 'ready', roundId })
  }, [loaded, !!waiting, connected, roundId])
  const map = state.settings.location === 'map'
  const [point, setPoint] = useState<Point | undefined>(mine?.point)
  const [country, setCountry] = useState(mine?.country ?? '')
  useEffect(() => { if (mine?.country) setCountry(mine.country) }, [mine?.country])
  const [year, setYear] = useState(mine?.year ?? 1950)
  const current: Guess = map ? { year, point } : { year, country: country.trim() }
  const saved = same(mine, current)
  // Not confirmed yet. Sent again when a dropped connection comes back.
  const [sent, setSent] = useState<Guess>()
  const pending = !saved && same(sent, current)
  useEffect(() => { if (connected && pending) send({ type: 'guess', roundId, guess: sent! }) }, [connected])
  useEffect(() => { if (error) setSent(undefined) }, [error])
  const valid = map ? !!point : !!country.trim()
  const roundStinger = useMemo<StingerSpec | null>(() => waiting ? null : ({
    id: `tg:round:${roundId}`,
    eyebrow: `Rodada ${String(state.round).padStart(2, '0')}`,
    title: 'Onde e quando?',
    badge: map ? 'Mapa + Ano' : 'País + Ano',
    portrait: '/logo.webp',
    accent: 'gold',
  }), [roundId, state.round, map, waiting])
  return <Board map={map ? { point, onSelect: p => { playTimeGuessrPin(); setPoint(p) }, mapKey: state.mapKey } : undefined} photo={<>
    <PhaseStinger spec={roundStinger} seconds={1.5} />
    <Photo src={state.photo!} onSettle={() => setLoaded(true)} cover={waiting && <>
      <LoaderCircle />
      <strong>Carregando a foto para todos</strong>
      <small>{waiting.ready} de {waiting.total} prontos. O tempo começa quando todos virem a foto.</small>
    </>} />
  </>}>
    <form className="guesses" onSubmit={e => {
      e.preventDefault()
      if (valid && !saved && !pending) {
        playTimeGuessrConfirm()
        burstFromElement(e.currentTarget.querySelector('.primary'), { count: 20, colors: ['#FDEAA0', '#6EE7A8', '#FFFFFF'] })
        setSent(current)
        send({ type: 'guess', roundId, guess: current })
      }
    }}>
      <div className="location">
        {map ? <div className="row">
          <span><MapPin /> {point ? 'Ponto marcado' : 'Marque o local no mapa'}</span>
          {point && <small>{point.lat.toFixed(5)}°, {point.lng.toFixed(5)}°</small>}
        </div> : <>
          <h2>País da foto</h2>
          <input className="country" aria-label="País" list="countries" placeholder="Digite o país" autoComplete="off"
            value={country} onChange={e => setCountry(e.target.value)} maxLength={60} />
          <datalist id="countries">{countries.map(name => <option key={name} value={name} />)}</datalist>
        </>}
      </div>
      <div className="year">
        <div className="row">
          <div className="tg-year-head">
            <h2>Ano da foto</h2>
            <span className="tg-era-pill">{eraLabel(year)}</span>
          </div>
          <Stepper name="ano" value={year} min={1800} max={lastYear} onChange={setYear} />
        </div>
        <input type="range" min="1800" max={lastYear} value={year} aria-label="Linha do tempo"
          style={{ '--p': ((year - 1800) / (lastYear - 1800) * 100) + '%' } as CSSProperties}
          onChange={e => setYear(+e.target.value)} />
        <div className="years">
          {[1800, 1850, 1900, 1950, 2000, lastYear].map(n =>
            <small key={n} style={{ left: (n - 1800) / (lastYear - 1800) * 100 + '%' }}>{n}</small>)}
        </div>
      </div>
      <TimeGuessrReadiness valid={valid} saved={saved} map={map} waiting={!!state.waiting} />
      <button className={'primary' + (saved ? ' saved' : '')} disabled={!valid || saved || pending || !!state.waiting}>
        {saved ? <> <Check /> Palpite confirmado </> :
          pending ? <> <LoaderCircle className="spin" /> {connected ? 'Enviando palpite…' : 'Enviando ao reconectar…'} </> :
          <> {mine ? 'Atualizar palpite' : 'Confirmar palpite'} <ArrowRight /> </>}
      </button>
      <Scores state={state} />
    </form>
  </Board>
}

// Keep all upcoming match photos downloaded & decoded in memory so round switches are instant.
const early = new Map<string, HTMLImageElement>()
let prefetchGen = 0
function prefetchAll(urls: string[]) {
  const gen = ++prefetchGen
  const pending = urls.filter(src => src && !early.has(src))
  if (!pending.length) return
  let cursor = 0
  const worker = async () => {
    while (cursor < pending.length && gen === prefetchGen) {
      const src = pending[cursor++]
      if (early.has(src)) continue
      const image = new Image()
      image.decoding = 'async'
      image.src = src
      early.set(src, image)
      for (const old of early.keys()) {
        if (early.size > 16) early.delete(old)
      }
      await new Promise<void>(resolve => {
        if (image.complete) {
          if (typeof image.decode === 'function') image.decode().catch(() => {}).finally(resolve)
          else resolve()
          return
        }
        const done = () => {
          if (typeof image.decode === 'function') image.decode().catch(() => {}).finally(resolve)
          else resolve()
        }
        image.addEventListener('load', done, { once: true })
        image.addEventListener('error', () => { early.delete(src); resolve() }, { once: true })
      })
    }
  }
  const workers = Math.min(2, pending.length)
  for (let i = 0; i < workers; i++) void worker()
}
function clearPrefetch() {
  prefetchGen += 1
  early.clear()
}

function Scores({ state }: { state: State }) {
  const ordered = rank(state.players)
  return <section className="scores" aria-label="Placar">
    <h3>Placar <span>Palpites {ordered.filter(p => p.guessed).length}/{ordered.length}</span></h3>
    <div>
      {ordered.map(p =>
        <div key={p.id} className={'player' + (p.online ? '' : ' offline')} title={p.name}>
          <Avatar player={p} /><strong>{p.id === state.me ? 'Você' : p.name}</strong><Ping player={p} />
          <b>{format(p.score)}</b>
          {p.guessed ? <Check aria-label="Já palpitou" /> : <Clock3 aria-label="Aguardando" />}
        </div>)}
    </div>
  </section>
}

function Reveal({ state, send, connected, error }: AppProps) {
  const [advancing, setAdvancing] = useState(false)
  const nextReady = state.nextReady ?? []
  const votedNext = nextReady.includes(state.me)
  const onlineCount = Math.max(1, state.players.filter(p => p.online).length)
  useEffect(() => {
    if (!connected || error || votedNext) setAdvancing(false)
  }, [connected, error, votedNext])
  useEffect(() => {
    setAdvancing(false)
  }, [state.roundId])
  const answer = state.answer!
  const last = state.round === state.settings.rounds
  const myPts = state.players.find(p => p.id === state.me)?.result?.points ?? 0
  const players = [...state.players].sort((a, b) => (b.result?.points ?? -1) - (a.result?.points ?? -1))
  const pins = players.flatMap((p, i) => p.result?.guess.point
    ? [{ ...p.result.guess.point, name: p.name, color: colors[i % colors.length] }] : [])
  const revealStinger = useMemo<StingerSpec>(() => ({
    id: `tg:reveal:${state.roundId}`,
    eyebrow: answer.country,
    title: String(answer.year),
    badge: myPts >= 4000 ? 'Na mosca!' : `+${format(myPts)} pts`,
    portrait: '/logo.webp',
    accent: myPts >= 4000 ? 'mint' : 'gold',
  }), [state.roundId, answer.country, answer.year, myPts])
  useEffect(() => {
    emitShockwave({ color: myPts >= 4000 ? '#6EE7A8' : '#F8D67B' })
    emitBurst({ count: myPts >= 4000 ? 44 : 26, colors: ['#FDEAA0', '#6EE7A8', '#76A9DB', '#FFFFFF'], speed: 380 })
  }, [state.roundId, myPts])
  return <Board map={{ answer: answer.point, pins, mapKey: state.mapKey }} photo={<>
    <PhaseStinger spec={revealStinger} seconds={1.5} />
    <Photo src={state.photo!} />
    <div className="caption">
      <h1>{answer.country}<span>{answer.year}</span></h1>
      {answer.description && <p>{answer.description}</p>}
    </div>
  </>}>
    <section className="results">
      <h2>Palpites <small><MapPin /> Local da foto</small></h2>
      <div className="players">
        {players.map((p, i) => {
          const result = p.result
          const years = result ? Math.abs(result.guess.year - answer.year) : 0
          const isNextReady = nextReady.includes(p.id)
          return <div className="player" key={p.id}>
            <span className="pin-avatar" style={{ borderColor: result?.guess.point ? colors[i % colors.length] : 'transparent' }}>
              <Avatar player={p} />
            </span>
            <div>
              <strong className="results-name">
                <span>{p.id === state.me ? 'Você' : p.name}</span>
                {isNextReady && <Check className="tg-next-ok" aria-label="Pronto para avançar" />}
              </strong>
              {result ? <>
                <small>
                  {result.guess.country && result.guess.country + ' · '}
                  {result.guess.year} ({years ? (result.guess.year > answer.year ? '+' : '-') + years : 'exato'})
                  {result.correctCountry ? ' · País certo' : result.km !== null && ' · ' + distance(result.km)}
                </small>
                <TimeGuessrRevealScore result={result} answerYear={answer.year} />
              </> : <small>Sem palpite</small>}
            </div>
            <div className="points">
              <b>+{format(result?.points ?? 0)}</b><small>{scoreLabel(p.score)}</small>
            </div>
          </div>
        })}
      </div>
      <button
        className={'primary' + (votedNext ? ' saved' : '')}
        disabled={!connected || advancing || votedNext}
        aria-busy={advancing}
        onClick={e => {
          setAdvancing(true)
          burstFromElement(e.currentTarget, { count: 16, colors: ['#FDEAA0', '#6EE7A8', '#FFFFFF'] })
          send({ type: 'next', roundId: state.roundId })
        }}
      >
        {votedNext ? <><Check /> Pronto ({nextReady.length}/{onlineCount}) - aguardando</> :
          advancing ? <><LoaderCircle className="spin" /> {last ? 'Abrindo pódio…' : 'Carregando rodada…'}</> :
          <>{last ? 'Ver pódio' : 'Próxima rodada'}{nextReady.length > 0 && ` (${nextReady.length}/${onlineCount})`} <ChevronRight /></>}
      </button>
    </section>
  </Board>
}

function Final({ state, send, connected }: AppProps) {
  const ordered = rank(state.players)
  const place = (player: Player) => ordered.findIndex(p => p.score === player.score) + 1
  useEffect(() => {
    emitConfetti({ count: 110 })
  }, [])
  return <main className="shell final">
    <img className="final-crest" src={state.spy ? '/infiltrado-logo.webp' : '/logo.webp'} alt="" />
    <div className="overline">Fim de jogo</div>
    <h1>Placar final</h1>
    <section className="podium">
      {ordered.slice(0, 3).map(p =>
        <div key={p.id}>
          {place(p) === 1 && <Crown />}
          <Avatar player={p} /><strong>{p.name}</strong>
          <b>{scoreLabel(p.score)}</b>
          <div>{place(p)}º</div>
        </div>)}
    </section>
    {ordered.length > 3 && <div className="panel players">
      {ordered.slice(3).map(p => <div key={p.id} className="player">
        {place(p)}º <Avatar player={p} /><strong>{p.name}</strong><b>{scoreLabel(p.score)}</b>
      </div>)}
    </div>}
    {isHost(state) ? <div className="final-actions">
      <button className="primary" disabled={!connected} onClick={() => send({ type: 'rematch' })}>
        <RotateCcw /> Jogar de novo
      </button>
      <button className="secondary" disabled={!connected} onClick={() => send({ type: 'openMenu' })}>
        <LayoutGrid /> Trocar jogo
      </button>
    </div> : <p className="wait">Aguardando {hostName(state)} pedir revanche</p>}
  </main>
}

const gameKeyOf = (state: State) => state.spy ? 'infiltrado' : state.tribunal ? 'tribunal'
  : state.codenames ? 'codenames' : state.quem ? 'quemdisse' : 'timeguessr'

// Screens the curtain passes between: menu, lobby, the match and the podium. Steps inside a round use stingers.
function sceneOf(state: State) {
  if (state.phase === 'menu') return { scene: 'menu', tone: 'menu' }
  const stage = state.phase === 'lobby' || state.phase === 'final' ? state.phase
    : state.phase === 'loading' ? 'lobby' : 'match'
  const game = gameKeyOf(state)
  return { scene: game + ':' + stage, tone: game }
}

export default function App(props: AppProps) {
  const { scene, tone } = sceneOf(props.state)
  const [shown, curtain] = useSceneTransition(scene, tone, props)
  return <>
    <Screen {...shown} />
    {curtain}
  </>
}

function Screen(props: AppProps) {
  const { state, error, connected, latency } = props
  const message = !connected ? 'Reconectando à sala…' : (error || state.error)
  // End this player's clock early by their round trip, so a guess made in time also arrives in time.
  const deadline = useMemo(() => ({
    end: receivedAt(state) + state.remaining - Math.min(latency ?? 0, 5000), paused: !!state.waiting,
  }), [state])
  // Once round 1's photo finishes loading (or during reveal), preload and cache all remaining match photos.
  const upcomingKey = (state.phase === 'reveal' || (state.phase === 'playing' && !state.waiting))
    ? (state.upcoming?.length ? state.upcoming : state.next ? [state.next] : []).join('|')
    : ''
  useEffect(() => {
    if (upcomingKey) {
      prefetchAll(upcomingKey.split('|'))
    } else if (state.phase === 'menu' || state.phase === 'lobby' || state.phase === 'final') {
      clearPrefetch()
    }
  }, [upcomingKey, state.phase])
  const spyRound = state.spy && state.phase !== 'lobby' && state.phase !== 'final'
  const tribunalRound = state.tribunal && state.phase !== 'lobby' && state.phase !== 'final'
  const codenamesRound = state.codenames && ['hint', 'intercept', 'guess', 'reveal'].includes(state.phase)
  const quemRound = state.quem?.round && ['guess', 'reveal'].includes(state.phase)
  const gameKey = gameKeyOf(state)
  const isTimeGuessr = gameKey === 'timeguessr' && state.phase !== 'menu'
  useInterfaceSounds()
  useEffect(() => { if (state.phase === 'menu') playMusic(['title', 'menu']) }, [state.phase])
  // The narrator marks the big moves between screens: which game was picked,
  // a rematch, and the way back to the game select.
  const pickedFrom = useRef(state.phase)
  useEffect(() => {
    const from = pickedFrom.current, to = state.phase
    pickedFrom.current = to
    if (from === to) return
    if (from === 'menu' && to === 'lobby') say(gameCall(gameKey), { delay: 0.35 })
    else if (from === 'final' && to !== 'menu') say('/vo/magna/rematch.mp3', { delay: 0.35 })
    else if (to === 'menu' && from !== 'lobby') say('/vo/magna/choose.mp3', { delay: 0.5 })
  }, [state.phase, gameKey])
  return <div className={'app phase-' + (spyRound ? 'spy' : tribunalRound ? 'tribunal' : codenamesRound ? 'codenames'
    : quemRound ? 'quem' : state.phase)
    + (isTimeGuessr ? ' game-timeguessr' : '')
    + (state.spy ? ' game-infiltrado' : '')
    + (state.tribunal ? ' game-tribunal' : '')
    + (state.codenames ? ' game-codenames' : '')
    + (state.quem ? ' game-quem' : '')}>
    <StageCanvas />
    <TitleScreen players={state.players.filter(p => p.online).length} />
    <Deadline value={deadline}>
      {isTimeGuessr && <TimeGuessrAudioSync state={state} />}
      {state.spy && <SpyAudioSync state={state} />}
      {state.tribunal && <TribunalAudioSync state={state} />}
      {state.codenames && <CodenamesAudioSync state={state} />}
      {state.quem && <QuemAudioSync state={state} />}
      {state.phase === 'menu' ? <GameMenu {...props} /> : <Header key={state.phase + gameKey} {...props} />}
      {message && <div role="alert">{message}</div>}
      {state.phase === 'lobby' && <Lobby key={gameKey} {...props} />}
      {state.phase === 'loading' && <main className="preparing">
        <img className="splash-logo" src="/logo.webp" alt="" />
        <div className="preparing-status">
          <LoaderCircle />
          <h2>Preparando as fotos…</h2>
        </div>
      </main>}
      {state.phase === 'playing' && <Round key={state.roundId} {...props} />}
      {spyRound && <SpyRound key={state.roundId} {...props} />}
      {tribunalRound && <TribunalRound key={state.roundId} {...props} />}
      {codenamesRound && <CodenamesRound key={state.roundId} {...props} />}
      {quemRound && <QuemRound key={state.roundId} {...props} />}
      {!state.spy && !state.tribunal && !state.codenames && !state.quem && state.phase === 'reveal' && <Reveal {...props} />}
      {state.phase === 'final' && (state.tribunal ? <TribunalFinal {...props} />
        : state.codenames ? <CodenamesFinal {...props} /> : state.quem ? <QuemFinal {...props} /> : <Final {...props} />)}
    </Deadline>
  </div>
}
