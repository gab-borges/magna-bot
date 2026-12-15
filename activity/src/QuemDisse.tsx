import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import {
  ArrowLeftRight, BookOpen, Check, ChevronLeft, ChevronRight, CircleHelp, Eye, FastForward, Flag, Gem,
  Hourglass, ImageOff, Inbox, Infinity as InfinityIcon, LayoutGrid, Lightbulb, Lock, Meh, MessageSquareQuote, Mic, MicOff,
  Music, Paperclip, Pencil, Plus, RotateCcw, Search, Send, ShieldCheck, SkipForward, Sparkles, Trash2, Trophy,
  VenetianMask, Volume2, VolumeX, X,
} from 'lucide-react'
import Avatar from './Avatar'
import Stepper from './Stepper'
import type {
  Action, AppProps, Player, Quem, QuemCard, QuemContextLine, QuemDraft, QuemEmoji, QuemMedia, QuemLevel, QuemLine, QuemReaction, QuemRound as Round,
  QuemScore, QuemStep, State,
} from './types'
import {
  getCurrentQuemTrack, getQuemAudioSettings, nextQuemTrack, playQuemSfx, playQuemVoice, setQuemMusicMood,
  stopQuemAudio, subscribeQuemAudioSettings, subscribeQuemTrack, unlockQuemAudio, updateQuemAudioSettings,
} from './quemDisseAudio'
import type { QuemAudioSettings, QuemMusicMood, QuemTrackInfo } from './quemDisseAudio'
import {
  PhaseStinger, TiltCard, UrgentVignette, burstFromElement, emitBurst, emitConfetti, emitShockwave,
} from './GameFx'
import type { StingerSpec } from './GameFx'

// Local narrowing until coordinator adds 'free' and 'quemAdvance' to shared types.ts.
type QuemPace = Quem['pace'] | 'free'
type QuemAction =
  | Action
  | { type: 'quemSettings'; rounds: number; pace: QuemPace }
  | { type: 'quemAdvance'; roundId: string }
const paceOf = (quem: Quem): QuemPace => quem.pace
const sendQuem = (send: AppProps['send'], action: QuemAction) => send(action as Action)

export const TITLE = 'Quem disse isso?'
const MIN_PLAYERS = 3
const MAX_PLAYERS = 12
const MAX_ROUNDS = 12
const LIMITS = { quote: 280, line: 200, hint: 160, topic: 60, gap: 40, note: 240 }
const FIRST_YEAR = 1990
const THIS_YEAR = new Date().getFullYear()

export const LEVELS: Record<QuemLevel, { name: string; about: string }> = {
  warmup: { name: 'Aquecimento', about: 'Três nomes, com o ano e o assunto da conversa à vista.' },
  normal: { name: 'Normal', about: 'Até quatro nomes. A pista aparece só pra quem pedir.' },
  archive: { name: 'Arquivo morto', about: 'Frase antiga. A pista traz uma mensagem anterior que ajude a lembrar a cena.' },
}
const STEP_NAMES = { silent: 'Em silêncio', debate: 'Debate', reveal: 'Revelação' } as const
const ROUND_STEPS = [
  { key: 'silent', label: 'Silêncio' },
  { key: 'debate', label: 'Debate' },
  { key: 'reveal', label: 'Revelação' },
] as const

function rolePortrait(role: Round['role']): string | null {
  if (role === 'investigator') return '/quem-role-investigator.webp'
  if (role === 'accomplice') return '/quem-role-accomplice.webp'
  return null
}
const REACTIONS: Record<QuemReaction, { name: string; icon: ReactNode }> = {
  pearl: { name: 'Pérola', icon: <Gem /> },
  meh: { name: 'Sem graça', icon: <Meh /> },
  context: { name: 'Faltou contexto', icon: <CircleHelp /> },
}
const REASONS: Record<QuemCard['reason'], string> = {
  '': '',
  refused: 'Recusada por quem aparece nela',
  match: 'Retirada durante uma partida',
  meh: 'A call achou sem graça. Vale mudar o recorte.',
  context: 'A call sentiu falta de contexto. Vale mudar o recorte ou a pista.',
}

const isHost = (state: State) => state.me === state.host
const hostName = (state: State) => state.players.find(p => p.id === state.host)?.name ?? 'o anfitrião'
const percent = (s: QuemScore) => s.possible ? Math.round(100 * s.points / s.possible) : 0
const points = (n: number) => n + (n === 1 ? ' pt' : ' pts')
const plural = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many)
const list = (names: string[]) => names.length < 2 ? names.join('')
  : names.slice(0, -1).join(', ') + ' e ' + names[names.length - 1]

// Players in the room and everyone else the snapshot names, for avatars and names.
function directory(state: State) {
  const map = new Map<string, Player>()
  for (const [id, p] of Object.entries(state.quem?.people ?? {})) {
    map.set(id, { id, name: p.name, avatar: p.avatar, online: false, score: 0, guessed: false, latency: null })
  }
  for (const p of state.players) map.set(p.id, p)
  return map
}
type People = Map<string, Player>
const nameOf = (people: People, uid: string | null | undefined) => people.get(uid ?? '')?.name ?? 'Alguém'

function Face({ people, uid }: { people: People; uid: string }) {
  const person = people.get(uid)
  return person ? <Avatar player={person} /> : <span className="avatar qd-anon" aria-hidden>?</span>
}

export function quemLimit(players: Player[], quem: Quem) {
  const online = players.filter(p => p.online).length
  const missing = MIN_PLAYERS - online
  if (missing > 0) return missing === 1 ? 'Falta 1 jogador para começar.' : `Faltam ${missing} jogadores para começar.`
  if (online > MAX_PLAYERS) return `A sala comporta até ${MAX_PLAYERS} jogadores em ${TITLE}`
  if (quem.deck?.discord?.busy) return 'Buscando pérolas no Discord…'
  if (quem.deck?.discord && !quem.deck.playable) return 'Busquem pérolas do Discord ou usem cartas do baralho.'
  if (quem.deck && !quem.deck.playable) return 'Nenhuma carta pronta pra esta call. Indiquem pérolas no baralho.'
  return ''
}

export function quemStepLabel(phase: State['phase'], quem: Quem) {
  if (phase === 'reveal' && quem.round?.step === 'points') return 'Pontos'
  return STEP_NAMES[phase as keyof typeof STEP_NAMES] ?? ''
}

// ---------------------------------------------------------------------------
// Audio sync & header audio popover
// ---------------------------------------------------------------------------

function quemMood(phase: State['phase']): QuemMusicMood {
  if (phase === 'lobby') return 'lobby'
  if (phase === 'silent') return 'silent'
  if (phase === 'debate') return 'debate'
  return 'off'
}

export function QuemAudioSync({ state }: { state: State }) {
  const phase = state.phase
  const round = state.round
  const roundId = state.roundId
  const step = state.quem?.round?.step
  const role = state.quem?.round?.role
  const authorId = state.quem?.round?.author
  const authorName = authorId
    ? state.players.find(p => p.id === authorId)?.name ?? state.quem?.people?.[authorId]?.name ?? null
    : null
  const trackVariant = phase === 'lobby' ? 0 : Math.max(0, round - 1)

  useEffect(() => {
    const unlock = () => unlockQuemAudio()
    window.addEventListener('pointerdown', unlock, { passive: true })
    window.addEventListener('keydown', unlock, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      stopQuemAudio()
    }
  }, [])

  useEffect(() => {
    setQuemMusicMood(quemMood(phase), trackVariant)
  }, [phase, trackVariant])

  const prevRef = useRef<{ phase: State['phase']; step?: QuemStep; roundId: string } | null>(null)
  useEffect(() => {
    const prev = prevRef.current
    prevRef.current = { phase, step, roundId }
    if (!prev) return
    if (prev.phase === phase && prev.step === step && prev.roundId === roundId) return

    if (phase === 'silent') {
      playQuemVoice(role === 'accomplice' ? 'accomplice' : 'silent')
    } else if (phase === 'debate' && prev.phase !== 'debate') {
      playQuemVoice('debate')
    } else if (phase === 'reveal' && step === 'votes') {
      playQuemSfx('votes_reveal')
      playQuemVoice('votes')
    } else if (phase === 'reveal' && step === 'author') {
      playQuemSfx('author_reveal')
      playQuemVoice('author', authorName)
    } else if (phase === 'reveal' && step === 'story') {
      playQuemSfx('story_reveal')
      playQuemVoice('story')
    } else if (phase === 'reveal' && step === 'points' && prev.phase === 'reveal' && prev.step === 'votes') {
      playQuemSfx('author_reveal')
      playQuemVoice('author', authorName)
    } else if (phase === 'final' && prev.phase !== 'final') {
      playQuemSfx('victory')
      playQuemVoice('final')
    }
  }, [phase, step, roundId, role, authorName])

  return null
}

export function QuemAudioControl() {
  const [settings, setSettings] = useState<QuemAudioSettings>(() => getQuemAudioSettings())
  const [track, setTrack] = useState<QuemTrackInfo | null>(() => getCurrentQuemTrack())
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setSettings(getQuemAudioSettings())
    return subscribeQuemAudioSettings(setSettings)
  }, [])
  useEffect(() => {
    setTrack(getCurrentQuemTrack())
    return subscribeQuemTrack(setTrack)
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
      title="Áudio de Quem disse isso?"
      onClick={() => {
        unlockQuemAudio()
        setOpen(v => !v)
      }}
    >
      {isMuted ? <VolumeX /> : <Volume2 />}
      <span>Som</span>
    </button>

    {open && (
      <div className="audio-popover qd-audio-popover" role="dialog" aria-label="Controles de áudio">
        <div className="audio-pop-head">
          <strong>Áudio do Arquivo</strong>
          <button
            type="button"
            className={'audio-master-pill' + (settings.enabled ? ' is-on' : '')}
            aria-pressed={settings.enabled}
            onClick={() => {
              unlockQuemAudio()
              updateQuemAudioSettings({ enabled: !settings.enabled })
            }}
          >
            {settings.enabled ? <><Volume2 /> Ligado</> : <><VolumeX /> Mudo</>}
          </button>
        </div>

        <div className="audio-toggles qd-audio-toggles">
          <button
            type="button"
            className="audio-toggle-row"
            aria-pressed={settings.enabled && settings.music}
            onClick={() => {
              unlockQuemAudio()
              if (!settings.enabled) updateQuemAudioSettings({ enabled: true, music: true })
              else updateQuemAudioSettings({ music: !settings.music })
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
              unlockQuemAudio()
              if (!settings.enabled) updateQuemAudioSettings({ enabled: true, sfx: true })
              else updateQuemAudioSettings({ sfx: !settings.sfx })
            }}
          >
            <span><Sparkles /> Efeitos</span>
            <b className={'audio-state' + (settings.enabled && settings.sfx ? ' is-on' : '')}>
              {settings.enabled && settings.sfx ? 'ON' : 'OFF'}
            </b>
          </button>

          <button
            type="button"
            className="audio-toggle-row qd-voice-toggle"
            aria-pressed={settings.enabled && settings.voice}
            onClick={() => {
              unlockQuemAudio()
              if (!settings.enabled) updateQuemAudioSettings({ enabled: true, voice: true })
              else updateQuemAudioSettings({ voice: !settings.voice })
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
            style={{ '--vol': volPercent + '%' } as CSSProperties}
            onChange={e => {
              unlockQuemAudio()
              const nextVol = Number(e.target.value) / 100
              updateQuemAudioSettings({
                volume: nextVol,
                enabled: nextVol > 0 ? true : settings.enabled,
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
                aria-label="Próxima faixa"
                title="Trocar faixa"
                onClick={() => {
                  unlockQuemAudio()
                  if (!settings.enabled || !settings.music) {
                    updateQuemAudioSettings({ enabled: true, music: true })
                  }
                  nextQuemTrack()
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

export function QuemHero() {
  return <section className="hero qd-hero">
    <div className="hero-copy">
      <div className="overline">Sala de espera</div>
      <h1>Quem disse <span>isso?</span></h1>
      <p>Uma pérola do chat sem o nome de quem mandou. Adivinhe o autor e veja o que veio depois.</p>
      <div className="hero-eras">3 a 12 jogadores <i>·</i> baralho da WG</div>
    </div>
    <img className="qd-art" src="/quem-banner.webp" alt="" />
  </section>
}

export function QuemInstructions() {
  return <section className="instructions">
    <div><Inbox /><p><b>Um baralho feito pela WG</b>
      Onde a busca está ativa, o anfitrião traz pérolas de qualquer pessoa nos canais abertos da WG. Cartas manuais precisam da aprovação de quem aparece nelas.</p></div>
    <div><Lock /><p><b>Primeiro, em silêncio</b>
      A frase aparece sem o nome do autor. Cada um marca um palpite sem ver o dos outros.</p></div>
    <div><Search /><p><b>Depois, o debate</b>
      A conversa de antes aparece aos poucos. Acertar vale 4 pontos em silêncio e 1 a menos a cada trecho revelado até o seu palpite. A pista particular custa 1 ponto.</p></div>
    <div><VenetianMask /><p><b>Cúmplices despistam</b>
      Quem escreveu, indicou, aprovou ou já viu a carta conhece a resposta. Pode marcar qualquer nome, mas não pontua nela.</p></div>
    <div><MessageSquareQuote /><p><b>A revelação</b>
      Primeiro os votos, depois o autor e, por fim, o resto da conversa. O placar usa a porcentagem dos pontos possíveis.</p></div>
    <div><Flag /><p><b>Qualquer um pode retirar uma carta</b>
      Sem precisar explicar. A rodada é anulada e trocada por outra, se houver.</p></div>
  </section>
}

export function QuemSettings({ quem, send, disabled }: { quem: Quem; send: AppProps['send']; disabled: boolean }) {
  const pace = paceOf(quem)
  const configure = (rounds: number, nextPace: QuemPace) => sendQuem(send, { type: 'quemSettings', rounds, pace: nextPace })
  const deck = quem.deck
  const paceSummary = pace === 'free'
    ? 'Sem limite de tempo: avança quando todos concluírem.'
    : `${quem.seconds.silent}s em silêncio · ${quem.seconds.debate}s de debate`
  return <fieldset disabled={disabled}>
    <div>
      <h3>Rodadas</h3>
      <Stepper name="rodadas" value={quem.rounds} min={1} max={MAX_ROUNDS} onChange={n => configure(n, pace)} />
      {deck && deck.playable > 0 && deck.playable < quem.rounds && <p className="qd-hint" role="status">
        Só {plural(deck.playable, 'carta funciona', 'cartas funcionam')} com esta call. A partida terá {plural(deck.playable, 'rodada', 'rodadas')}.
      </p>}
    </div>
    <div>
      <h3>Ritmo</h3>
      <div className="toggle qd-pace-toggle">
        <button aria-pressed={pace === 'normal'} onClick={() => configure(quem.rounds, 'normal')}>Padrão</button>
        <button aria-pressed={pace === 'relaxed'} onClick={() => configure(quem.rounds, 'relaxed')}>Com calma</button>
        <button aria-pressed={pace === 'free'} onClick={() => configure(quem.rounds, 'free')}>Sem tempo</button>
      </div>
      <p className="qd-hint">{paceSummary}</p>
    </div>
    {deck && !deck.discord && deck.planned > 0 && !deck.fair && <p className="qd-warning" role="status">
      Tem gente que já conhece cartas demais. Se continuar assim, a partida vai sem placar.
    </p>}
  </fieldset>
}

function Sheet({ title, children, onClose, wide }: {
  title: string; children: ReactNode; onClose: () => void; wide?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => { dialog.current!.showModal() }, [])
  return <dialog ref={dialog} aria-label={title} className={wide ? 'qd-dialog' : undefined} onCancel={onClose}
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

// The quote as a chat message, with the author hidden until the reveal.
function Message({ people, author, quote, year, label }: {
  people: People; author?: string; quote: string; year?: number | null; label?: string
}) {
  return <article className={'qd-message' + (author ? ' revealed' : '')} aria-label={label ?? 'Mensagem'}>
    <div className="qd-message-avatar">
      {author ? <Face people={people} uid={author} /> : <span className="avatar qd-anon" aria-hidden>?</span>}
    </div>
    <div className="qd-message-body">
      <div className="qd-message-head">
        <strong>{author ? nameOf(people, author) : 'Alguém da WG'}</strong>
        {year ? <time>{year}</time> : null}
        {author && <span className="qd-revealed-stamp">Autor</span>}
      </div>
      <p className="qd-quote">{quote}</p>
    </div>
  </article>
}

function Story({ people, lines, gap }: { people: People; lines: QuemLine[]; gap?: string }) {
  return <section className="qd-story" aria-label="O que veio depois">
    {gap && <span className="qd-gap"><Hourglass /> {gap}</span>}
    {lines.map((line, i) => <div key={i} className="qd-line" style={{ '--i': i } as CSSProperties}>
      <Face people={people} uid={line.who} />
      <p><strong>{nameOf(people, line.who)}</strong>{line.text}</p>
    </div>)}
  </section>
}

// Keeps a picture's shape before it loads, so lines below don't jump.
function ratio(item: QuemMedia): CSSProperties | undefined {
  return item.width && item.height ? { aspectRatio: `${item.width} / ${item.height}` } : undefined
}

function MediaItem({ item, onZoom }: { item: QuemMedia; onZoom?: (src: string, alt?: string) => void }) {
  const [shown, setShown] = useState(!item.spoiler)
  const [failed, setFailed] = useState(false)
  if (item.kind === 'file') return <span className="qd-file"><Paperclip /> {item.name || 'Arquivo'}</span>
  if (item.kind === 'link') {
    return <div className="qd-embed">
      <div>
        {item.site && <small>{item.site}</small>}
        {item.title && <b>{item.title}</b>}
        {item.description && <p>{item.description}</p>}
      </div>
      {item.thumb && <img src={item.thumb} alt="" loading="lazy" />}
    </div>
  }
  if (!item.src || failed) return <span className="qd-file"><ImageOff /> Mídia indisponível</span>
  const canZoom = shown && item.kind !== 'video' && item.kind !== 'gifv' && !!onZoom
  const media = item.kind === 'gifv'
    ? <video src={item.src} autoPlay loop muted playsInline onError={() => setFailed(true)} style={ratio(item)} />
    : item.kind === 'video'
      ? <video src={item.src} controls muted playsInline preload="metadata" onError={() => setFailed(true)} style={ratio(item)} />
      : <img src={item.src} alt={item.name ?? ''} loading="lazy" onError={() => setFailed(true)} style={ratio(item)} />
  return <div
    className={'qd-media qd-media-' + item.kind + (shown ? '' : ' spoiler') + (canZoom ? ' is-zoomable' : '')}
    onClick={canZoom ? () => onZoom!(item.src!, item.name) : undefined}
    title={canZoom ? 'Clique para ampliar' : undefined}
  >
    {media}
    {!shown && <button type="button" onClick={e => { e.stopPropagation(); setShown(true) }}>Spoiler</button>}
  </div>
}

const EMOJI = /\uE000(\d+)\uE001/g

// Text with the server's custom emoji as pictures. Only emoji: shown large, as Discord does.
function RichText({ text, emoji }: { text: string; emoji?: (QuemEmoji | null)[] }) {
  const parts: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(EMOJI)) {
    parts.push(text.slice(last, match.index))
    const item = emoji?.[Number(match[1])]
    parts.push(item?.src
      ? <img key={match.index} className="qd-emoji" src={item.src} alt={`:${item.name}:`} title={`:${item.name}:`} />
      : item ? `:${item.name}:` : '')
    last = match.index + match[0].length
  }
  parts.push(text.slice(last))
  const jumbo = last > 0 && !text.replace(EMOJI, '').trim()
  return <p className={jumbo ? 'qd-jumbo' : undefined}>{parts}</p>
}

function Conversation({ people, lines, label, onZoom }: {
  people: People; lines: QuemContextLine[]; label: string; onZoom?: (src: string, alt?: string) => void
}) {
  return <ol className="qd-context" aria-label={label}>
    {lines.map(line => <li key={line.offset} className={'qd-context-line' + (line.who ? '' : ' masked')}>
      {line.who ? <Face people={people} uid={line.who} /> : <span className="avatar qd-anon" aria-hidden>?</span>}
      <div className="qd-context-body">
        <strong>{line.who ? nameOf(people, line.who) : 'Alguém da WG'}</strong>
        {line.text && <RichText text={line.text} emoji={line.emoji} />}
        {line.media && line.media.length > 0 && (
          <div className={'qd-media-grid' + (line.media.length > 1 ? ' is-multi' : '')}>
            {line.media.map((item, i) => <MediaItem key={i} item={item} onZoom={onZoom} />)}
          </div>
        )}
      </div>
    </li>)}
  </ol>
}

// Both screens of a card, as the call will see them: before and after the reveal.
function Preview({ people, draft }: { people: People; draft: Omit<QuemDraft, 'note'> }) {
  const want = draft.level === 'warmup' ? 2 : 3
  const decoys = draft.decoys.slice(0, want)
  return <div className="qd-preview">
    <section>
      <h3><Lock /> Na rodada</h3>
      {draft.level === 'warmup' && <p className="qd-meta"><span>{draft.year}</span><span>{draft.topic}</span></p>}
      <Message people={people} quote={draft.quote} />
      <p className="qd-preview-names">
        {[draft.author, ...decoys].map(uid => <span key={uid}><Face people={people} uid={uid} />{nameOf(people, uid)}</span>)}
        {decoys.length < want && <small>+ {plural(want - decoys.length, 'nome sorteado', 'nomes sorteados')} pelo Magna</small>}
      </p>
      {draft.hint && <p className="qd-hint-box"><Lightbulb /><span><small>Pista, pra quem pedir</small>{draft.hint}</span></p>}
    </section>
    <section>
      <h3><Eye /> Na revelação</h3>
      <Message people={people} quote={draft.quote} author={draft.author} year={draft.year} />
      {draft.story.length > 0 ? <Story people={people} lines={draft.story} gap={draft.gap} />
        : <p className="qd-hint">Sem continuação. A graça fica toda na frase.</p>}
    </section>
  </div>
}

const blank = (me: string): QuemDraft => ({
  quote: '', author: me, level: 'normal', year: null, topic: '', hint: '', story: [], gap: '',
  decoys: [], twist: false, note: '',
})

function draftOf(card: QuemCard): QuemDraft {
  const { quote, author, level, year, topic, hint, story, gap, decoys, twist } = card
  return { quote, author, level, year, topic, hint, story: story.map(line => ({ ...line })), gap, decoys: [...decoys], twist, note: card.note ?? '' }
}

function problem(draft: QuemDraft) {
  if (!draft.quote.trim()) return 'Escreva a frase.'
  if (!draft.author) return 'Escolha quem disse.'
  if (draft.year !== null && (draft.year < FIRST_YEAR || draft.year > THIS_YEAR)) return `Use um ano entre ${FIRST_YEAR} e ${THIS_YEAR}.`
  if (draft.level === 'warmup' && (!draft.year || !draft.topic.trim())) return 'No aquecimento, informe o ano e o assunto.'
  if (draft.story.some(line => !line.text.trim() || !line.who)) return 'Complete ou remova as falas vazias.'
  return ''
}

function CardForm({ state, send, card, onClose }: Pick<AppProps, 'state' | 'send'> & {
  card?: QuemCard; onClose: () => void
}) {
  const people = useMemo(() => directory(state), [state])
  const known = Object.keys(state.quem!.people).sort((a, b) => nameOf(people, a).localeCompare(nameOf(people, b)))
  const [draft, setDraft] = useState<QuemDraft>(() => card ? draftOf(card) : blank(state.me))
  const [stage, setStage] = useState<'edit' | 'preview'>('edit')
  const [yearText, setYearText] = useState(draft.year ? String(draft.year) : '')
  const update = (patch: Partial<QuemDraft>) => setDraft(d => ({ ...d, ...patch }))
  const line = (i: number, patch: Partial<QuemLine>) =>
    update({ story: draft.story.map((l, j) => j === i ? { ...l, ...patch } : l) })
  const issue = problem(draft)
  const quoted = new Set([draft.author, ...draft.story.map(l => l.who)])
  quoted.delete(state.me)
  const asks = [...quoted].map(uid => nameOf(people, uid))
  const option = (uid: string) => <option key={uid} value={uid}>{uid === state.me ? nameOf(people, uid) + ' (você)' : nameOf(people, uid)}</option>
  if (stage === 'preview') {
    return <Sheet title="Prévia da carta" onClose={onClose} wide>
      <Preview people={people} draft={draft} />
      <p className="qd-consent">{asks.length
        ? <>Antes de entrar no baralho, {list(asks)} {asks.length === 1 ? 'precisa' : 'precisam'} aprovar esta carta.</>
        : 'A carta só cita você, então entra direto no baralho.'}</p>
      <div className="actions qd-form-actions">
        <button type="button" className="secondary" onClick={() => setStage('edit')}><ChevronLeft /> Voltar</button>
        <button type="button" className="primary" onClick={() => {
          send({ type: 'quemCard', card: { ...draft, quote: draft.quote.trim() }, ...(card ? { id: card.id } : {}) })
          onClose()
        }}><Send /> {card ? 'Salvar carta' : 'Pôr no baralho'}</button>
      </div>
    </Sheet>
  }
  return <Sheet title={card ? 'Editar carta' : 'Indicar uma pérola'} onClose={onClose} wide>
    <form className="qd-form" onSubmit={e => { e.preventDefault(); if (!issue) setStage('preview') }}>
      <label className="qd-field">
        <span>A frase</span>
        <textarea rows={3} maxLength={LIMITS.quote} value={draft.quote} placeholder="Do jeito que foi escrita, com erro e tudo"
          onChange={e => update({ quote: e.target.value })} />
        <small>{draft.quote.length}/{LIMITS.quote}</small>
      </label>
      <label className="qd-field">
        <span>Quem disse?</span>
        <select value={draft.author} onChange={e => update({
          author: e.target.value, decoys: draft.decoys.filter(uid => uid !== e.target.value),
        })}>{known.map(option)}</select>
      </label>
      <div className="qd-field">
        <span>Quem mais poderia ter dito? <small>Opcional, até 3</small></span>
        <div className="qd-chips" role="group" aria-label="Outros nomes">
          {known.filter(uid => uid !== draft.author).map(uid => {
            const on = draft.decoys.includes(uid)
            return <button type="button" key={uid} aria-pressed={on} disabled={!on && draft.decoys.length >= 3}
              onClick={() => update({ decoys: on ? draft.decoys.filter(d => d !== uid) : [...draft.decoys, uid] })}>
              <Face people={people} uid={uid} />{nameOf(people, uid)}
            </button>
          })}
        </div>
        <small>Nomes que a call levaria a sério. Se faltar, o Magna completa.</small>
      </div>
      <div className="qd-field">
        <span>Dificuldade</span>
        <div className="toggle qd-levels">
          {(Object.keys(LEVELS) as QuemLevel[]).map(level => <button type="button" key={level}
            aria-pressed={draft.level === level} onClick={() => update({ level })}>{LEVELS[level].name}</button>)}
        </div>
        <small>{LEVELS[draft.level].about}</small>
      </div>
      <div className="qd-pair">
        <label className="qd-field">
          <span>Ano {draft.level !== 'warmup' && <small>Opcional</small>}</span>
          <input inputMode="numeric" maxLength={4} value={yearText} placeholder={String(THIS_YEAR)}
            onChange={e => {
              const text = e.target.value.replace(/\D/g, '')
              setYearText(text)
              update({ year: text ? +text : null })
            }} />
        </label>
        <label className="qd-field">
          <span>Assunto {draft.level !== 'warmup' && <small>Opcional</small>}</span>
          <input maxLength={LIMITS.topic} value={draft.topic} placeholder="Revisão de currículo"
            onChange={e => update({ topic: e.target.value })} />
        </label>
      </div>
      <label className="qd-field">
        <span>Pista <small>Opcional</small></span>
        <input maxLength={LIMITS.hint} value={draft.hint} onChange={e => update({ hint: e.target.value })}
          placeholder={draft.level === 'archive' ? 'Uma mensagem anterior que ajude a lembrar a cena'
            : 'Lembra da ocasião sem entregar o autor'} />
      </label>
      <fieldset className="qd-field qd-lines">
        <span>O que veio depois <small>A resposta que fez valer guardar</small></span>
        {draft.story.map((l, i) => <div key={i} className="qd-line-edit">
          <select aria-label={'Quem escreveu a fala ' + (i + 1)} value={l.who} onChange={e => line(i, { who: e.target.value })}>
            {known.map(option)}
          </select>
          <input aria-label={'Fala ' + (i + 1)} maxLength={LIMITS.line} value={l.text} placeholder="A resposta"
            onChange={e => line(i, { text: e.target.value })} />
          <button type="button" className="icon-btn" aria-label={'Remover fala ' + (i + 1)}
            onClick={() => update({ story: draft.story.filter((_, j) => j !== i) })}><X /></button>
        </div>)}
        {draft.story.length < 3 && <button type="button" className="quiet qd-add"
          onClick={() => update({ story: [...draft.story, { who: draft.author, text: '' }] })}><Plus /> Adicionar fala</button>}
        {draft.story.length > 0 && <label className="qd-field">
          <span>Quanto tempo depois? <small>Opcional</small></span>
          <input maxLength={LIMITS.gap} value={draft.gap} placeholder="8 segundos depois"
            onChange={e => update({ gap: e.target.value })} />
        </label>}
      </fieldset>
      <label className="qd-check">
        <input type="checkbox" checked={draft.twist} onChange={e => update({ twist: e.target.checked })} />
        <span>A revelação tem reviravolta. Guardar pro final da partida.</span>
      </label>
      <label className="qd-field">
        <span>Por que vale guardar isso? <small>Só você vê</small></span>
        <textarea rows={2} maxLength={LIMITS.note} value={draft.note} onChange={e => update({ note: e.target.value })}
          placeholder="A resposta da Dani é a melhor parte" />
      </label>
      <p className="qd-consent"><ShieldCheck /> Só conversas de canais que toda a WG vê. Nada de DM, desabafo ou briga
        de verdade. Quem aparece na carta precisa aprovar.</p>
      {issue && <small className="qd-problem" role="status">{issue}</small>}
      <div className="actions qd-form-actions">
        <button type="button" className="secondary" onClick={onClose}>Cancelar</button>
        <button className="primary" disabled={!!issue}><Eye /> Ver prévia</button>
      </div>
    </form>
  </Sheet>
}

function Approval({ state, send, card, onClose }: Pick<AppProps, 'state' | 'send'> & { card: QuemCard; onClose: () => void }) {
  const people = useMemo(() => directory(state), [state])
  const approved = card.state !== 'waiting' || !card.missing.includes(state.me)
  return <Sheet title={approved ? 'Carta aprovada' : 'Pedem sua aprovação'} onClose={onClose} wide>
    <p className="qd-consent">{nameOf(people, card.by)} indicou esta carta e você aparece nela. {approved
      ? 'Se retirar a autorização, ela sai do baralho de vez.'
      : 'Ela só entra no jogo se você aprovar. Nessa rodada você vira cúmplice: seu palpite não conta.'}</p>
    <Preview people={people} draft={card} />
    <div className="actions qd-form-actions">
      <button type="button" className="secondary" onClick={() => { send({ type: 'quemRefuse', id: card.id }); onClose() }}>
        <X /> {approved ? 'Retirar autorização' : 'Recusar'}
      </button>
      {!approved && <button type="button" className="primary" onClick={() => { send({ type: 'quemApprove', id: card.id }); onClose() }}>
        <Check /> Aprovar
      </button>}
    </div>
  </Sheet>
}

function status(card: QuemCard, people: People) {
  if (card.state === 'ready') return card.plays ? `No baralho · jogada ${card.plays}×` : 'No baralho'
  if (card.state === 'waiting') return 'Aguardando ' + list(card.missing.map(uid => nameOf(people, uid)))
  return REASONS[card.reason] || 'Fora do baralho'
}

export function QuemDiscord({ state, send, connected }: Pick<AppProps, 'state' | 'send' | 'connected'>) {
  const discord = state.quem!.deck!.discord!
  const [until, setUntil] = useState('')
  return <section className="panel qd-source" aria-label="Pérolas do Discord">
    <h2><MessageSquareQuote /> Pérolas do Discord</h2>
    <p>O Magna busca conversas nos canais abertos à WG, de qualquer pessoa, esteja ela na call ou não.</p>
    {isHost(state) ? <>
      <details>
        <summary>Voltar no tempo{until && ' · até ' + until.split('-').reverse().join('/')}</summary>
        <label className="qd-date">Buscar até (UTC)
          <input type="date" min="2015-01-01" max={new Date().toISOString().slice(0, 10)}
            value={until} disabled={discord.busy} onChange={e => setUntil(e.target.value)} />
        </label>
      </details>
      <button className="secondary" disabled={!connected || discord.busy}
        onClick={() => send({ type: 'quemSearch', until })}>
        <Search /> {discord.busy ? 'Buscando…' : discord.found ? 'Buscar outras pérolas' : 'Buscar no Discord'}
      </button>
    </> : <p>A busca fica com {hostName(state)}.</p>}
    <div role="status">{!discord.busy && (discord.note || (discord.found > 0 &&
      <b>{plural(discord.found, 'pérola selecionada', 'pérolas selecionadas')} para esta partida.</b>))}</div>
  </section>
}

export function QuemDeck({ state, send, connected }: Pick<AppProps, 'state' | 'send' | 'connected'>) {
  const deck = state.quem!.deck!
  const discord = deck.discord
  const people = useMemo(() => directory(state), [state])
  const [editing, setEditing] = useState<QuemCard | 'new' | null>(null)
  const [asking, setAsking] = useState<QuemCard | null>(null)
  const [removing, setRemoving] = useState<QuemCard | null>(null)
  const row = (card: QuemCard, actions: ReactNode) => <li key={card.id} className={'qd-row qd-card-' + card.state}>
    <p className="qd-row-quote">{card.quote}</p>
    <small>{status(card, people)}</small>
    <div className="qd-row-actions">{actions}</div>
  </li>
  return <section className="panel qd-deck" aria-label="Baralho">
    <h2>Baralho da WG <span className="count">{deck.ready}</span></h2>
    <p className="qd-deck-status">
      <b>{deck.playable ? plural(deck.playable, 'carta pronta', 'cartas prontas') : 'Nenhuma carta pronta'}</b> pra esta call
      {deck.waiting > 0 && <> · {plural(deck.waiting, 'aguardando aprovação', 'aguardando aprovação')}</>}
    </p>
    {deck.asks.length > 0 && <div className="qd-asks">
      <h3><Inbox /> Pedem sua aprovação <span className="count">{deck.asks.length}</span></h3>
      <ul>{deck.asks.map(card => row(card, <button className="secondary qd-small" disabled={!connected}
        onClick={() => setAsking(card)}><Eye /> Ver e decidir</button>))}</ul>
    </div>}
    <button className="secondary qd-new" disabled={!connected} onClick={() => setEditing('new')}>
      <Plus /> Indicar uma pérola
    </button>
    {deck.mine.length > 0 ? <div className="qd-list">
      <h3>Suas indicações</h3>
      <ul>{deck.mine.map(card => row(card, <>
        {card.state !== 'withdrawn' && <button className="icon-btn" aria-label="Editar carta" title="Editar"
          disabled={!connected} onClick={() => setEditing(card)}><Pencil /></button>}
        <button className="icon-btn" aria-label="Apagar carta" title="Apagar" disabled={!connected}
          onClick={() => setRemoving(card)}><Trash2 /></button>
      </>))}</ul>
    </div> : !discord && <p className="qd-hint">Lembrou de uma conversa que ainda rende risada? Indique até a call ter umas sete cartas boas.</p>}
    {deck.approved.length > 0 && <details className="qd-list">
      <summary>Cartas que você aprovou ({deck.approved.length})</summary>
      <ul>{deck.approved.map(card => row(card, <button className="icon-btn" aria-label="Ver carta aprovada"
        title="Ver" onClick={() => setAsking(card)}><Eye /></button>))}</ul>
    </details>}
    {editing && <CardForm state={state} send={send} card={editing === 'new' ? undefined : editing}
      onClose={() => setEditing(null)} />}
    {asking && <Approval state={state} send={send} card={asking} onClose={() => setAsking(null)} />}
    {removing && <Sheet title="Apagar esta carta?" onClose={() => setRemoving(null)}>
      <p className="qd-row-quote">{removing.quote}</p>
      <div className="actions qd-form-actions">
        <button className="secondary" onClick={() => setRemoving(null)}>Cancelar</button>
        <button className="primary" onClick={() => { send({ type: 'quemDelete', id: removing.id }); setRemoving(null) }}>
          <Trash2 /> Apagar
        </button>
      </div>
    </Sheet>}
  </section>
}

// Counts down locally from each server update, ending early by this player's round trip.
function useRemaining(state: State, latency: number | null) {
  const end = useMemo(() => performance.now() + state.remaining - Math.min(latency ?? 0, 3000), [state])
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    setNow(performance.now())
    if (!state.remaining) return
    const timer = window.setInterval(() => setNow(performance.now()), 200)
    return () => window.clearInterval(timer)
  }, [end])
  return Math.max(0, end - now)
}

function Clock({ ms, seconds, label, onUrgentChange }: {
  ms: number; seconds: number; label: string; onUrgentChange?: (urgent: boolean) => void
}) {
  const untimed = seconds <= 0
  const secs = untimed ? 0 : Math.ceil(ms / 1000)
  const urgent = !untimed && secs > 0 && secs <= 5
  const lastTick = useRef<number | null>(null)
  useEffect(() => {
    onUrgentChange?.(urgent)
  }, [urgent, onUrgentChange])
  useEffect(() => {
    if (!urgent) {
      lastTick.current = null
      return
    }
    if (lastTick.current !== secs) {
      lastTick.current = secs
      playQuemSfx('tick')
    }
  }, [secs, urgent])

  if (untimed) {
    return <div className="qd-clock qd-untimed">
      <span className="qd-ring" role="status" aria-label="Sem limite de tempo"><InfinityIcon /></span>
      <small>{label}</small>
    </div>
  }
  return <div className={'qd-clock' + (urgent ? ' urgent' : '')}
    style={{ '--share': Math.min(1, ms / (seconds * 1000)) } as CSSProperties}>
    <span className="qd-ring" role="timer" aria-label={secs + ' segundos'}><b>{secs}</b></span>
    <small>{label}</small>
  </div>
}

function StepBar({ phase }: { phase: State['phase'] }) {
  const current = phase === 'silent' ? 0 : phase === 'debate' ? 1 : 2
  return <ol className="qd-steps" aria-label="Etapas da rodada">
    {ROUND_STEPS.map((s, idx) => <li key={s.key} className={idx < current ? 'done' : idx === current ? 'active' : ''}>
      <span>{s.label}</span>
    </li>)}
  </ol>
}

type View = AppProps & { quem: Quem; round: Round; people: People; step: string }

function Options({ view }: { view: View }) {
  const { round, people, state, send, connected } = view
  const reveal = state.phase === 'reveal'
  const shown = !!round.author
  const open = connected && !reveal && round.role !== 'spectator' && !round.confirmed
  const voters = (uid: string) => Object.entries(round.votes ?? {}).filter(([, mark]) => mark === uid).map(([voter]) => voter)
  return <div className={'qd-options n' + round.options.length} role="group" aria-label="Quem disse?">
    {round.options.map(uid => {
      const votes = voters(uid)
      const className = 'qd-option' + (shown ? uid === round.author ? ' author' : ' innocent' : '')
      const content = <>
        <Face people={people} uid={uid} />
        <span className="qd-option-name">{nameOf(people, uid)}</span>
        {shown && uid === round.author && <span className="qd-verdict" title="Autor"><Check /></span>}
        {reveal && <span className="qd-votes" aria-label={plural(votes.length, 'voto', 'votos')}>
          {votes.slice(0, 5).map(v => <Face key={v} people={people} uid={v} />)}
          {votes.length > 5 && <b>+{votes.length - 5}</b>}
          {!votes.length && <small>0</small>}
        </span>}
      </>
      return reveal || !open
        ? <div key={uid} className={className + (round.mark === uid ? ' mine' : '')}>{content}</div>
        : <button key={uid} className={className} aria-pressed={round.mark === uid}
          onClick={() => {
            playQuemSfx('mark')
            send({ type: 'quemMark', option: uid, roundId: state.roundId })
          }}>{content}</button>
    })}
  </div>
}

function Reactions({ view }: { view: View }) {
  const { round, send, state, connected } = view
  return <div className="qd-reactions" role="group" aria-label="O que achou da carta?">
    {(Object.keys(REACTIONS) as QuemReaction[]).map(kind => {
      const on = round.reaction === kind
      const count = round.reactions?.[kind]
      return <button key={kind} aria-pressed={on} disabled={!connected}
        onClick={e => {
          if (!on && kind === 'pearl') {
            playQuemSfx('pearl_react')
            playQuemVoice('pearl')
            burstFromElement(e.currentTarget, { count: 28, colors: ['#FDEAA0', '#D3A6FF', '#FFFFFF'] })
          }
          send({ type: 'quemReact', kind: on ? null : kind, roundId: state.roundId })
        }}>
        {REACTIONS[kind].icon}<span>{REACTIONS[kind].name}</span>{count ? <b>{count}</b> : null}
      </button>
    })}
  </div>
}

function Tally({ view }: { view: View }) {
  const { round, people, state } = view
  const result = round.result!
  const rows = Object.entries(result).sort(([, a], [, b]) =>
    (b.role === 'investigator' ? b.points : -1) - (a.role === 'investigator' ? a.points : -1))
  const switched = rows.filter(([, r]) => r.role === 'investigator' && r.switched).map(([uid]) => nameOf(people, uid))
  return <>
    <ul className="qd-tally">
      {rows.map(([uid, r]) => <li key={uid} className={r.role === 'investigator' && r.right ? 'right' : ''}>
        <Face people={people} uid={uid} />
        <strong>{uid === state.me ? 'Você' : nameOf(people, uid)}</strong>
        {r.role === 'accomplice' ? <small><VenetianMask /> cúmplice</small>
          : <b>{r.points ? '+' + r.points : '0'}{r.right && (r.level || r.hinted)
            ? <small> {[r.level ? (r.level === 1 ? '1 trecho' : r.level + ' trechos') : '', r.hinted ? 'pista' : ''].filter(Boolean).join(' + ')}</small>
            : null}</b>}
      </li>)}
    </ul>
    {switched.length > 0 && <p className="qd-switched"><ArrowLeftRight />
      {list(switched)} {switched.length === 1 ? 'tinha acertado em silêncio e mudou' : 'tinham acertado em silêncio e mudaram'} no debate.</p>}
  </>
}

function RoleHeroCard({ view }: { view: View }) {
  const { round, state } = view
  const phase = state.phase
  const portrait = rolePortrait(round.role)
  const roleLabel = round.role === 'investigator' ? <><Search /> Investigador</>
    : round.role === 'accomplice' ? <><VenetianMask /> Cúmplice</> : <><Eye /> Assistindo</>

  let voiceCue: { mode: 'quiet' | 'talk' | 'bluff'; icon: ReactNode; label: string } | null = null
  if (phase === 'silent') {
    voiceCue = { mode: 'quiet', icon: <MicOff />, label: 'Silêncio na call' }
  } else if (phase === 'debate') {
    if (round.role === 'investigator') voiceCue = { mode: 'talk', icon: <Mic />, label: 'Pode falar' }
    else if (round.role === 'accomplice') voiceCue = { mode: 'bluff', icon: <VenetianMask />, label: 'Blefe na call' }
  }

  const motto = round.role === 'investigator'
    ? 'Descubra quem mandou'
    : round.role === 'accomplice'
      ? 'Você sabe · despiste a call'
      : 'Entra na próxima rodada'

  return (
    <TiltCard
      className={'qd-role-hero qd-role-kind-' + round.role}
      flipKey={state.roundId + ':' + round.role}
      maxTilt={7}
    >
      <div className="qd-role-visual">
        {portrait
          ? <img className="qd-role-art" src={portrait} alt="" />
          : <div className="qd-role-fallback" aria-hidden="true"><Eye /></div>}
        <div className="qd-role-scrim" aria-hidden="true" />
        {voiceCue && (
          <span className={'qd-voice-pill qd-voice-' + voiceCue.mode}>
            {voiceCue.icon}
            <span>{voiceCue.label}</span>
          </span>
        )}
      </div>
      <div className="qd-role-footer">
        <div className="qd-role">{roleLabel}</div>
        <small className="qd-role-motto">{motto}</small>
      </div>
    </TiltCard>
  )
}

function Brief({ view, onUrgentChange }: { view: View; onUrgentChange: (urgent: boolean) => void }) {
  const { round, quem, people, state, send, connected, latency } = view
  const ms = useRemaining(state, latency)
  const phase = state.phase
  const host = isHost(state)
  const pace = paceOf(quem)

  useEffect(() => {
    if (phase !== 'silent' && phase !== 'debate') onUrgentChange(false)
  }, [phase, onUrgentChange])

  let title: string
  let chips: ReactNode = null
  let text: ReactNode = null
  let action: ReactNode = null
  let progress: { done: number; total: number; label: string } | null = null

  if (phase === 'silent' || phase === 'debate') {
    if (round.role === 'spectator') {
      title = 'Aguardando rodada'
      chips = <span className="qd-stat-chip">Entra na próxima</span>
    } else if (phase === 'silent') {
      title = round.role === 'accomplice' ? 'Você conhece essa' : 'Quem mandou?'
      chips = round.role === 'accomplice'
        ? <>
            <span className="qd-stat-chip is-violet">Sem ponto</span>
            <span className="qd-stat-chip">Blefe livre</span>
          </>
        : <>
            <span className="qd-stat-chip is-gold">Vale 4 pts</span>
            <span className="qd-stat-chip">Voto secreto</span>
          </>
    } else if (round.confirmed) {
      title = 'Palpite travado'
      chips = <span className="qd-stat-chip is-mint"><Check /> Esperando a call</span>
    } else {
      title = round.role === 'accomplice' ? 'Hora do blefe' : 'Debate aberto'
      chips = round.role === 'accomplice'
        ? <span className="qd-stat-chip is-violet">Defenda um falso culpado</span>
        : round.context
          ? <>
              <span className="qd-stat-chip is-gold">Novo: {plural(round.context.worth, 'pt', 'pts')}</span>
              {round.worth ? <span className="qd-stat-chip is-mint">Seu: {plural(round.worth, 'pt', 'pts')}</span> : null}
            </>
          : <span className="qd-stat-chip is-gold">Vale mudar até confirmar</span>
      action = <>
        {round.role === 'investigator' && round.hasHint && !round.hinted && <button className="secondary qd-hint-btn"
          disabled={!connected} onClick={e => {
            playQuemSfx('hint')
            burstFromElement(e.currentTarget, { count: 16, colors: ['#FDEAA0', '#F8D67B', '#FFFFFF'] })
            send({ type: 'quemHint', roundId: state.roundId })
          }}>
          <Lightbulb /> Pedir pista (-1 pt)
        </button>}
        <button className="primary" disabled={!connected || !round.mark}
          onClick={e => {
            playQuemSfx('confirm')
            burstFromElement(e.currentTarget, { count: 24, colors: ['#FDEAA0', '#6EE7A8', '#FFFFFF'] })
            send({ type: 'quemConfirm', roundId: state.roundId })
          }}>
          {round.mark ? <>Confirmar {nameOf(people, round.mark)} <Check /></> : 'Marque um nome'}
        </button>
      </>
    }
    const waiting = phase === 'silent' ? round.marked : round.done
    progress = {
      done: waiting.length,
      total: Math.max(1, round.participants.length),
      label: `${waiting.length}/${round.participants.length} ${phase === 'silent' ? 'marcaram' : 'confirmaram'}`,
    }
  } else {
    const step = round.step!
    const author = nameOf(people, round.author)
    const last = state.round >= quem.total
    if (step === 'votes') {
      title = 'Apostas na mesa'
      chips = <span className="qd-stat-chip is-violet">Todos os votos</span>
    } else if (step === 'author') {
      title = 'Foi ' + author + '!'
      text = accompliceText(round, people, state.me)
    } else if (step === 'story') {
      title = 'O que veio depois'
      text = accompliceText(round, people, state.me)
    } else {
      title = 'Pontos da rodada'
      text = <Tally view={view} />
    }
    action = <>
      {(step === 'story' || step === 'points') && <Reactions view={view} />}
      {host ? <button className="primary" disabled={!connected}
        onClick={() => send({ type: 'next', roundId: state.roundId })}>
        {step === 'points' ? (last ? 'Ver resultado' : 'Próxima rodada') : step === 'story' ? 'Ver pontos' : 'Pular'} <ChevronRight />
      </button> : step === 'story' || step === 'points'
        ? <p className="wait">Aguardando {hostName(state)}</p> : null}
    </>
  }

  const showHostAdvance = pace === 'free' && host && (phase === 'silent' || phase === 'debate')

  return <section className="qd-brief">
    <StepBar phase={phase} />
    <div className="qd-brief-head">
      {phase === 'silent' || phase === 'debate'
        ? <Clock ms={ms} seconds={phase === 'debate' && round.context ? round.context.stage : quem.seconds[phase]}
          label={phase === 'debate' && round.context ? `Contexto ${round.context.level}/${round.context.levels}` : STEP_NAMES[phase]}
          onUrgentChange={onUrgentChange} />
        : <div className="qd-clock done"><span className="qd-ring"><MessageSquareQuote /></span><small>Revelação</small></div>}
      <div className="qd-brief-title">
        <h2>{title}</h2>
        {chips && <div className="qd-stat-row">{chips}</div>}
      </div>
    </div>
    {progress && (
      <div className="qd-meter" aria-label={progress.label}>
        <div className="qd-meter-track">
          <span style={{ width: Math.min(100, Math.round(100 * progress.done / progress.total)) + '%' }} />
        </div>
        <small>{progress.label}</small>
      </div>
    )}
    {text && <div className="qd-text">{text}</div>}
    {round.hint && (phase !== 'reveal' || round.step !== 'votes') && <p className="qd-hint-box"><Lightbulb />
      <span><small>Pista</small>{round.hint}</span></p>}
    {action && <div className="qd-action-group">{action}</div>}
    {showHostAdvance && phase === 'debate' && round.context?.more && (
      <button type="button" className="secondary qd-host-advance" disabled={!connected}
        onClick={() => sendQuem(send, { type: 'quemMore', roundId: state.roundId })}>
        <MessageSquareQuote /> Mais contexto
      </button>
    )}
    {showHostAdvance && (
      <button type="button" className="quiet qd-host-advance" disabled={!connected}
        onClick={() => sendQuem(send, { type: 'quemAdvance', roundId: state.roundId })}>
        <FastForward /> Avançar etapa
      </button>
    )}
  </section>
}

function accompliceText(round: Round, people: People, me: string) {
  const names = (round.accomplices ?? []).map(uid => uid === me ? 'você' : nameOf(people, uid))
  return names.length ? <>Sabiam a resposta: {list(names)}.</> : 'Ninguém na call sabia a resposta.'
}

function Table({ view }: { view: View }) {
  const { quem, state, round, people } = view
  const scores = quem.scores ?? {}
  const phase = state.phase
  const known = new Set(round.accomplices ?? [])
  const order = [...round.participants].sort((a, b) =>
    quem.scored ? percent(scores[b] ?? { points: 0, possible: 0, right: 0 }) - percent(scores[a] ?? { points: 0, possible: 0, right: 0 }) : 0)
  return <section className="qd-table" aria-label="Jogadores">
    <h3>Na call {quem.scored ? <small>Aproveitamento</small> : <small>Sem placar</small>}</h3>
    <ul>
      {order.map(uid => {
        const p = people.get(uid)
        const score = scores[uid]
        const ready = phase === 'silent' ? round.marked.includes(uid) : phase === 'debate' ? round.done.includes(uid) : false
        return <li key={uid} className={p && !p.online ? 'offline' : ''}>
          <Face people={people} uid={uid} />
          <strong>{uid === state.me ? 'Você' : nameOf(people, uid)}</strong>
          {known.has(uid) && <small className="qd-tag"><VenetianMask /> cúmplice</small>}
          {ready && <Check className="qd-ready" aria-label="Pronto" />}
          {quem.scored && <b>{score?.possible ? percent(score) + '%' : '-'}</b>}
        </li>
      })}
    </ul>
  </section>
}

export function QuemRound(props: AppProps) {
  const { state, send, connected } = props
  const quem = state.quem!
  const round = quem.round!
  const people = useMemo(() => directory(state), [state])
  const [veto, setVeto] = useState(false)
  const [zoomed, setZoomed] = useState<{ src: string; alt?: string } | null>(null)
  const [urgent, setUrgent] = useState(false)
  const [shaking, setShaking] = useState(false)
  const step = state.phase === 'reveal' ? round.step! : state.phase
  const view: View = { ...props, quem, round, people, step }
  const revealed = !!round.author
  const before = round.context?.lines.filter(line => line.offset < 0) ?? []
  const after = round.context?.lines.filter(line => line.offset > 0) ?? []
  const portrait = rolePortrait(round.role)

  // Stinger spec on key phase transitions
  const stinger = useMemo<StingerSpec | null>(() => {
    const key = `${state.roundId}:${state.phase}:${round.step ?? ''}`
    if (state.phase === 'silent') {
      return {
        id: key,
        eyebrow: `Rodada ${String(state.round).padStart(2, '0')}`,
        title: round.role === 'accomplice' ? 'Você conhece essa!' : 'Silêncio na call!',
        badge: round.role === 'accomplice' ? 'Blefe livre' : 'Vale 4 pts · voto secreto',
        portrait,
        accent: round.role === 'accomplice' ? 'violet' : 'gold',
      }
    }
    if (state.phase === 'debate') {
      return {
        id: key,
        eyebrow: 'Microfones abertos',
        title: round.role === 'accomplice' ? 'Hora do blefe!' : 'Hora do debate!',
        badge: round.role === 'accomplice' ? 'Despiste a call' : 'Pode falar na call',
        portrait,
        accent: round.role === 'accomplice' ? 'violet' : 'mint',
      }
    }
    if (state.phase === 'reveal' && round.step === 'votes') {
      return {
        id: key,
        eyebrow: 'Apostas encerradas',
        title: 'Os votos!',
        portrait: '/quem-logo.webp',
        accent: 'violet',
      }
    }
    if (state.phase === 'reveal' && round.step === 'author' && round.author) {
      return {
        id: key,
        eyebrow: 'Revelação',
        title: 'Foi ' + nameOf(people, round.author) + '!',
        badge: 'Autor da pérola',
        portrait: '/quem-logo.webp',
        accent: 'gold',
      }
    }
    return null
  }, [state.roundId, state.round, state.phase, round.step, round.role, round.author, portrait, people])

  // Celebratory VFX + subtle impact shake anchored to the revealed quote card
  const stageRef = useRef<HTMLElement>(null)
  const prevRevealedRef = useRef(revealed)
  useEffect(() => {
    const wasRevealed = prevRevealedRef.current
    prevRevealedRef.current = revealed
    if (revealed && !wasRevealed) {
      const card = stageRef.current?.querySelector('.qd-message')
      const rect = card?.getBoundingClientRect()
      const x = rect && rect.width ? rect.left + rect.width / 2 : undefined
      const y = rect && rect.height ? rect.top + rect.height / 2 : undefined
      emitShockwave({ x, y, color: '#F8D67B' })
      emitBurst({ x, y, count: 44, colors: ['#FDEAA0', '#F8D67B', '#6EE7A8', '#D3A6FF', '#FFFFFF'], speed: 420 })
      setShaking(true)
      const t = window.setTimeout(() => setShaking(false), 380)
      return () => window.clearTimeout(t)
    }
  }, [revealed, state.roundId])

  // A short Activity may still be scrolled down to the lobby's start button.
  useLayoutEffect(() => { window.scrollTo(0, 0) }, [state.roundId, revealed])

  return <main className={'qd-round qd-step-' + step + (round.role === 'accomplice' ? ' qd-accomplice' : '') + (shaking ? ' fx-shake' : '')}>
    <PhaseStinger spec={stinger} />
    <UrgentVignette active={urgent} />

    <aside className="qd-identity">
      <RoleHeroCard view={view} />
      <Table view={view} />
      <button className="quiet qd-veto" disabled={!connected} onClick={() => setVeto(true)}>
        <Flag /> Retirar esta carta
      </button>
    </aside>

    <section ref={stageRef} className="qd-stage" aria-label="Carta da rodada">
      {quem.notice && <p className="qd-notice" role="status"><Flag />
        {quem.notice === 'replaced' ? 'Carta anterior retirada e trocada.'
          : 'Carta retirada sem reserva no baralho.'}</p>}
      <div className="qd-meta">
        <span className={'qd-level qd-level-' + round.level}>{LEVELS[round.level].name}</span>
        {round.year && (round.level === 'warmup' || revealed) ? <span>{round.year}</span> : null}
        {round.topic && (round.level === 'warmup' || revealed) ? <span>{round.topic}</span> : null}
        {round.context && !revealed && round.context.levels > 0
          ? <span className="qd-context-meter">Contexto {round.context.level}/{round.context.levels} · +{round.context.worth} pts</span> : null}
      </div>
      <div className="qd-evidence">
        {before.length > 0 && <Conversation people={people} lines={before} label="O que veio antes"
          onZoom={(src, alt) => setZoomed({ src, alt })} />}
        <Message people={people} quote={round.quote} author={round.author} year={revealed ? round.year : null}
          label="Mensagem da rodada" />
        {after.length > 0 && <Conversation people={people} lines={after} label="O que veio depois"
          onZoom={(src, alt) => setZoomed({ src, alt })} />}
      </div>
      <Options view={view} />
      {round.story && round.story.length > 0 && <Story people={people} lines={round.story} gap={round.gap} />}
    </section>

    <aside className="qd-side">
      <Brief view={view} onUrgentChange={setUrgent} />
    </aside>

    {veto && <Sheet title="Retirar esta carta?" onClose={() => setVeto(false)}>
      <p>A rodada é anulada e trocada por outra, se houver. Ninguém fica sabendo quem retirou.</p>
      <div className="actions qd-form-actions">
        <button className="secondary" onClick={() => setVeto(false)}>Cancelar</button>
        <button className="primary" onClick={() => {
          setVeto(false)
          send({ type: 'quemVeto', roundId: state.roundId })
        }}><Flag /> Retirar carta</button>
      </div>
    </Sheet>}

    {zoomed && <Sheet title={zoomed.alt || 'Imagem'} onClose={() => setZoomed(null)} wide>
      <div className="qd-lightbox">
        <img src={zoomed.src} alt={zoomed.alt ?? ''} />
      </div>
    </Sheet>}
  </main>
}

export function QuemFinal({ state, send, connected }: AppProps) {
  const quem = state.quem!
  const people = useMemo(() => directory(state), [state])
  const scores = Object.entries(quem.scores ?? {}).filter(([, s]) => s.possible > 0)
    .sort(([, a], [, b]) => percent(b) - percent(a) || b.points - a.points)
  const place = (s: QuemScore) => scores.findIndex(([, t]) => percent(t) === percent(s)) + 1
  const { pearl, accused, switched } = quem.awards!
  const history = quem.history ?? []

  useEffect(() => {
    emitConfetti({ count: 110 })
    const t = window.setTimeout(() => emitBurst({ count: 36, speed: 380 }), 420)
    return () => window.clearTimeout(t)
  }, [])

  const finalStinger = useMemo<StingerSpec>(() => ({
    id: 'final:' + state.roundId,
    eyebrow: 'Sessão encerrada',
    title: 'Fim de jogo!',
    badge: quem.scored && scores.length ? 'Placar final' : 'Fim da sessão',
    portrait: '/quem-logo.webp',
    accent: 'gold',
  }), [state.roundId, quem.scored, scores.length])

  return <main className="shell final qd-final">
    <PhaseStinger spec={finalStinger} />
    <div className="qd-final-hero">
      <img className="final-crest" src="/quem-logo.webp" alt="" />
      <div className="overline">Fim de jogo</div>
      <h1>{quem.scored && scores.length ? 'Placar final' : 'Fim da sessão'}</h1>
      {!quem.scored && <p className="qd-note">Partida sem placar: alguns jogadores conheciam cartas demais.</p>}
    </div>
    <div className="qd-final-grid">
      {quem.scored && scores.length > 0 && <ol className="qd-ranking">
        {scores.map(([uid, s]) => <li key={uid} className={place(s) === 1 ? 'first' : ''}>
          <span className="qd-place">{place(s) === 1 ? <Trophy /> : place(s) + 'º'}</span>
          <Face people={people} uid={uid} />
          <strong>{uid === state.me ? 'Você' : nameOf(people, uid)}</strong>
          <small>{points(s.points)} de {s.possible}</small>
          <b>{percent(s)}%</b>
        </li>)}
      </ol>}
      <section className="qd-awards" aria-label="Destaques da partida">
        {pearl && <TiltCard className="qd-award pearl" maxTilt={5}>
          <h2><Gem /> Pérola da partida</h2>
          <p className="qd-award-quote">{pearl.quote}</p>
          <small>{nameOf(people, pearl.author)} · {plural(pearl.pearls, 'voto de pérola', 'votos de pérola')}</small>
        </TiltCard>}
        {accused && <TiltCard className="qd-award" maxTilt={5}>
          <h2><Sparkles /> Inocente mais acusado</h2>
          <p className="qd-award-who"><Face people={people} uid={accused.id} />
            <strong>{accused.id === state.me ? 'Você' : nameOf(people, accused.id)}</strong></p>
          <small>{plural(accused.votes, 'acusação', 'acusações')} sem culpa</small>
        </TiltCard>}
        <TiltCard className="qd-award" maxTilt={5}>
          <h2><ArrowLeftRight /> Trocaram a certa pela errada</h2>
          <p className="qd-award-number">{switched}</p>
          <small>{switched === 1 ? 'vez em que o debate atrapalhou' : 'vezes em que o debate atrapalhou'}</small>
        </TiltCard>
      </section>
    </div>
    {history.length > 0 && <details className="qd-history">
      <summary><BookOpen /> Rodadas da partida ({history.length})</summary>
      <ol>{history.map(h => <li key={h.round}>
        <p>{h.quote}</p>
        <small>{nameOf(people, h.author)} · {h.right} de {h.investigators} acertaram{h.pearls ? ' · ' + plural(h.pearls, 'pérola', 'pérolas') : ''}</small>
      </li>)}</ol>
    </details>}
    {isHost(state) ? <div className="qd-final-actions">
      <button className="primary" disabled={!connected} onClick={() => send({ type: 'rematch' })}>
        <RotateCcw /> Jogar de novo
      </button>
      <button className="secondary" disabled={!connected} onClick={() => send({ type: 'openMenu' })}>
        <LayoutGrid /> Trocar jogo
      </button>
    </div> : <p className="wait">Aguardando {hostName(state)} pedir revanche</p>}
  </main>
}

