import { useState } from 'react'
import { ArrowRight, UserPlus, Users } from 'lucide-react'
import type { AppProps } from './types'
import Avatar from './Avatar'
import { TITLE } from './Codenames'
import { TITLE as QUEM_TITLE } from './QuemDisse'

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
    description: 'Descubra onde e em que ano a foto foi tirada.' },
  { id: 'infiltrado', title: 'Infiltrado', cover: '/infiltrado-banner.webp', players: '3 a 12 jogadores',
    description: 'Dê pistas na call e descubra quem está blefando.' },
  { id: 'tribunal', title: 'Tribunal da WG', cover: '/tribunal-banner.webp', players: '4 a 12 jogadores',
    description: 'Defenda o indefensável no banco dos réus e convença o júri.' },
  { id: 'codenames', title: TITLE, cover: '/conexoes-banner.webp', players: '4 a 16 jogadores',
    description: 'Uma palavra de pista, três alvos e o outro time ouvindo tudo.' },
  { id: 'quemdisse', title: QUEM_TITLE, cover: '/quem-banner.webp', players: '3 a 12 jogadores',
    description: 'Adivinhe quem da WG mandou cada pérola do chat e veja o que veio depois.' },
] as const

export default function GameMenu({ state, send, connected, invite }: AppProps) {
  const host = state.me === state.host
  const players = state.players.filter(p => p.online)
  const name = players.find(p => p.id === state.host)?.name
  return <main className="game-menu shell">
    <h1 className="games-title">
      <span className="games-mark"><img src="/magna-games.webp" alt="" /></span>
      <span>Magna <em>Games</em></span>
    </h1>
    <p className="menu-prompt" role="status">{host ? 'Escolha um jogo' : 'Aguardando ' + (name || 'o anfitrião') + ' escolher um jogo'}</p>
    <div className="game-grid" role="group" aria-label="Jogos disponíveis">
      {games.map(game => <button key={game.id} className={'game-tile ' + game.id}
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
