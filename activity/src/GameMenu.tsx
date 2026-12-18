import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { ArrowRight, Crown, UserPlus, Users } from 'lucide-react'
import type { AppProps, Player } from './types'
import Avatar from './Avatar'
import { TITLE } from './Codenames'
import { TITLE as QUEM_TITLE } from './QuemDisse'
import { AudioMenu } from './engine/Shell'
import { say } from './engine/audio'

export function Invite({ invite, connected }: Pick<AppProps, 'invite' | 'connected'>) {
  const [error, setError] = useState(false)
  if (!invite) return null
  return <>
    <button className="secondary invite-btn" disabled={!connected} onClick={async () => {
      setError(false)
      try { await invite() } catch { setError(true) }
    }}><UserPlus /> Convidar pelo Discord</button>
    {error && <small role="status">Convites indisponíveis. Seus amigos podem entrar pela atividade na call.</small>}
  </>
}

const games = [
  { id: 'timeguessr', title: 'TimeGuessr', cover: '/timeguessr-banner.webp', scene: '/timeguessr-bg.webp',
    players: 'Solo ou em grupo', description: 'Onde e quando?' },
  { id: 'infiltrado', title: 'Infiltrado', cover: '/infiltrado-banner.webp', scene: '/infiltrado-bg.webp',
    players: '3 a 12 jogadores', description: 'Quem está blefando?' },
  { id: 'tribunal', title: 'Tribunal da WG', cover: '/tribunal-banner.webp', scene: '/tribunal-courtroom-bg.webp',
    players: '4 a 12 jogadores', description: 'Defenda o indefensável.' },
  { id: 'codenames', title: TITLE, cover: '/conexoes-banner.webp', scene: '/codenames-bg.webp',
    players: '4 a 16 jogadores', description: 'Uma pista, três alvos.' },
  { id: 'quemdisse', title: QUEM_TITLE, cover: '/quem-banner.webp', scene: '/quem-banner.webp',
    players: '2 a 12 jogadores', description: 'Quem mandou essa?' },
] as const

const NUMERALS = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI']
// A fixed scatter of stars, the same on every visit.
const STARS = Array.from({ length: 90 }, (_, i) => {
  const angle = i * 2.39996, radius = 60 + ((i * 7919) % 431)
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, r: i % 9 === 0 ? 2.4 : i % 3 === 0 ? 1.5 : 0.9 }
})
// Two constellations drawn on the turning sky.
const CONSTELLATIONS = [
  [[-310, -120], [-250, -168], [-190, -150], [-150, -205], [-90, -190]],
  [[150, 220], [205, 170], [270, 190], [300, 250], [235, 285], [205, 170]],
]

/** Magna's observatory: a brass astrolabe turning over a slow night sky. */
function Astrolabe() {
  return <svg className="stage-astrolabe" viewBox="-500 -500 1000 1000">
    <g className="astro-sky">
      {STARS.map((s, i) => <circle key={i} cx={s.x} cy={s.y} r={s.r} className={'astro-star t' + (i % 3)} />)}
      {CONSTELLATIONS.map((line, i) => <g key={i} className="astro-constellation">
        <polyline points={line.map(p => p.join(',')).join(' ')} />
        {line.map(([x, y], j) => <circle key={j} cx={x} cy={y} r="3.2" />)}
      </g>)}
    </g>
    <g className="astro-limb">
      <circle r="488" /><circle r="470" className="thin" /><circle r="404" /><circle r="356" className="thin" />
      {Array.from({ length: 120 }, (_, i) => <line key={i} className={i % 10 ? 'tick' : 'tick major'}
        x1="0" y1={-470} x2="0" y2={i % 10 ? -458 : -440} transform={`rotate(${i * 3})`} />)}
      {NUMERALS.map((n, i) => <g key={n}>
        <line className="spoke" x1="0" y1="-404" x2="0" y2="-356" transform={`rotate(${i * 30 - 15})`} />
        <text y="-372" transform={`rotate(${i * 30})`}>{n}</text>
      </g>)}
    </g>
    <g className="astro-rete">
      <circle r="300" className="dashed" />
      <circle cx="0" cy="-70" r="236" className="ecliptic" />
      <circle r="120" className="thin" />
      {Array.from({ length: 8 }, (_, i) => <path key={i} transform={`rotate(${i * 45})`}
        d={i % 2 ? 'M0 -24 L9 -150 L0 -170 L-9 -150 Z' : 'M0 -24 L12 -250 L0 -290 L-12 -250 Z'} />)}
      <circle r="18" className="hub" />
    </g>
  </svg>
}

/** Behind the menu: the observatory, which gives way to the scene of the game in focus. */
function Backdrop({ scene }: { scene: string | null }) {
  return <div className={'menu-stage' + (scene ? ' has-scene' : '')} aria-hidden="true">
    <div className="stage-aurora"><i /><i /><i /></div>
    <div className="stage-stars" /><div className="stage-stars far" />
    <Astrolabe />
    <i className="stage-comet" />
    {games.map(game => <div key={game.id} className={'stage-scene ' + game.id + (scene === game.id ? ' on' : '')}
      style={{ backgroundImage: `url(${game.scene})` }} />)}
    <div className="stage-vignette" />
  </div>
}

/** Who leads the room. The leader can hand the lead to anyone else here. */
function Leader({ leader, others, mine, send, connected }: {
  leader?: Player; others: Player[]; mine: boolean; connected: boolean; send: AppProps['send']
}) {
  const [open, setOpen] = useState(false)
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
  if (!leader) return null
  const label = <><Crown /> {mine ? 'Você lidera' : leader.name}</>
  if (!mine || !others.length) return <span className="menu-leader" title="Líder da sala">{label}</span>
  return <div className="menu-lead" ref={ref}>
    <button className="menu-leader" aria-expanded={open} title="Passar a liderança" disabled={!connected}
      onClick={() => setOpen(!open)} data-sfx={open ? 'ui_close' : 'ui_open'}>{label}</button>
    {open && <div className="lead-panel" role="menu" aria-label="Passar a liderança para">
      {others.map(p => <button key={p.id} role="menuitem" onClick={() => {
        setOpen(false)
        send({ type: 'passHost', player: p.id })
      }}><Avatar player={p} /> {p.name}</button>)}
    </div>}
  </div>
}

/** The narrator's line for each game, said on hover in the menu and to everyone when it is picked. */
export const gameCall = (id: string) => `/vo/magna/game_${id}.mp3`

export default function GameMenu({ state, send, connected, invite }: AppProps) {
  const host = state.me === state.host
  // Say a game's name after the pointer rests on it, once per visit.
  const dwell = useRef<number>(0)
  const spoken = useRef('')
  // The backdrop follows the game in focus; leaving waits a moment so moving between cards does not flash.
  const [spot, setSpot] = useState<string | null>(null)
  const away = useRef<number>(0)
  const hover = (id: string | null) => {
    window.clearTimeout(dwell.current)
    window.clearTimeout(away.current)
    if (!id) {
      away.current = window.setTimeout(() => setSpot(null), 160)
      return
    }
    setSpot(id)
    dwell.current = window.setTimeout(() => {
      if (spoken.current !== id) say(gameCall(id))
      spoken.current = id
    }, 350)
  }
  const players = state.players.filter(p => p.online)
  const leader = players.find(p => p.id === state.host)
  const votes = state.votes ?? {}
  const voters = (id: string) => players.filter(p => votes[p.id] === id)
  useEffect(() => () => { window.clearTimeout(dwell.current); window.clearTimeout(away.current) }, [])
  return <>
  <Backdrop scene={spot ?? votes[state.me] ?? null} />
  <main className="game-menu shell">
    <div className="menu-options"><AudioMenu /></div>
    <h1 className="games-title">
      <span className="games-mark"><img src="/magna-games.webp" alt="" /></span>
      <span>Magna <em>Games</em></span>
    </h1>
    <p className="menu-prompt" role="status">{host ? 'Escolha um jogo' : 'Vote no próximo jogo'}</p>
    <div className="game-grid" role="group" aria-label="Jogos disponíveis">
      {games.map((game, i) => <button key={game.id}
        className={'game-tile ' + game.id + (votes[state.me] === game.id ? ' voted' : '')}
        style={{ '--i': i } as CSSProperties}
        onPointerEnter={() => hover(game.id)} onPointerLeave={() => hover(null)}
        onFocus={() => hover(game.id)} onBlur={() => hover(null)} data-sfx="select"
        aria-label={game.title} aria-describedby={game.id + '-info'} aria-pressed={host ? undefined : votes[state.me] === game.id}
        disabled={!connected} onClick={() => send({ type: host ? 'selectGame' : 'gameVote', game: game.id })}>
        <span className="tile-art"><img src={game.cover} alt="" /></span>
        <span className="tile-info" id={game.id + '-info'}>
          <span className="tile-count"><Users /> {game.players}</span>
          <strong>{game.title}</strong>
          <span className="tile-description">{game.description}</span>
        </span>
        {host && <span className="tile-arrow"><ArrowRight /></span>}
        {voters(game.id).length > 0 && <span className="tile-votes" title={voters(game.id).map(p => p.name).join(', ')}>
          {voters(game.id).map(p => <Avatar key={p.id} player={p} />)}
        </span>}
      </button>)}
    </div>
    <div className="menu-room">
      <div className="menu-presence">
        <span className="menu-faces">{players.slice(0, 5).map(p => <Avatar key={p.id} player={p} />)}</span>
        <span>{players.length === 1 ? '1 pessoa' : players.length + ' pessoas'} na sala</span>
      </div>
      <Leader leader={leader} others={players.filter(p => p.id !== state.host)} mine={host}
        send={send} connected={connected} />
      <Invite invite={invite} connected={connected} />
    </div>
  </main>
  </>
}
