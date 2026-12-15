import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  Check, ChevronRight, Clock3, Crown, Eye, EyeOff, FileText, Gavel,
  LayoutGrid, LockKeyhole, MailOpen, Mic, Music, RotateCcw, Scale, ScrollText,
  Shield, Shuffle, SkipForward, Sparkles, Users, Volume2, VolumeX, Vote,
} from 'lucide-react'
import Avatar from './Avatar'
import {
  getAudioSettings, updateAudioSettings, subscribeAudioSettings,
  getCurrentTrack, subscribeCurrentTrack, nextCourtTrack,
  unlockAudio, setCourtMusic, playCourtSfx, playCourtVoice, stopCourtAudio,
  type AudioSettings, type CourtMusicMood, type CourtTrackInfo,
} from './tribunalAudio'
import { PhaseStinger, burstFromElement, emitBurst, emitConfetti, emitShockwave } from './GameFx'
import type { StingerSpec } from './GameFx'
import type {
  AppProps, Player, State, TribunalCards, TribunalRole, TribunalSecret,
  TribunalStage, TribunalVerdict,
} from './types'

export function tribunalPlayerLimit(players: Player[]) {
  const n = players.filter(p => p.online).length
  if (n < 4) {
    const missing = 4 - n
    return missing === 1
      ? 'Falta 1 jogador para começar.'
      : `Faltam ${missing} jogadores para começar.`
  }
  return n > 12 ? 'A sala comporta até 12 jogadores no Tribunal da WG.' : ''
}

export function tribunalStageLabel(phase: State['phase'], stage: TribunalStage | null) {
  if (phase === 'verdict_vote') return 'Votação'
  if (phase === 'reveal') return 'Veredito'
  switch (stage) {
    case 'prep': return 'Preparo'
    case 'prosecution': return 'Promotoria'
    case 'defendant': return 'Réu'
    case 'defense': return 'Defesa'
    case 'interrogation': return 'Júri'
    case 'twist_prosecution':
    case 'twist_defense':
      return 'Reviravolta'
    default:
      return 'Audiência'
  }
}

const winsLabel = (n: number) => n + (n === 1 ? ' vitória' : ' vitórias')

function shortName(name: string) {
  const first = name.trim().split(/\s+/)[0] || name
  return first.length > 11 ? first.slice(0, 10) + '…' : first
}

function roleTitle(role: TribunalRole) {
  switch (role) {
    case 'prosecutor': return 'Promotor'
    case 'defendant': return 'Réu'
    case 'defense': return 'Advogado de Defesa'
    case 'jury': return 'Jurado'
    case 'spectator': return 'Espectador'
  }
}

function roleArt(role: TribunalRole): string | null {
  switch (role) {
    case 'prosecutor': return '/tribunal-role-prosecutor.webp'
    case 'defendant': return '/tribunal-role-defendant.webp'
    case 'defense': return '/tribunal-role-defense.webp'
    case 'jury': return '/tribunal-role-jury.webp'
    default: return null
  }
}

function stageArt(stage: TribunalStage | null): string | null {
  switch (stage) {
    case 'prosecution':
    case 'twist_prosecution':
      return '/tribunal-role-prosecutor.webp'
    case 'defendant':
      return '/tribunal-role-defendant.webp'
    case 'defense':
    case 'twist_defense':
      return '/tribunal-role-defense.webp'
    case 'interrogation':
      return '/tribunal-role-jury.webp'
    default:
      return null
  }
}

function formatVerdictTally(verdict: TribunalVerdict) {
  if (verdict.tie) {
    return `Absolvido por empate (${verdict.guilty} a ${verdict.innocent})`
  }
  if (verdict.convicted) {
    return `Culpado por ${verdict.guilty} ${verdict.guilty === 1 ? 'voto' : 'votos'} a ${verdict.innocent}`
  }
  return `Inocente por ${verdict.innocent} ${verdict.innocent === 1 ? 'voto' : 'votos'} a ${verdict.guilty}`
}

function stageStepIndex(stage: TribunalStage | null) {
  switch (stage) {
    case 'prep': return 0
    case 'prosecution': return 1
    case 'defendant': return 2
    case 'defense': return 3
    case 'interrogation': return 4
    case 'twist_prosecution':
    case 'twist_defense':
      return 5
    default:
      return 6
  }
}

function courtMusicMood(phase: State['phase'], stage: TribunalStage | null): CourtMusicMood {
  if (phase === 'lobby') return 'lobby'
  if (phase === 'trial') {
    if (stage === 'prep') return 'prep'
    if (stage === 'prosecution') return 'prosecution'
    if (stage === 'defendant') return 'defendant'
    if (stage === 'defense') return 'defense'
    if (stage === 'interrogation') return 'interrogation'
    if (stage === 'twist_prosecution' || stage === 'twist_defense') return 'twist'
  }
  if (phase === 'verdict_vote') return 'deliberation'
  return 'off'
}

export function TribunalAudioSync({ state }: { state: State }) {
  const phase = state.phase
  const stage = state.tribunal?.stage ?? null
  const roundId = state.roundId
  const roundNum = state.round
  const caseId = state.tribunal?.case?.id ?? ''
  const convicted = state.tribunal?.verdict?.convicted
  const defendantId = state.tribunal?.roles?.defendant
  const defendantName = defendantId ? state.players.find(p => p.id === defendantId)?.name ?? null : null

  // Track swaps within the same round still pick a fresh opening track, while
  // consecutive rounds rotate cleanly 0 -> 1 -> 2 -> 3 without back-to-back repeats.
  const swapRef = useRef<{ round: number; caseId: string; swaps: number }>({
    round: 0,
    caseId: '',
    swaps: 0,
  })
  if (roundNum !== swapRef.current.round) {
    swapRef.current = { round: roundNum, caseId, swaps: 0 }
  } else if (caseId && swapRef.current.caseId && caseId !== swapRef.current.caseId) {
    swapRef.current = { round: roundNum, caseId, swaps: swapRef.current.swaps + 1 }
  } else if (caseId && !swapRef.current.caseId) {
    swapRef.current.caseId = caseId
  }
  const trackVariant = phase === 'lobby' ? 0 : Math.max(0, roundNum - 1) + swapRef.current.swaps

  useEffect(() => {
    const unlock = () => unlockAudio()
    window.addEventListener('pointerdown', unlock, { passive: true })
    window.addEventListener('keydown', unlock, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      stopCourtAudio()
    }
  }, [])

  useEffect(() => {
    setCourtMusic(courtMusicMood(phase, stage), trackVariant)
  }, [phase, stage, trackVariant])

  const prevRef = useRef<{ phase: State['phase']; stage: TribunalStage | null; roundId: string } | null>(null)
  useEffect(() => {
    const prev = prevRef.current
    prevRef.current = { phase, stage, roundId }
    if (!prev) return
    if (prev.phase === phase && prev.stage === stage && prev.roundId === roundId) return

    if (phase === 'trial') {
      if (stage === 'prep') {
        playCourtVoice('prep')
      } else if (stage === 'prosecution') {
        playCourtSfx('gavel')
        playCourtVoice('open')
      } else if (stage === 'defendant') {
        playCourtSfx('gavel')
        playCourtVoice('defendant', defendantName)
      } else if (stage === 'defense') {
        playCourtSfx('gavel')
        playCourtVoice('defense')
      } else if (stage === 'interrogation') {
        playCourtSfx('gavel')
        playCourtVoice('jury')
      } else if (stage === 'twist_prosecution') {
        playCourtSfx('twist_sting')
        playCourtVoice('twist')
      }
    } else if (phase === 'verdict_vote' && prev.phase !== 'verdict_vote') {
      playCourtSfx('gavel')
      playCourtVoice('vote')
    } else if (phase === 'reveal' && prev.phase !== 'reveal' && convicted !== undefined) {
      playCourtSfx(convicted ? 'verdict_guilty' : 'verdict_innocent')
      playCourtVoice(convicted ? 'guilty' : 'innocent')
    } else if (phase === 'final' && prev.phase !== 'final') {
      playCourtVoice('final')
    }
  }, [phase, stage, roundId, convicted, defendantName])

  return null
}

export function TribunalAudioControl() {
  const [settings, setSettings] = useState<AudioSettings>(() => getAudioSettings())
  const [track, setTrack] = useState<CourtTrackInfo | null>(() => getCurrentTrack())
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => subscribeAudioSettings(setSettings), [])
  useEffect(() => subscribeCurrentTrack(setTrack), [])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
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
      title="Áudio da audiência"
      onClick={() => {
        unlockAudio()
        setOpen(v => !v)
      }}
    >
      {isMuted ? <VolumeX /> : <Volume2 />}
      <span>Som</span>
    </button>

    {open && (
      <div className="audio-popover" role="dialog" aria-label="Controles de áudio">
        <div className="audio-pop-head">
          <strong>Áudio do Tribunal</strong>
          <button
            type="button"
            className={'audio-master-pill' + (settings.enabled ? ' is-on' : '')}
            aria-pressed={settings.enabled}
            onClick={() => {
              unlockAudio()
              updateAudioSettings({ enabled: !settings.enabled })
            }}
          >
            {settings.enabled ? <><Volume2 /> Ligado</> : <><VolumeX /> Mudo</>}
          </button>
        </div>

        <div className="audio-toggles">
          <button
            type="button"
            className="audio-toggle-row"
            aria-pressed={settings.enabled && settings.music}
            onClick={() => {
              unlockAudio()
              if (!settings.enabled) {
                updateAudioSettings({ enabled: true, music: true })
              } else {
                updateAudioSettings({ music: !settings.music })
              }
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
              unlockAudio()
              if (!settings.enabled) {
                updateAudioSettings({ enabled: true, sfx: true })
              } else {
                updateAudioSettings({ sfx: !settings.sfx })
              }
            }}
          >
            <span><Sparkles /> Efeitos</span>
            <b className={'audio-state' + (settings.enabled && settings.sfx ? ' is-on' : '')}>
              {settings.enabled && settings.sfx ? 'ON' : 'OFF'}
            </b>
          </button>

          <button
            type="button"
            className="audio-toggle-row court-voice-toggle"
            aria-pressed={settings.enabled && settings.voice}
            onClick={() => {
              unlockAudio()
              if (!settings.enabled) {
                updateAudioSettings({ enabled: true, voice: true })
              } else {
                updateAudioSettings({ voice: !settings.voice })
              }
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
            min={0}
            max={100}
            value={volPercent}
            aria-label="Volume do áudio"
            style={{ '--vol': volPercent + '%' } as CSSProperties}
            onChange={e => {
              unlockAudio()
              const nextVol = Number(e.target.value) / 100
              updateAudioSettings({
                volume: nextVol,
                ...(nextVol > 0 && !settings.enabled ? { enabled: true } : {}),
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
                title="Trocar faixa"
                aria-label="Trocar música"
                onClick={() => {
                  unlockAudio()
                  if (!settings.enabled || !settings.music) {
                    updateAudioSettings({ enabled: true, music: true })
                  }
                  nextCourtTrack()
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

export function TribunalHero() {
  return <section className="hero tribunal-hero">
    <div className="hero-copy">
      <div className="overline">Sala de espera</div>
      <h1>Tribunal <span>da WG</span></h1>
      <p>O réu já fez a merda. Agora convença seus amigos de que a família ainda devia agradecer.</p>
      <div className="hero-eras">4 a 12 jogadores <i>·</i> 3 papéis + júri</div>
    </div>
    <img className="tribunal-art" src="/tribunal-banner.webp" alt="" />
  </section>
}

export function TribunalInstructions() {
  return <section className="instructions">
    <div><Scale /><p><b>Regra de ouro: defender o indefensável</b>
      Os fatos do processo são verdadeiros. Não vale dizer que foi sonho ou prova falsa: invente a melhor justificativa e sustente a sua tese até o fim.</p></div>
    <div><Users /><p><b>Preparo sem tempo e quatro papéis</b>
      O preparo inicial não tem cronômetro: leia os autos e abra sua carta secreta com calma. Promotor apresenta 2 provas, Réu confessa um segredo, Defesa sustenta uma tese absurda com frase obrigatória, e o restante vira júri.</p></div>
    <div><MailOpen /><p><b>Ritmo de call e reviravolta</b>
      No modo Oficial, as falas têm de 1m a 1m30s e o júri tem 2m para interrogar na call. Com reviravoltas ativadas, o Magna abre uma prova surpresa com 45s de réplica para promotoria e defesa.</p></div>
    <div><Gavel /><p><b>Voto secreto e veredito</b>
      As cartas são reveladas e só os jurados votam em Culpado ou Inocente. Em caso de empate, o réu é absolvido. Promotor pontua na condenação; réu e defesa pontuam na absolvição.</p></div>
  </section>
}

function PersonalRoleBanner({
  role,
  defendantName,
  defendantRole,
  compact,
}: {
  role: TribunalRole
  defendantName: string
  defendantRole?: string
  compact?: boolean
}) {
  const art = roleArt(role)
  const info = (() => {
    switch (role) {
      case 'prosecutor':
        return {
          title: 'VOCÊ É O PROMOTOR',
          chip: '1º a falar',
          goal: `Sua meta: condenar ${defendantName} usando suas 2 provas.`,
        }
      case 'defendant':
        return {
          title: 'VOCÊ É O RÉU',
          chip: '2º a falar',
          goal: defendantRole
            ? `Você interpreta: ${defendantRole}. Assuma o que fez e improvise!`
            : 'Assuma o que fez e improvise a melhor desculpa!',
        }
      case 'defense':
        return {
          title: 'VOCÊ É A DEFESA',
          chip: '3º a falar',
          goal: `Sua meta: absolver ${defendantName} defendendo sua tese absurda.`,
        }
      case 'jury':
        return {
          title: 'VOCÊ É JURADO',
          chip: 'Interroga e vota',
          goal: `Ouça todos, aperte ${defendantName} no interrogatório e vote no veredito.`,
        }
      case 'spectator':
        return {
          title: 'ESPECTADOR',
          chip: 'Próximo caso',
          goal: 'Assista ao julgamento. Você entra no sorteio do próximo processo.',
        }
    }
  })()

  return <div className={'my-role-banner ' + role + (compact ? ' is-compact' : '')}>
    {art ? (
      <div className="my-role-art">
        <img src={art} alt="" />
      </div>
    ) : (
      <div className="my-role-icon" aria-hidden="true"><Eye /></div>
    )}
    <div className="my-role-copy">
      <div className="my-role-top">
        <strong className="my-role-title">{info.title}</strong>
        <span className={'role-order-chip ' + role}>{info.chip}</span>
      </div>
      <p className="my-role-goal">{info.goal}</p>
    </div>
  </div>
}

function SecretDossier({
  secret,
  caseKey,
  stage,
  prosecutorName,
  defendantName,
  defenseName,
}: {
  secret?: TribunalSecret
  caseKey: string
  stage: TribunalStage | null
  prosecutorName: string
  defendantName: string
  defenseName: string
}) {
  const [open, setOpen] = useState(false)
  const [checked, setChecked] = useState<Record<string, boolean>>({})

  useEffect(() => {
    setChecked({})
  }, [caseKey])

  if (!secret) return null

  const toggleCheck = (key: string) =>
    setChecked(prev => ({ ...prev, [key]: !prev[key] }))

  if (secret.role === 'jury') {
    const juryGuide = (() => {
      switch (stage) {
        case 'prep':
          return {
            kicker: 'Enquanto se preparam',
            tip: `Leia os autos do caso e já pense em 1 pergunta difícil para apertar ${defendantName} na hora do interrogatório.`,
          }
        case 'prosecution':
          return {
            kicker: 'De olho na promotoria',
            tip: `Acompanhe as 2 provas que ${prosecutorName} apresentar e note onde a acusação pode apertar o réu.`,
          }
        case 'defendant':
          return {
            kicker: 'Atenção ao depoimento',
            tip: `Ouça ${defendantName} com cuidado: todo réu tem um detalhe comprometedor que precisa confessar!`,
          }
        case 'defense':
          return {
            kicker: 'Foco na defesa',
            tip: `Veja como ${defenseName} tenta defender o indefensável e tente pescar a frase estranha encaixada na fala.`,
          }
        case 'interrogation':
          return {
            kicker: 'Sua hora de interrogar!',
            tip: `Puxe perguntas diretas na call para ${defendantName}, ${prosecutorName} ou ${defenseName} e teste contradições.`,
          }
        case 'twist_prosecution':
          return {
            kicker: 'Prova surpresa na mesa',
            tip: `Avalie se ${prosecutorName} usa bem a bomba do Magna para virar ou selar o caso.`,
          }
        case 'twist_defense':
          return {
            kicker: 'Última fala antes do voto',
            tip: `Veja se ${defenseName} consegue contornar a reviravolta antes de você dar o veredito secreto.`,
          }
        default:
          return {
            kicker: 'Seu papel na audiência',
            tip: 'Ouça todos, interrogue na call e julgue quem convenceu melhor.',
          }
      }
    })()

    return <div className="tribunal-secret static jury-card">
      <img className="jury-guide-art" src="/tribunal-role-jury.webp" alt="" aria-hidden="true" />
      <div className="secret-head">
        <span className="role-pill jury"><Scale /> Guia do Jurado</span>
        <span className="secret-meta">Sem carta secreta</span>
      </div>
      <div className="jury-guide-body">
        <div className="jury-guide-copy">
          <small className="secret-kicker">{juryGuide.kicker}</small>
          <p className="secret-guidance">{juryGuide.tip}</p>
        </div>
      </div>
    </div>
  }

  if (secret.role === 'spectator') {
    return <div className="tribunal-secret static spectator-card">
      <div className="secret-head">
        <span className="role-pill spectator"><Eye /> Espectador</span>
      </div>
      <p className="secret-guidance">Espectador - você entra no sorteio do próximo processo.</p>
    </div>
  }

  if (!open) {
    return <button
      type="button"
      className={'tribunal-secret dossier ' + secret.role + ' is-sealed' + (stage === 'prep' ? ' pulse-prep' : '')}
      aria-expanded={false}
      onClick={() => {
        unlockAudio()
        playCourtSfx('paper')
        setOpen(true)
      }}
    >
      <img className="dossier-bg" src="/tribunal-dossier.webp" alt="" aria-hidden="true" />
      <span className="secret-head">
        <span className={'role-pill ' + secret.role}>
          {secret.role === 'prosecutor' ? <Gavel /> : secret.role === 'defendant' ? <FileText /> : <Shield />}
          {roleTitle(secret.role)}
        </span>
        <span className="secret-meta"><LockKeyhole /> Só você vê</span>
      </span>
      <span className="secret-sealed">
        <strong>Abrir minha carta secreta</strong>
        <small>Toque para revelar sua missão sigilosa</small>
      </span>
      <span className="secret-toggle">
        <Eye /> Ver minha carta
      </span>
    </button>
  }

  return <div className={'tribunal-secret dossier ' + secret.role + ' is-open'}>
    <div className="secret-head">
      <span className="secret-meta"><LockKeyhole /> Só você vê</span>
      <button
        type="button"
        className="secret-hide-btn"
        onClick={() => {
          unlockAudio()
          playCourtSfx('paper')
          setOpen(false)
        }}
      >
        <EyeOff /> Ocultar carta
      </button>
    </div>

    <div className="secret-body">
      {secret.role === 'prosecutor' && <>
        <small className="secret-kicker">Marque cada prova conforme usar na fala</small>
        <div className="secret-list">
          {secret.evidence.map((item, i) => {
            const k = 'ev-' + i
            const done = !!checked[k]
            return <label className={'secret-item secret-check' + (done ? ' is-checked' : '')} key={k}>
              <input type="checkbox" checked={done} onChange={() => toggleCheck(k)} />
              <span className="check-box" aria-hidden="true">{done && <Check />}</span>
              <span className="check-content">
                <span className="check-label">PROVA {i + 1}</span>
                <span className="check-copy">{item}</span>
              </span>
            </label>
          })}
        </div>
      </>}

      {secret.role === 'defendant' && <>
        <label className={'secret-check' + (checked.confession ? ' is-checked' : '')}>
          <input type="checkbox" checked={!!checked.confession} onChange={() => toggleCheck('confession')} />
          <span className="check-box" aria-hidden="true">{checked.confession && <Check />}</span>
          <span className="check-content">
            <span className="check-label">CONFISSÃO OBRIGATÓRIA</span>
            <span className="secret-text">{secret.confession}</span>
          </span>
        </label>
        <p className="secret-reminder">Não negue os fatos dos autos - improvise a desculpa!</p>
      </>}

      {secret.role === 'defense' && <>
        <label className={'secret-check' + (checked.thesis ? ' is-checked' : '')}>
          <input type="checkbox" checked={!!checked.thesis} onChange={() => toggleCheck('thesis')} />
          <span className="check-box" aria-hidden="true">{checked.thesis && <Check />}</span>
          <span className="check-content">
            <span className="check-label">TESE OBRIGATÓRIA</span>
            <span className="secret-text">{secret.thesis}</span>
          </span>
        </label>
        <label className={'secret-check is-phrase' + (checked.phrase ? ' is-checked' : '')}>
          <input type="checkbox" checked={!!checked.phrase} onChange={() => toggleCheck('phrase')} />
          <span className="check-box" aria-hidden="true">{checked.phrase && <Check />}</span>
          <span className="check-content">
            <span className="check-label">FRASE OBRIGATÓRIA</span>
            <span className="secret-phrase">“{secret.phrase}”</span>
          </span>
        </label>
        <p className="secret-reminder">Você só descobre o segredo de {defendantName} no depoimento!</p>
      </>}
    </div>
  </div>
}

function RevealedCardsGrid({
  cards,
  roles,
  nameOf,
  twist,
}: {
  cards: TribunalCards
  roles?: { prosecutor: string; defendant: string; defense: string }
  nameOf: (id?: string) => string
  twist?: string | null
}) {
  return <div className="revealed-cards">
    <div className="revealed-card prosecutor">
      <div className="revealed-head">
        <span className="role-pill prosecutor"><Gavel /> Promotoria</span>
        {roles && <small>{nameOf(roles.prosecutor)}</small>}
      </div>
      <ol>
        {cards.evidence.map((item, i) => <li key={i}>{item}</li>)}
      </ol>
    </div>

    <div className="revealed-card defendant">
      <div className="revealed-head">
        <span className="role-pill defendant"><FileText /> Réu</span>
        {roles && <small>{nameOf(roles.defendant)}</small>}
      </div>
      <p>{cards.confession}</p>
    </div>

    <div className="revealed-card defense">
      <div className="revealed-head">
        <span className="role-pill defense"><Shield /> Defesa</span>
        {roles && <small>{nameOf(roles.defense)}</small>}
      </div>
      <p>{cards.thesis}</p>
      <blockquote className="revealed-phrase">Frase obrigatória: “{cards.phrase}”</blockquote>
    </div>

    {twist && <div className="revealed-card twist-note">
      <div className="revealed-head">
        <span className="role-pill twist"><MailOpen /> Prova anexada aos autos</span>
      </div>
      <p>{twist}</p>
    </div>}
  </div>
}

export function TribunalRound({ state, send, connected }: AppProps) {
  const tribunal = state.tribunal!
  const { me, host, players, phase, roundId } = state
  const isHost = me === host
  const [choice, setChoice] = useState<'guilty' | 'innocent' | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [phase, tribunal.stage, roundId])

  const byId = new Map(players.map(p => [p.id, p]))
  const nameOf = (id?: string | null) => (id && byId.get(id)?.name) || 'Jogador'
  const c = tribunal.case
  const roles = tribunal.roles
  const secret = tribunal.secret
  const stage = tribunal.stage
  const ready = tribunal.ready ?? []
  const voted = tribunal.voted ?? []
  const verdict = tribunal.verdict
  const last = state.round >= tribunal.rounds
  const limit = tribunalPlayerLimit(players)

  const prosecutorName = nameOf(roles?.prosecutor)
  const defendantName = nameOf(roles?.defendant)
  const defenseName = nameOf(roles?.defense)
  const defendantPlayer = roles ? byId.get(roles.defendant) : undefined

  const isMainRole = !!secret && (
    secret.role === 'prosecutor' || secret.role === 'defendant' || secret.role === 'defense'
  )
  const isReady = ready.includes(me)
  const isSpeaker = !!tribunal.speaker && tribunal.speaker === me
  const isYourInterrogation = stage === 'interrogation' && secret?.role === 'jury'
  const isYourTurn = isSpeaker || isYourInterrogation
  const speakerPlayer = tribunal.speaker ? byId.get(tribunal.speaker) : undefined

  const juryIds = roles?.jury ?? []
  const onlineJury = juryIds.filter(id => byId.get(id)?.online)
  const unvotedOnlineJury = onlineJury.filter(id => !voted.includes(id))
  const assignedIds = new Set(roles ? [roles.prosecutor, roles.defendant, roles.defense, ...roles.jury] : [])
  const spectators = players.filter(p => p.online && !assignedIds.has(p.id))

  const stepItems: Array<{ label: string; actor?: string }> = [
    { label: 'Preparo' },
    { label: '1. Promotor', actor: roles ? shortName(prosecutorName) : undefined },
    { label: '2. Réu', actor: roles ? shortName(defendantName) : undefined },
    { label: '3. Defesa', actor: roles ? shortName(defenseName) : undefined },
    { label: '4. Júri', actor: juryIds.length ? `${juryIds.length} ${juryIds.length === 1 ? 'jurado' : 'jurados'}` : undefined },
    ...(tribunal.twists ? [{ label: '5. Envelope', actor: 'Surpresa' }] : []),
  ]
  const currentStep = stageStepIndex(stage)

  const speakerActionLabel =
    stage === 'defense' ? 'Ir para o júri'
    : stage === 'twist_defense' ? 'Ir para votação'
    : 'Encerrar fala'

  const stageTitle = (() => {
    switch (stage) {
      case 'prep': return 'Leitura dos autos'
      case 'prosecution': return 'A promotoria abre o caso'
      case 'defendant': return 'O réu depõe'
      case 'defense': return 'A defesa se vira'
      case 'interrogation': return 'O júri interroga'
      case 'twist_prosecution': return 'Promotoria responde à novidade'
      case 'twist_defense': return 'Defesa fala por último'
      default: return 'Sessão em andamento'
    }
  })()

  const stageSub = (() => {
    switch (stage) {
      case 'prep':
        if (isMainRole) {
          return '1. Leia os autos · 2. Abra sua carta secreta · 3. Clique em Estou pronto'
        }
        if (secret?.role === 'jury') {
          return `Leia o caso com calma e já pense nas perguntas para ${defendantName}.`
        }
        return 'Leia o caso e acompanhe o julgamento na call.'
      case 'prosecution':
        return isSpeaker
          ? `Apresente suas 2 provas na call e convença o júri a condenar ${defendantName}.`
          : `${prosecutorName} está falando na call e abrindo a acusação.`
      case 'defendant':
        return isSpeaker
          ? `Conte sua versão como ${c?.defendantRole || 'réu'}, admita o que fez e encaixe sua confissão.`
          : `${defendantName} está depondo na call. A defesa só descobre a confissão agora!`
      case 'defense':
        return isSpeaker
          ? `Sustente sua tese absurda para absolver ${defendantName} e encaixe a frase obrigatória.`
          : `${defenseName} está falando na call tentando justificar o indefensável.`
      case 'interrogation':
        return isYourInterrogation
          ? `Faça perguntas diretas na call para ${defendantName}, ${prosecutorName} ou ${defenseName}!`
          : 'Qualquer jurado pode fazer perguntas diretas na call. Quem for chamado responde na hora.'
      case 'twist_prosecution':
        return isSpeaker
          ? 'Use a nova prova anexada pelo Magna para reforçar a condenação!'
          : `${prosecutorName} está respondendo à prova surpresa na call.`
      case 'twist_defense':
        return isSpeaker
          ? 'Última palavra antes do voto! Contorne a prova surpresa e feche a defesa.'
          : `${defenseName} está fazendo a réplica final antes da deliberação secreta.`
      default:
        return ''
    }
  })()

  const personalStageTip = (() => {
    if (!secret || isYourTurn || stage === 'prep') return ''
    switch (stage) {
      case 'prosecution':
        if (secret.role === 'defendant') return 'Você fala logo depois! Já prepare como encaixar sua confissão.'
        if (secret.role === 'defense') return `Anote os argumentos de ${prosecutorName} para rebater na sua vez.`
        if (secret.role === 'jury') return 'Preste atenção nas provas e contradições para o interrogatório.'
        return ''
      case 'defendant':
        if (secret.role === 'defense') return `Você fala logo depois! Ouça com atenção o segredo que ${defendantName} confessar.`
        if (secret.role === 'prosecutor') return `Observe onde ${defendantName} escorrega para apertar depois.`
        if (secret.role === 'jury') return `Fique de olho na confissão de ${defendantName} para cobrar no interrogatório.`
        return ''
      case 'defense':
        if (secret.role === 'jury') return `Você interroga logo depois! Já prepare sua pergunta para ${defendantName} ou ${defenseName}.`
        if (secret.role === 'prosecutor') return `Veja como ${defenseName} tenta virar o jogo para cima do júri.`
        if (secret.role === 'defendant') return `Torça para ${defenseName} salvar a sua pele!`
        return ''
      case 'interrogation':
        if (isMainRole) return 'Fique pronto para responder às perguntas do júri sem quebrar o personagem!'
        return ''
      case 'twist_prosecution':
        if (secret.role === 'defense') return 'Você faz a última fala logo depois! Pense rápido em como contornar a novidade.'
        if (secret.role === 'defendant') return 'A promotoria reagiu à bomba - agora é torcer pela réplica da defesa.'
        if (secret.role === 'jury') return 'Veja se essa nova prova muda a sua decisão.'
        return ''
      case 'twist_defense':
        if (secret.role === 'jury') return 'Logo após esta fala as cartas abrem e você vota em segredo!'
        if (secret.role === 'prosecutor') return 'Última palavra da defesa antes da votação secreta do júri.'
        if (secret.role === 'defendant') return `Última chance de ${defenseName} convencer o júri a absolver você!`
        return ''
      default:
        return ''
    }
  })()

  const activeStageArt = stageArt(stage)

  const mainRoster: Array<{ id: string; role: 'prosecutor' | 'defendant' | 'defense'; label: string }> = roles
    ? [
        { id: roles.prosecutor, role: 'prosecutor', label: 'Promotor' },
        { id: roles.defendant, role: 'defendant', label: 'Réu' },
        { id: roles.defense, role: 'defense', label: 'Defesa' },
      ]
    : []

  const caseKey = `${roundId}:${c?.id ?? ''}`

  const stageCue = (
    <div className={'stage-cue' + (isYourTurn ? ' your-turn' : '') + (activeStageArt ? ' has-art' : '')} aria-live="polite">
      {activeStageArt && (
        <div className="cue-art">
          <img src={activeStageArt} alt="" />
        </div>
      )}
      <div className="cue-body">
        <div className="cue-top">
          <div className="cue-heading">
            <span className="cue-overline">{stage === 'prep' ? 'Preparo livre' : 'Agora na call'}</span>
            <h2>{stageTitle}</h2>
          </div>
          <div className="cue-badges">
            {stage === 'prep' && (
              <>
                <span className="untimed-pill"><Clock3 /> Sem limite de tempo</span>
                <span className="ready-pill">{ready.length}/3 prontos</span>
              </>
            )}
            {isSpeaker && (
              <span className="turn-badge is-you"><Mic /> SUA VEZ NA CALL!</span>
            )}
            {isYourInterrogation && (
              <span className="turn-badge is-you"><Scale /> SUA HORA DE INTERROGAR!</span>
            )}
            {speakerPlayer && !isSpeaker && (
              <span className="speaker-chip">
                <Avatar player={speakerPlayer} />
                <strong>{speakerPlayer.name}</strong>
                <Mic />
              </span>
            )}
          </div>
        </div>
        <p className="cue-desc">{stageSub}</p>
        {personalStageTip && <p className="cue-personal-tip">{personalStageTip}</p>}
      </div>
    </div>
  )

  const autosCard = c && (
    <div className="accusation-box autos-card">
      <div className="autos-block">
        <small>Fato comprovado</small>
        <p>{c.accusation}</p>
      </div>
      {c.charge && (
        <div className="autos-charge">
          <small>Acusação formal</small>
          <strong>{c.charge}</strong>
        </div>
      )}
      {stage === 'prep' && (
        <p className="golden-rule-note">
          <Scale /> Regra de ouro: os fatos acima são verdadeiros. Invente qualquer desculpa, mas não negue que aconteceu.
        </p>
      )}
    </div>
  )

  const [shaking, setShaking] = useState(false)

  const stinger: StingerSpec | null = phase === 'reveal' && verdict
    ? {
        id: `${roundId}:verdict:${verdict.convicted ? 'g' : 'i'}`,
        eyebrow: 'Veredito do Magna',
        title: verdict.convicted ? 'Culpado!' : verdict.tie ? 'Absolvido!' : 'Inocente!',
        badge: formatVerdictTally(verdict),
        portrait: verdict.convicted ? '/tribunal-guilty.webp' : '/tribunal-innocent.webp',
        accent: verdict.convicted ? 'crimson' : 'mint',
      }
    : phase === 'verdict_vote'
      ? {
          id: `${roundId}:vote`,
          eyebrow: 'Deliberação',
          title: 'Hora do veredito!',
          badge: 'Voto secreto do júri',
          portrait: '/tribunal-role-jury.webp',
          accent: 'gold',
        }
      : stage === 'twist_prosecution'
        ? {
            id: `${roundId}:twist`,
            eyebrow: 'Reviravolta',
            title: 'Objeção! Nova prova!',
            badge: 'Envelope aberto',
            portrait: '/tribunal-envelope.webp',
            accent: 'crimson',
          }
        : stage === 'prosecution'
          ? {
              id: `${roundId}:prosecution`,
              eyebrow: 'Audiência aberta',
              title: 'Promotoria!',
              badge: prosecutorName,
              portrait: '/tribunal-role-prosecutor.webp',
              accent: 'crimson',
            }
          : stage === 'defendant'
            ? {
                id: `${roundId}:defendant`,
                eyebrow: 'Depoimento',
                title: 'O réu fala!',
                badge: defendantName,
                portrait: '/tribunal-role-defendant.webp',
                accent: 'gold',
              }
            : stage === 'defense'
              ? {
                  id: `${roundId}:defense`,
                  eyebrow: 'Alegação',
                  title: 'Defesa!',
                  badge: defenseName,
                  portrait: '/tribunal-role-defense.webp',
                  accent: 'violet',
                }
              : stage === 'interrogation'
                ? {
                    id: `${roundId}:interrogation`,
                    eyebrow: 'Interrogatório',
                    title: 'Vez do júri!',
                    portrait: '/tribunal-role-jury.webp',
                    accent: 'mint',
                  }
                : null

  const impactKey = phase === 'reveal' && verdict
    ? `${roundId}:verdict`
    : stage === 'twist_prosecution'
      ? `${roundId}:twist`
      : ''
  const prevImpactRef = useRef(impactKey)
  useEffect(() => {
    const prev = prevImpactRef.current
    prevImpactRef.current = impactKey
    if (!impactKey || impactKey === prev) return
    const isGuilty = phase === 'reveal' ? !!verdict?.convicted : true
    emitShockwave({ color: isGuilty ? '#FF7C78' : '#6EE7A8' })
    emitBurst({
      count: phase === 'reveal' ? 48 : 34,
      colors: isGuilty ? ['#FF7C78', '#CB453F', '#FDEAA0'] : ['#6EE7A8', '#FDEAA0', '#FFFFFF'],
      speed: 420,
    })
    setShaking(true)
    const t = window.setTimeout(() => setShaking(false), 380)
    return () => window.clearTimeout(t)
  }, [impactKey, phase, verdict])

  return <main className={'shell tribunal-board' + (shaking ? ' fx-shake' : '')}>
    <PhaseStinger spec={stinger} />
    <section className="tribunal-panel tribunal-stage">
      {c && <div className="dossier-header">
        <div className="dossier-meta">
          <span className="case-number"><ScrollText /> Processo nº {String(c.number).padStart(2, '0')}</span>
          <span className="category-pill">{c.category}</span>
          {phase === 'trial' && isHost && stage !== 'prep' && (
            <button
              type="button"
              className="quiet swap-inline"
              disabled={!connected}
              title="Sortear outro caso"
              onClick={() => send({ type: 'tribunalSwapCase', roundId })}
            >
              <Shuffle /> <span>Trocar caso</span>
            </button>
          )}
        </div>
        <h1 className="case-title">{c.title}</h1>
        {roles && defendantPlayer && (
          <div className="cast-strip">
            <div className="cast-defendant">
              <Avatar player={defendantPlayer} />
              <div className="cast-defendant-copy">
                <span className="cast-kicker">No banco dos réus</span>
                <div className="cast-defendant-line">
                  <strong>{defendantPlayer.name}{roles.defendant === me ? ' (você)' : ''}</strong>
                  {c.defendantRole && (
                    <span className="cast-role-badge">interpreta: {c.defendantRole}</span>
                  )}
                </div>
              </div>
            </div>
            <div className="cast-counsel">
              <span className="cast-mini prosecutor"><b>Promotoria:</b> {prosecutorName}</span>
              <span className="cast-mini defense"><b>Defesa:</b> {defenseName}</span>
            </div>
          </div>
        )}
      </div>}

      <div className="tribunal-scroll" ref={scrollRef}>
        {phase === 'trial' && <>
          <ol className="stage-stepper" aria-label="Etapas do julgamento">
            {stepItems.map((step, i) => (
              <li
                key={step.label}
                className={i < currentStep ? 'done' : i === currentStep ? 'active' : ''}
              >
                <span className="step-label">{step.label}</span>
                {step.actor && <small className="step-actor">{step.actor}</small>}
              </li>
            ))}
          </ol>

          {stage === 'prep' ? (
            <>
              {autosCard}
              {stageCue}
            </>
          ) : (
            <>
              {(stage === 'twist_prosecution' || stage === 'twist_defense') && tribunal.twist && (
                <div className="twist-banner">
                  <img className="twist-art" src="/tribunal-envelope.webp" alt="" aria-hidden="true" />
                  <div className="twist-copy">
                    <span className="twist-tag"><MailOpen /> Prova anexada aos autos</span>
                    <p>{tribunal.twist}</p>
                  </div>
                </div>
              )}
              {stageCue}
              {autosCard}
            </>
          )}
        </>}

        {phase === 'verdict_vote' && <>
          <div className="vote-banner" aria-live="polite">
            <div>
              <span className="vote-kicker"><Vote /> Deliberação do júri</span>
              <h2>Confira as cartas e dê o veredito</h2>
            </div>
            <p>
              {secret?.role === 'jury'
                ? 'Veja quem cumpriu a própria missão e vote em segredo. Em caso de empate, o réu é absolvido.'
                : 'Todas as cartas foram abertas. O júri agora vota em segredo entre Culpado e Inocente.'}
            </p>
          </div>
          {c && <div className="accusation-box autos-card compact">
            <small>Resumo da acusação</small>
            {c.charge && <strong className="compact-charge">{c.charge}</strong>}
            <p>{c.accusation}</p>
          </div>}
          {tribunal.revealedCards && (
            <RevealedCardsGrid
              cards={tribunal.revealedCards}
              roles={roles}
              nameOf={nameOf}
              twist={tribunal.twist}
            />
          )}
        </>}

        {phase === 'reveal' && verdict && <>
          <div className={'verdict-hero ' + (verdict.convicted ? 'guilty' : 'innocent')}>
            <div className="verdict-art">
              <img
                src={verdict.convicted ? '/tribunal-guilty.webp' : '/tribunal-innocent.webp'}
                alt=""
              />
            </div>
            <div className="verdict-summary">
              <span className="verdict-kicker">Veredito do Magna</span>
              <div className={'verdict-stamp ' + (verdict.convicted ? 'guilty' : 'innocent')}>
                {verdict.convicted ? 'CULPADO' : verdict.tie ? 'ABSOLVIDO' : 'INOCENTE'}
              </div>
              <p className="verdict-tally">{formatVerdictTally(verdict)}</p>
            </div>
          </div>

          <blockquote className="magna-sentence">
            <small>Sentença do Magna</small>
            <p>“{verdict.sentence}”</p>
          </blockquote>

          {verdict.winners.length > 0 && <div className="verdict-winners">
            <small>Vencedores do processo</small>
            <div className="winner-chips">
              {verdict.winners.map(id => {
                const p = byId.get(id)
                return <span className="winner-chip" key={id}>
                  {p && <Avatar player={p} />}
                  <strong>{nameOf(id)}</strong>
                  <b>+1 vitória</b>
                </span>
              })}
            </div>
          </div>}

          {tribunal.revealedCards && (
            <details className="revealed-details">
              <summary>Ver cartas reveladas deste processo</summary>
              <RevealedCardsGrid
                cards={tribunal.revealedCards}
                roles={roles}
                nameOf={nameOf}
                twist={tribunal.twist}
              />
            </details>
          )}
        </>}
      </div>

      <div className="tribunal-controls">
        {phase === 'trial' && stage === 'prep' && <>
          {isMainRole && !isHost && (
            <button
              className={'primary' + (isReady ? ' saved' : '')}
              disabled={!connected || isReady}
              onClick={() => {
                unlockAudio()
                playCourtSfx('ready')
                send({ type: 'tribunalReady', roundId })
              }}
            >
              {isReady ? <><Check /> Pronto confirmado</> : <><Check /> Estou pronto</>}
            </button>
          )}
          {isHost && <div className="controls-row">
            <button
              className="primary"
              disabled={!connected}
              onClick={() => {
                unlockAudio()
                send({ type: 'tribunalAdvance', roundId, stage: 'prep' })
              }}
            >
              Abrir audiência <ChevronRight />
            </button>
            <button
              className="secondary"
              disabled={!connected}
              onClick={() => send({ type: 'tribunalSwapCase', roundId })}
            >
              <Shuffle /> Trocar caso
            </button>
            {isMainRole && (
              <button
                className={'secondary' + (isReady ? ' saved' : '')}
                disabled={!connected || isReady}
                onClick={() => {
                  unlockAudio()
                  playCourtSfx('ready')
                  send({ type: 'tribunalReady', roundId })
                }}
              >
                <Check /> {isReady ? 'Pronto' : 'Estou pronto'}
              </button>
            )}
          </div>}
          {!isHost && !isMainRole && (
            <p className="wait">Aguardando {nameOf(host)} abrir a audiência</p>
          )}
        </>}

        {phase === 'trial' && stage && stage !== 'prep' && stage !== 'interrogation' && <>
          {isSpeaker ? (
            <button
              className="primary"
              disabled={!connected}
              onClick={() => send({ type: 'tribunalAdvance', roundId, stage })}
            >
              {speakerActionLabel} <ChevronRight />
            </button>
          ) : isHost ? (
            <button
              className="secondary"
              disabled={!connected}
              onClick={() => send({ type: 'tribunalAdvance', roundId, stage })}
            >
              Avançar etapa <ChevronRight />
            </button>
          ) : (
            <p className="wait">Acompanhe a fala de {nameOf(tribunal.speaker)} na call</p>
          )}
        </>}

        {phase === 'trial' && stage === 'interrogation' && <>
          {isHost ? (
            <button
              className="primary"
              disabled={!connected}
              onClick={() => send({ type: 'tribunalAdvance', roundId, stage: 'interrogation' })}
            >
              {tribunal.twists
                ? <><MailOpen /> Abrir envelope</>
                : <><Vote /> Revelar cartas e votar</>}
              <ChevronRight />
            </button>
          ) : (
            <p className="wait">
              {secret?.role === 'jury'
                ? 'Faça suas perguntas na call. O anfitrião avança quando encerrarem.'
                : 'Responda às perguntas do júri na call.'}
            </p>
          )}
        </>}

        {phase === 'verdict_vote' && <>
          {secret?.role === 'jury' ? (
            tribunal.myVote ? (
              <p className="vote-confirmed">
                <Check /> Voto secreto confirmado: <strong>{tribunal.myVote === 'guilty' ? 'Culpado' : 'Inocente'}</strong>
              </p>
            ) : (
              <div className="ballot-wrap">
                <div className="ballot-choices" role="group" aria-label="Seu veredito">
                  <button
                    type="button"
                    className="ballot-btn guilty"
                    aria-pressed={choice === 'guilty'}
                    onClick={() => setChoice('guilty')}
                  >
                    <Gavel /> Culpado
                  </button>
                  <button
                    type="button"
                    className="ballot-btn innocent"
                    aria-pressed={choice === 'innocent'}
                    onClick={() => setChoice('innocent')}
                  >
                    <Scale /> Inocente
                  </button>
                </div>
                <button
                  className="primary"
                  disabled={!connected || !choice}
                  onClick={e => {
                    if (!choice) return
                    unlockAudio()
                    playCourtSfx('vote')
                    burstFromElement(e.currentTarget, {
                      count: 22,
                      colors: choice === 'guilty' ? ['#FF7C78', '#FDEAA0', '#FFFFFF'] : ['#6EE7A8', '#FDEAA0', '#FFFFFF'],
                    })
                    send({ type: 'tribunalVote', roundId, verdict: choice })
                  }}
                >
                  Confirmar veredito <Vote />
                </button>
              </div>
            )
          ) : (
            <p className="wait">
              Aguardando o júri deliberar e votar em segredo ({voted.length} de {onlineJury.length || juryIds.length})
            </p>
          )}

          {isHost && voted.length >= 1 && unvotedOnlineJury.length > 0 && (
            <button
              className="secondary close-vote-btn"
              disabled={!connected}
              onClick={() => send({ type: 'tribunalCloseVote', roundId })}
            >
              Encerrar votação ({voted.length}/{onlineJury.length})
            </button>
          )}
        </>}

        {phase === 'reveal' && <>
          {isHost ? <>
            {!last && limit && <small className="tribunal-limit">{limit}</small>}
            <button
              className="primary"
              disabled={!connected || (!last && !!limit)}
              onClick={() => send({ type: 'next', roundId })}
            >
              {last ? 'Encerrar sessão' : 'Próximo processo'} <ChevronRight />
            </button>
          </> : (
            <p className="wait">Aguardando {nameOf(host)} continuar</p>
          )}
        </>}
      </div>
    </section>

    <aside className={'tribunal-panel tribunal-bench' + (phase !== 'trial' ? ' compact-bench' : '')}>
      {secret && (
        <PersonalRoleBanner
          role={secret.role}
          defendantName={defendantName}
          defendantRole={c?.defendantRole}
          compact={phase !== 'trial'}
        />
      )}

      {phase === 'trial' && (
        <SecretDossier
          secret={secret}
          caseKey={caseKey}
          stage={stage}
          prosecutorName={prosecutorName}
          defendantName={defendantName}
          defenseName={defenseName}
        />
      )}

      <div className="bench-header">
        <h2>Mesa do Tribunal</h2>
        <span className="count">
          {phase === 'verdict_vote'
            ? `${voted.length} de ${onlineJury.length || juryIds.length} ${voted.length === 1 ? 'voto' : 'votos'}`
            : players.filter(p => p.online).length}
        </span>
      </div>

      <div className="tribunal-roster">
        {mainRoster.map(({ id, role, label }) => {
          const p = byId.get(id)
          if (!p) return null
          const speaking = phase === 'trial' && tribunal.speaker === id
          const won = phase === 'reveal' && !!verdict?.winners.includes(id)
          return <div
            key={id}
            className={'player bench-row' + (speaking ? ' speaking' : '') + (won ? ' won' : '') + (p.online ? '' : ' offline')}
          >
            <Avatar player={p} />
            <div className="bench-identity">
              <strong>{p.name}{id === me && ' (você)'}</strong>
              <div className="bench-tags">
                <span className={'role-tag ' + role}>{label}</span>
                {!p.online && <small>Ausente</small>}
              </div>
            </div>
            <div className="bench-status">
              {phase === 'trial' && stage === 'prep' && (
                ready.includes(id)
                  ? <Check className="status-ok" aria-label="Pronto" />
                  : <Clock3 className="status-wait" aria-label="Lendo carta" />
              )}
              {speaking && <Mic className="status-mic" aria-label="Com a palavra" />}
              {won && <b className="win-plus">+1</b>}
              <small className="bench-score">{winsLabel(p.score)}</small>
            </div>
          </div>
        })}

        {juryIds.length > 0 && <>
          <div className="roster-divider">Júri ({juryIds.length})</div>
          {juryIds.map(id => {
            const p = byId.get(id)
            if (!p) return null
            const hasVoted = voted.includes(id)
            return <div
              key={id}
              className={'player bench-row jury-row' + (phase === 'verdict_vote' && hasVoted ? ' voted' : '') + (p.online ? '' : ' offline')}
            >
              <Avatar player={p} />
              <div className="bench-identity">
                <strong>{p.name}{id === me && ' (você)'}</strong>
                <div className="bench-tags">
                  <span className="role-tag jury">Jurado</span>
                  {!p.online && <small>Ausente</small>}
                </div>
              </div>
              <div className="bench-status">
                {phase === 'verdict_vote' && (
                  hasVoted
                    ? <Check className="status-ok" aria-label="Votou" />
                    : <Clock3 className="status-wait" aria-label="Aguardando voto" />
                )}
                <small className="bench-score">{winsLabel(p.score)}</small>
              </div>
            </div>
          })}
        </>}

        {spectators.length > 0 && (
          <small className="spectators-note">
            Espectadores: {spectators.map(p => p.name).join(', ')}
          </small>
        )}
      </div>
    </aside>
  </main>
}

export function TribunalFinal({ state, send, connected }: AppProps) {
  const tribunal = state.tribunal!
  const { me, host, players } = state
  const isHost = me === host
  const byId = new Map(players.map(p => [p.id, p]))
  const nameOf = (id: string) => byId.get(id)?.name ?? 'Jogador'
  const ordered = [...players].sort((a, b) => b.score - a.score)
  const place = (player: Player) => ordered.findIndex(p => p.score === player.score) + 1

  useEffect(() => {
    emitConfetti({ count: 100 })
  }, [])

  return <main className="shell tribunal-final">
    <div className="tribunal-final-head">
      <img className="final-crest tribunal-final-crest" src="/tribunal-logo.webp" alt="" />
      <div>
        <div className="overline">Fim de sessão</div>
        <h1>Sessão Encerrada</h1>
      </div>
    </div>

    <div className="tribunal-final-grid">
      <section className="tribunal-panel tribunal-scoreboard">
        <h2>Placar de vitórias <span className="count">{ordered.length}</span></h2>
        <div className="scoreboard-list">
          {ordered.map(p => {
            const rankNum = place(p)
            return <div key={p.id} className={'player' + (rankNum === 1 && p.score > 0 ? ' leader' : '')}>
              <span className="rank-num">
                {rankNum === 1 && p.score > 0 ? <Crown /> : `${rankNum}º`}
              </span>
              <Avatar player={p} />
              <strong>{p.name}{p.id === me && ' (você)'}</strong>
              <b>{winsLabel(p.score)}</b>
            </div>
          })}
        </div>
      </section>

      <section className="tribunal-panel tribunal-archive">
        <h2>Arquivo dos Processos <span className="count">{tribunal.history.length}</span></h2>
        <div className="archive-list">
          {tribunal.history.length === 0 ? (
            <p className="wait">Nenhum processo concluído nesta sessão.</p>
          ) : tribunal.history.map(item => (
            <article key={item.caseNumber} className="archive-item">
              <div className="archive-top">
                <span className="case-number">Processo nº {String(item.caseNumber).padStart(2, '0')}</span>
                <span className="category-pill">{item.category}</span>
                <span className={'verdict-pill ' + (item.verdict.convicted ? 'guilty' : 'innocent')}>
                  {item.verdict.convicted ? 'Culpado' : item.verdict.tie ? 'Absolvido' : 'Inocente'}
                  {' · '}
                  {item.verdict.guilty}x{item.verdict.innocent}
                </span>
              </div>
              <h3>{item.title}</h3>
              {item.charge && <p className="archive-charge">{item.charge}</p>}
              <p className="archive-roles">
                Promotoria: <b>{nameOf(item.roles.prosecutor)}</b>
                {' · '}Réu: <b>{nameOf(item.roles.defendant)}</b>
                {item.defendantRole ? ` (${item.defendantRole})` : ''}
                {' · '}Defesa: <b>{nameOf(item.roles.defense)}</b>
              </p>
              <blockquote className="archive-sentence">“{item.verdict.sentence}”</blockquote>
            </article>
          ))}
        </div>
      </section>
    </div>

    <div className="tribunal-final-actions">
      {isHost ? <>
        <button className="primary" disabled={!connected} onClick={() => send({ type: 'rematch' })}>
          <RotateCcw /> Jogar de novo
        </button>
        <button className="secondary" disabled={!connected} onClick={() => send({ type: 'openMenu' })}>
          <LayoutGrid /> Voltar ao menu
        </button>
      </> : (
        <p className="wait">Aguardando {nameOf(host)} iniciar outra sessão</p>
      )}
    </div>
  </main>
}
