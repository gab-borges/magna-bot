import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { ArrowDown, ArrowUp, Gem, Hash, Hourglass, ImageOff, LockKeyhole, Paperclip, Pin } from 'lucide-react'
import Avatar from './Avatar'
import type { Player, QuemContextLine as Entry, QuemEmoji, QuemMedia, QuemRound } from './types'
import './quemChat.css'

type Props = {
  people: Map<string, Player>
  round: Pick<QuemRound, 'quote' | 'author' | 'topic' | 'year' | 'level' | 'gap' | 'context' | 'story' | 'at' | 'step'>
  levelName?: string
  onZoom?: (src: string, alt?: string) => void
}

// Keeps a picture's shape before it loads, so lines below don't jump.
function ratio(item: QuemMedia): CSSProperties | undefined {
  return item.width && item.height ? { aspectRatio: `${item.width} / ${item.height}` } : undefined
}

// Some browsers can't play Discord's MP4 clips (Chromium with hardware decoding, for one).
// Those get the same clip from the server as an animated picture instead.
const playsMp4 = typeof document !== 'undefined'
  && document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E"') !== ''

function MediaItem({ item, onZoom }: { item: QuemMedia; onZoom?: (src: string, alt?: string) => void }) {
  const [shown, setShown] = useState(!item.spoiler)
  const [failed, setFailed] = useState(false)
  const clip = item.kind === 'gifv' || item.kind === 'video'
  const [still, setStill] = useState(clip && !playsMp4)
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
  const src = item.src
  const media = clip && still
    ? <img src={src + '?as=webp'} alt={item.name ?? ''} onError={() => setFailed(true)} style={ratio(item)} />
    : item.kind === 'gifv'
      ? <video src={src} autoPlay loop muted playsInline onError={() => setStill(true)} style={ratio(item)} />
      : item.kind === 'video'
        ? <video src={src} controls muted playsInline preload="metadata" onError={() => setStill(true)} style={ratio(item)} />
        : <img src={src} alt={item.name ?? ''} loading="lazy" onError={() => setFailed(true)} style={ratio(item)} />
  const cls = 'qd-media qd-media-' + item.kind
  if (!shown) return <div className={cls + ' spoiler'}>
    <div inert aria-hidden>{media}</div>
    <button type="button" onClick={() => setShown(true)}>Spoiler</button>
  </div>
  if (!clip && onZoom) return <button type="button" className={cls + ' is-zoomable'}
    aria-label={'Ampliar ' + (item.name || 'imagem')} title="Clique para ampliar"
    onClick={() => onZoom(src, item.name)}>{media}</button>
  return <div className={cls}>{media}</div>
}

const day = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long' })
const time = new Intl.DateTimeFormat('pt-BR', { timeStyle: 'short' })
const dateOf = (at?: number) => at == null ? '' : day.format(at * 1000)
const colors = ['#94baff', '#ff98bb', '#68dfbc', '#c7a5ff', '#ffad86', '#77dcf7']

// Only interpret the emoji slots supplied by the server. Mentions are inert text.
function MessageText({ text, emoji, focus }: { text: string; emoji?: (QuemEmoji | null)[]; focus: boolean }) {
  const parts: ReactNode[] = []
  let last = 0
  let jumbo = false
  for (const match of text.matchAll(/\uE000(\d+)\uE001|(?<!\S)@[\p{L}\p{N}_.-]+/gu)) {
    parts.push(text.slice(last, match.index))
    if (!match[1]) {
      parts.push(<span key={match.index} className="qd-mention">{match[0]}</span>)
    } else {
      const item = emoji?.[Number(match[1])]
      if (item?.src) {
        parts.push(<img key={match.index} className="qd-emoji" src={item.src} alt={`:${item.name}:`} title={`:${item.name}:`} />)
        jumbo = true
      } else if (item) parts.push(`:${item.name}:`)
    }
    last = match.index + match[0].length
  }
  parts.push(text.slice(last))
  const onlyEmoji = jumbo && !text.replace(/\uE000\d+\uE001/g, '').trim()
  return <p className={focus ? 'qd-quote' : onlyEmoji ? 'qd-jumbo' : undefined}>{parts}</p>
}

// The game needs a distinct header on the target even if its author just spoke.
function grouped(previous: Entry | undefined, entry: Entry) {
  if (!previous || previous.offset === 0 || !entry.who || previous.who !== entry.who) return false
  if (previous.at == null || entry.at == null) return previous.at === entry.at
  const elapsed = entry.at - previous.at
  return elapsed >= 0 && elapsed < 7 * 60 && dateOf(entry.at) === dateOf(previous.at)
}

function ChatRow({ entry, previous, index, people, onZoom }: Pick<Props, 'people' | 'onZoom'> & {
  entry: Entry; previous?: Entry; index: number
}) {
  const focus = entry.offset === 0
  const joined = !focus && grouped(previous, entry)
  const person = entry.who ? people.get(entry.who) : undefined
  const tone = person && colors[person.id.charCodeAt(person.id.length - 1) % colors.length]
  const date = dateOf(entry.at)
  const timestamp = entry.at != null && <time dateTime={new Date(entry.at * 1000).toISOString()}
    title={date}>{time.format(entry.at * 1000)}</time>
  const cls = focus ? 'qd-message' + (entry.who ? ' revealed' : '') : 'qd-context-line qd-line'
  return <>
    {date && date !== dateOf(previous?.at) && <div className="qd-date">{date}</div>}
    <article className={`qd-chat-row ${cls}${joined ? ' joined' : ''}`} aria-label={focus ? 'Mensagem da rodada' : undefined}
      style={{ '--delay': Math.min(index, 5) * 65 + 'ms', '--speaker': tone } as CSSProperties}>
      {joined ? <div className="qd-chat-minute">{timestamp}</div> :
        <div className="qd-chat-face">
          {person ? <Avatar player={person} /> : <span className="avatar qd-anon" aria-hidden>?</span>}
        </div>}
      <div className="qd-chat-body">
        {!joined && <div className="qd-message-head">
          <strong>{person ? person.name : 'Alguém da WG'}</strong>
          {timestamp}
          {focus && <span className="qd-chat-label"><Gem />{entry.who ? 'Autor' : 'Pérola'}</span>}
        </div>}
        {entry.text && <MessageText text={entry.text} emoji={entry.emoji} focus={focus} />}
        {!!entry.media?.length && <div className={'qd-media-grid' + (entry.media.length > 1 ? ' is-multi' : '')}>
          {entry.media.map((item, i) => <MediaItem key={i} item={item} onZoom={onZoom} />)}
        </div>}
      </div>
    </article>
  </>
}

type Jump = 'before' | 'quote' | 'after'

// Scroll just the conversation. Never pull the page away from the player's controls.
function useChatScroll(before: number, after: number, revealed: boolean) {
  const pane = useRef<HTMLDivElement>(null)
  const quote = useRef<HTMLDivElement>(null)
  const [jump, setJump] = useState<Jump | null>(null)
  const following = useRef(true)
  const lastTop = useRef<number | null>(null)

  function go(target: Jump, smooth = false) {
    const box = pane.current!
    const row = quote.current!
    const anchor = after
      ? row.offsetTop - Math.max(0, box.clientHeight - row.offsetHeight) * .18
      : Math.min(row.offsetTop, box.scrollHeight - box.clientHeight)
    const top = target === 'before' ? 0 : target === 'after' ? box.scrollHeight : anchor
    box.scrollTo({ top, behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' })
  }

  useLayoutEffect(() => {
    const box = pane.current!
    const row = quote.current!
    const transcript = box.firstElementChild!
    const update = () => {
      const above = box.scrollTop
      const bottom = above + box.clientHeight
      lastTop.current = row.offsetTop - above
      const away = row.offsetTop < above - 2 || row.offsetTop + Math.min(row.offsetHeight, box.clientHeight) > bottom + 2
      following.current = !away
      if (away) setJump('quote')
      else if (after && bottom < box.scrollHeight - 2) setJump('after')
      else if (before && above > 2) setJump('before')
      else setJump(null)
    }
    const resize = () => {
      if (following.current) go('quote')
      update()
    }
    // Newly prepended context stays above the quote. The reveal makes room for replies.
    if (revealed) following.current = true
    const previous = lastTop.current
    resize()
    // Slide the thread from its prior position while new rows fade in.
    if (previous != null && following.current && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const shift = previous - (row.offsetTop - box.scrollTop)
      if (Math.abs(shift) > 2 && Math.abs(shift) < box.clientHeight) {
        transcript.animate(
          [{ transform: `translateY(${shift}px)` }, { transform: 'none' }],
          { duration: 320, easing: 'cubic-bezier(.2,.75,.25,1)' },
        )
      }
    }
    const observer = new ResizeObserver(resize)
    observer.observe(box)
    observer.observe(transcript)
    box.addEventListener('scroll', update)
    return () => {
      observer.disconnect()
      box.removeEventListener('scroll', update)
    }
  }, [before, after, revealed])

  return { pane, quote, jump, go }
}

export default function QuemChat({ people, round, levelName, onZoom }: Props) {
  const revealed = !!round.author
  const context = round.context
  const before = context?.lines.filter(line => line.offset < 0) ?? []
  const after = context?.lines.filter(line => line.offset > 0) ?? []
  const story = round.story ?? []
  const tail = after.length + story.length
  const { pane, quote, jump, go } = useChatScroll(before.length, tail, revealed)
  const topic = (revealed || round.level === 'warmup') && round.topic
  const target = { who: round.author ?? null, text: round.quote, offset: 0, at: revealed ? round.at : undefined }
  const progress = !round.step && !revealed && context && context.levels > 0
  const rows = (lines: Entry[], previous?: Entry, delay = 0) => lines.map((line, i) =>
    <ChatRow key={line.offset} entry={line} previous={i ? lines[i - 1] : previous} index={delay + i}
      people={people} onZoom={onZoom} />)
  return <div className={'qd-chat' + (context?.levels || tail ? ' has-history' : '')}>
    <div className="qd-chat-bar">
      <Hash aria-hidden />
      <b title={topic || undefined}>{topic ? topic.replace(/^#/, '') : 'Conversa da WG'}</b>
      {!target.at && (revealed || round.level === 'warmup') && round.year && <time>{round.year}</time>}
      {levelName && <span className={'qd-level-' + round.level}>{levelName}</span>}
      {jump && <button type="button" className="qd-chat-jump" onClick={() => go(jump, true)}>
        {jump === 'before' ? <><ArrowUp key={before.length} /> Anteriores</> : jump === 'after'
          ? <><ArrowDown /> Respostas</> : <><Pin /> Ir à frase</>}
      </button>}
    </div>
    <div className="qd-chat-pane" ref={pane} role="region" aria-label="Histórico da conversa" tabIndex={0}>
      <div className="qd-transcript">
        {progress && !before.length && <div className="qd-locked">
          <LockKeyhole /> O contexto aparece aos poucos
        </div>}
        <div role="group" aria-label="O que veio antes" aria-live="polite" className="qd-context">{rows(before)}</div>
        <div ref={quote} className="qd-chat-target" aria-live="polite">
          <ChatRow entry={target} previous={before.at(-1)} people={people} index={0} />
        </div>
        {!!tail && <div className="qd-story" role="group" aria-label="O que veio depois" aria-live="polite">
          {rows(after, target)}
          {!!story.length && round.gap && <div className="qd-date qd-gap"><Hourglass /> {round.gap}</div>}
          {rows(story.map((line, i) => ({ ...line, offset: after.length + i + 1 })),
            round.gap ? undefined : after.at(-1) ?? target, after.length)}
        </div>}
      </div>
    </div>
    {progress && <div className="qd-context-meter" role="status">
      <div aria-hidden>{Array.from({ length: context.levels }, (_, i) => <i key={i} className={i < context.level ? 'lit' : ''} />)}</div>
      Contexto {context.level}/{context.levels}
    </div>}
  </div>
}
