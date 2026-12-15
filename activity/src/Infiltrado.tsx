import { useState } from 'react'
import {
  Check, ChevronRight, Eye, EyeOff, LockKeyhole, Mic, ScanFace,
  Trophy, Vote,
} from 'lucide-react'
import Avatar from './Avatar'
import type { AppProps, Player, Spy } from './types'

export function playerLimit(players: Player[]) {
  const n = players.filter(p => p.online).length
  if (n < 3) return n === 2 ? 'Falta 1 jogador para começar.' : 'Faltam 2 jogadores para começar.'
  return n > 12 ? 'A sala comporta até 12 jogadores no Infiltrado.' : ''
}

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
  if (word === undefined) return <div className="spy-secret">
    <Eye /><strong>Espectador</strong><span>Você joga na próxima rodada.</span>
  </div>
  return <button className="spy-secret" aria-expanded={open} onClick={() => setOpen(!open)}>
    <span><LockKeyhole /> Só você pode ver</span>
    <strong>{open ? word ?? 'Você é o infiltrado' : '••••••••'}</strong>
    <span>{open ? <><EyeOff /> Ocultar carta</> : <><Eye /> Ver minha carta</>}</span>
  </button>
}

export function SpyRound({ state, send, connected }: AppProps) {
  const { me, host, players, phase, roundId } = state
  const spy = state.spy!
  const { order, turn, voted = [], myVote, result } = spy
  const [target, setTarget] = useState('')
  const byId = new Map(players.map(p => [p.id, p]))
  const speaker = order[turn]
  const voting = phase === 'vote'
  const canVote = voting && !myVote && order.includes(me)
  const last = state.round === spy.rounds
  const limit = playerLimit(players)
  const spectators = players.filter(p => p.online && !order.includes(p.id))
  const rows = [...order]
  if (result) rows.sort((a, b) => (result.totals[b] ?? 0) - (result.totals[a] ?? 0))
  return <main className="shell spy-board">
    <section className="spy-panel spy-brief">
      {result ? <>
        <div className="spy-label"><ScanFace /> Identidade revelada</div>
        <Avatar player={byId.get(result.agent)!} />
        <h1>{byId.get(result.agent)!.name} era o infiltrado</h1>
        <p>{result.caught ? 'O grupo acertou! Cada integrante ganha 1 ponto.'
          : result.tie ? 'Empate! O infiltrado escapou e ganha 1 ponto.'
          : 'O grupo errou. O infiltrado ganha 1 ponto.'}</p>
        <div className="spy-words">
          <div><small>Grupo</small><strong>{result.common}</strong></div>
          <div><small>Infiltrado</small><strong>{result.alternate ?? 'Sem palavra'}</strong></div>
        </div>
        {me === host ? <>
          {!last && limit && <small>{limit}</small>}
          <button className="primary" disabled={!connected || (!last && !!limit)}
            onClick={() => send({ type: 'next', roundId })}>
            {last ? 'Ver pódio' : 'Próxima rodada'} <ChevronRight />
          </button>
        </> : <p className="wait">Aguardando o anfitrião continuar</p>}
      </> : <>
        <div className="spy-label">{voting ? <><Vote /> Votação secreta</>
          : <><Mic /> Dica {turn + 1} de {order.length}</>}</div>
        <h1 aria-live="polite">{voting ? 'Quem é o infiltrado?' : speaker === me
          ? 'Sua vez de dar uma dica' : 'É a vez de ' + byId.get(speaker)!.name}</h1>
        <p>{voting ? 'Discutam na call antes de votar. Em caso de empate, o infiltrado escapa.'
          : 'Fale na call sem dizer a palavra da carta. Passe a vez depois de dar sua dica.'}</p>
        <Secret word={spy.word} />
        {!voting && (speaker === me || me === host) &&
          <button className={speaker === me ? 'primary' : 'secondary'} disabled={!connected}
            onClick={() => send({ type: 'clue', speaker, roundId })}>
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
          const content = <>
            {phase === 'clues' && <small>{index + 1}</small>}
            <Avatar player={p} />
            <strong>{p.name}{id === me && ' (você)'}</strong>
            {!p.online && <small>Ausente</small>}
            {result ? <>
              <small>{n} {n === 1 ? 'voto' : 'votos'}</small>
              {((result.agent !== id) === result.caught) && <b>+1</b>}
            </> : active ? <Mic aria-label="Dando dica" /> :
              (voting ? voted.includes(id) : index < turn) && <Check aria-label={voting ? 'Votou' : 'Já falou'} />}
            <small className="spy-score">{p.score} {p.score === 1 ? 'pt' : 'pts'}</small>
          </>
          return canVote && me !== id ?
            <button className="player" key={id} aria-pressed={selected} onClick={() => setTarget(id)}>
              {content}
            </button> :
            <div className={'player' + (active || selected ? ' marked' : '')} key={id}>{content}</div>
        })}
      </div>
      {canVote && <button className="primary" disabled={!connected || !target} onClick={() =>
        send({ type: 'vote', roundId, target })}>Confirmar voto <Vote /></button>}
      {voting && <small>Votos definitivos. Quem sair sem votar fica de fora da contagem. Mínimo de 2 votos.</small>}
      {spectators.length > 0 && <small>Assistindo: {spectators.map(p => p.name).join(', ')}</small>}
    </section>
  </main>
}
