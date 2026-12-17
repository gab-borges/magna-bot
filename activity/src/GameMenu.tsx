import { useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { ArrowRight, UserPlus, Users } from 'lucide-react'
import type { AppProps } from './types'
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
  { id: 'timeguessr', title: 'TimeGuessr', cover: '/timeguessr-banner.webp', players: 'Solo ou em grupo',
    description: 'Onde e quando?' },
  { id: 'infiltrado', title: 'Infiltrado', cover: '/infiltrado-banner.webp', players: '3 a 12 jogadores',
    description: 'Quem está blefando?' },
  { id: 'tribunal', title: 'Tribunal da WG', cover: '/tribunal-banner.webp', players: '4 a 12 jogadores',
    description: 'Defenda o indefensável.' },
  { id: 'codenames', title: TITLE, cover: '/conexoes-banner.webp', players: '4 a 16 jogadores',
    description: 'Uma pista, três alvos.' },
  { id: 'quemdisse', title: QUEM_TITLE, cover: '/quem-banner.webp', players: '2 a 12 jogadores',
    description: 'Quem mandou essa?' },
] as const

/** The narrator's line for each game, said on hover in the menu and to everyone when it is picked. */
export const gameCall = (id: string) => `/vo/magna/game_${id}.mp3`

export default function GameMenu({ state, send, connected, invite }: AppProps) {
  const host = state.me === state.host
  // Say a game's name after the pointer rests on it, once per visit.
  const dwell = useRef<number>(0)
  const spoken = useRef('')
  const hover = (id: string | null) => {
    window.clearTimeout(dwell.current)
    if (!id) return
    dwell.current = window.setTimeout(() => {
      if (spoken.current !== id) say(gameCall(id))
      spoken.current = id
    }, 350)
  }
  const players = state.players.filter(p => p.online)
  const name = players.find(p => p.id === state.host)?.name
  return <main className="game-menu shell">
    <div className="menu-options"><AudioMenu /></div>
    <h1 className="games-title">
      <span className="games-mark"><img src="/magna-games.webp" alt="" /></span>
      <span>Magna <em>Games</em></span>
    </h1>
    <p className="menu-prompt" role="status">{host ? 'Escolha um jogo' : 'Aguardando ' + (name || 'o anfitrião') + ' escolher um jogo'}</p>
    <div className="game-grid" role="group" aria-label="Jogos disponíveis">
      {games.map((game, i) => <button key={game.id} className={'game-tile ' + game.id}
        style={{ '--i': i } as CSSProperties}
        onPointerEnter={() => hover(game.id)} onPointerLeave={() => hover(null)}
        onFocus={() => hover(game.id)} data-sfx="select"
        aria-label={game.title} aria-describedby={game.id + '-info'}
        disabled={!host || !connected} onClick={() => send({type: 'selectGame', game: game.id})}>
        <span className="tile-art"><img src={game.cover} alt="" /></span>
        <span className="tile-info" id={game.id + '-info'}>
          <span className="tile-count"><Users /> {game.players}</span>
          <strong>{game.title}</strong>
          <span className="tile-description">{game.description}</span>
        </span>
        {host && <span className="tile-arrow"><ArrowRight /></span>}
      </button>)}
    </div>
    <div className="menu-room">
      <div className="menu-presence">
        <span className="menu-faces">{players.slice(0, 5).map(p => <Avatar key={p.id} player={p} />)}</span>
        <span>{players.length === 1 ? '1 pessoa' : players.length + ' pessoas'} na sala</span>
      </div>
      <Invite invite={invite} connected={connected} />
    </div>
  </main>
}
