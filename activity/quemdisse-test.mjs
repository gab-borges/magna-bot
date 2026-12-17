import assert from 'node:assert/strict'

const VIEWPORTS = [[1280, 800], [840, 480], [640, 360], [390, 844], [320, 568]]
const QUOTE = 'eu até ia responder o cara mas ele escreveu “agente” junto. aí pra mim acabou a discussão'
const REPLY = 'eu gostaria de voltar pra parte da conversa em que eu tinha razão'
const SECOND = 'dessa vez eu desinstalei de verdade. se me virem online podem me expulsar da guilda'

// Every control must be reachable: visible after scrolling its panel or the page, and not covered.
async function checkLayout(page, scene) {
  const original = page.viewportSize()
  try {
    await page.evaluate(async () => {
      // A stinger can leave mid-decode; only images still on screen must decode.
      await Promise.all([...document.images].map(img => img.decode().catch(error => { if (img.isConnected) throw error })))
      await document.fonts.ready
      await Promise.allSettled(document.getAnimations()
        .filter(a => a.effect && a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))
    })
    for (const [width, height] of VIEWPORTS) {
      await page.setViewportSize({ width, height })
      const problem = await page.evaluate(async () => {
        await document.fonts.ready
        if (document.documentElement.scrollWidth > innerWidth) return 'horizontal overflow'
        const label = el => el.className + ' (' + el.textContent.trim().slice(0, 28) + ')'
        const scope = document.querySelector('dialog[open]') ?? document
        const controls = scope.querySelectorAll(scope === document
          ? 'header button, main .primary, main .secondary, main .qd-option, main .qd-veto, main .qd-reactions button, main .icon-btn'
          : 'button, textarea, input, select')
        for (const el of controls) {
          el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
          const rect = el.getBoundingClientRect()
          // Scrolling snaps to whole pixels, so a control lined up with an edge can overhang it by a fraction.
          if (!rect.width || !rect.height || rect.left < -1 || rect.right > innerWidth + 1 ||
              rect.top < -1 || rect.bottom > innerHeight + 1) return 'unreachable control ' + label(el)
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
          if (!hit || !el.contains(hit)) return 'covered control ' + label(el)
        }
        for (const text of scope.querySelectorAll('.qd-quote, .qd-line p, .qd-row, .qd-option, .qd-award')) {
          if (text.scrollWidth > text.clientWidth + 1) return 'text overflows ' + label(text)
        }
        for (const panel of document.querySelectorAll('.qd-stage, .qd-side, .qd-list ul, .roster .players')) {
          if (panel.clientHeight < 32) return 'crushed panel ' + panel.className
        }
        const dialog = document.querySelector('dialog[open]')
        if (dialog) {
          const box = dialog.getBoundingClientRect()
          if (box.top < -1 || box.bottom > innerHeight + 1 || box.left < -1 || box.right > innerWidth + 1) return 'dialog outside the window'
        }
        window.scrollTo(0, 0)
        return null
      })
      const name = 'quem-' + scene + '-' + width + 'x' + height
      if (process.env.PREVIEW_DIR) {
        await page.screenshot({ path: process.env.PREVIEW_DIR + '/' + name + '.png', animations: 'disabled' })
      }
      assert.equal(problem, null, name + ': ' + problem)
    }
  } finally {
    await page.setViewportSize(original)
  }
}

const option = (page, name) => page.locator('.qd-options').getByRole('button', { name, exact: true })

// An earlier game may have handed the room to someone else. Everyone can vote in the menu,
// but only the host is asked to pick the game.
async function findHost(pages) {
  for (let tries = 0; tries < 50; tries++) {
    const hosts = []
    for (const p of pages) if (await p.locator('.menu-prompt').getByText('Escolha um jogo', { exact: true }).count()) hosts.push(p)
    if (hosts.length === 1) return hosts[0]
    await pages[0].waitForTimeout(100)
  }
  throw new Error('Expected exactly one host in the game menu')
}

export async function testQuemDisse(firstHost, firstGuest, player) {
  const participants = [firstHost, firstGuest]
  for (const context of firstHost.context().browser().contexts()) {
    for (const p of context.pages()) {
      if (!p.isClosed() && !participants.includes(p) && p.url().includes('?nome=')) participants.push(p)
    }
  }
  if (!(await firstGuest.locator('.game-menu').isVisible())) {
    await firstHost.getByRole('button', { name: 'Trocar jogo' }).click()
  }
  for (const name of ['Caio', 'Dani'].slice(participants.length - 2)) {
    participants.push(await player(name, name === 'Caio' ? 840 : 640, name === 'Caio' ? 480 : 360))
  }
  assert.equal(participants.length, 4)
  for (const p of participants) await p.locator('.game-menu').waitFor()
  const host = await findHost(participants)
  await host.getByRole('button', { name: 'Quem disse isso?', exact: true }).click()
  const byName = {}
  for (const p of participants) {
    byName[new URL(p.url()).searchParams.get('nome')] = p
    await p.locator('.qd-lobby').waitFor()
  }
  const { Bia: bia, Ana: ana, Caio: caio, Dani: dani } = byName
  for (const p of [bia, ana]) {
    await p.locator('.qd-art[src="/quem-banner.webp"]').evaluate(img => img.decode())
    await p.locator('.brand-mark[src="/quem-mark.webp"]').evaluate(img => img.decode())
  }
  await bia.getByRole('button', { name: 'Opções' }).first().click()
  await bia.getByRole('dialog', { name: 'Opções' }).locator('.opt-track strong').waitFor()
  await bia.keyboard.press('Escape')
  await bia.locator('.qd-deck-status', { hasText: 'Nenhuma carta pronta' }).waitFor()
  assert.ok(await host.getByRole('button', { name: /Iniciar partida/ }).isDisabled())

  // A card that only quotes its sender goes straight into the deck after the preview.
  await bia.getByRole('button', { name: 'Indicar uma pérola' }).click()
  let form = bia.locator('dialog[open]')
  await form.getByLabel('A frase').fill(QUOTE)
  await form.getByLabel('Pista').fill('Começou com um pedido de revisão de currículo')
  await form.getByRole('button', { name: 'Adicionar fala' }).click()
  await form.getByLabel('Fala 1', { exact: true }).fill(REPLY)
  await form.getByLabel('Quanto tempo depois?').fill('8 segundos depois')
  await checkLayout(bia, 'carta')
  await form.getByRole('button', { name: 'Ver prévia' }).click()
  await form.locator('.qd-preview .qd-line', { hasText: REPLY }).waitFor()
  assert.equal(await form.locator('.qd-preview .qd-message').first().locator('strong').textContent(), 'Alguém da WG')
  await form.getByText('A carta só cita você').waitFor()
  await form.getByRole('button', { name: 'Pôr no baralho' }).click()
  await bia.locator('.qd-list .qd-row', { hasText: QUOTE.slice(0, 20) }).getByText('No baralho').waitFor()

  // Quoting someone else waits for their approval, and only the quoted see the card.
  await caio.getByRole('button', { name: 'Indicar uma pérola' }).click()
  form = caio.locator('dialog[open]')
  await form.getByLabel('A frase').fill(SECOND)
  await form.getByRole('button', { name: 'Adicionar fala' }).click()
  await form.getByLabel('Quem escreveu a fala 1').selectOption({ label: 'Dani' })
  await form.getByLabel('Fala 1', { exact: true }).fill('quem foi o engraçadinho que me tirou da guilda')
  await form.getByRole('button', { name: 'Ver prévia' }).click()
  await form.getByText('Dani precisa aprovar').waitFor()
  await form.getByRole('button', { name: 'Pôr no baralho' }).click()
  await caio.locator('.qd-row', { hasText: SECOND.slice(0, 20) }).getByText('Aguardando Dani').waitFor()
  assert.equal(await ana.getByText(SECOND.slice(0, 20)).count(), 0)
  await dani.getByRole('button', { name: 'Ver e decidir' }).click()
  await dani.locator('dialog[open] .qd-preview').getByText(SECOND).first().waitFor()
  await dani.locator('dialog[open]').getByRole('button', { name: 'Aprovar' }).click()
  await bia.locator('.qd-deck-status', { hasText: '2 cartas prontas' }).waitFor()
  await checkLayout(ana, 'sala')

  const watcher = participants.find(p => p !== host)
  await host.getByRole('button', { name: 'Com calma', exact: true }).click()
  for (const p of [host, watcher]) await p.getByText('45s pra responder.', { exact: false }).waitFor({ state: 'attached' })
  assert.equal(await host.getByRole('button', { name: 'Sem tempo', exact: true }).count(), 0)
  await host.getByLabel('rodadas', { exact: true }).fill('2')
  await host.getByLabel('rodadas', { exact: true }).blur()
  await watcher.waitForFunction(() => document.querySelector('input[aria-label="rodadas"]').value === '2')
  await host.getByRole('button', { name: /Iniciar partida/ }).click()

  // The card with more people in the dark opens. Its sender knows the answer and only watches.
  for (const p of participants) await p.locator('.qd-round .qd-quote', { hasText: QUOTE }).waitFor()
  assert.equal(await ana.locator('.qd-message .qd-message-head strong').textContent(), 'Alguém da WG')
  assert.equal(await ana.locator('.qd-story').count(), 0)
  assert.match(await bia.locator('.qd-role').textContent(), /Já sabe/)
  assert.match(await ana.locator('.qd-role').textContent(), /Investigador/)
  assert.equal(await bia.locator('.qd-options button').count(), 0)
  await checkLayout(ana, 'palpite')
  // One answer each: the button becomes the chosen name.
  const mark = async (p, name) => {
    await option(p, name).click()
    await p.locator('.qd-option.mine', { hasText: name }).waitFor()
    assert.equal(await p.locator('.qd-options button').count(), 0)
  }

  // A private hint, then a right answer that is worth less for it.
  await ana.getByRole('button', { name: /Pedir pista/ }).click()
  await ana.locator('.qd-hint-box', { hasText: 'currículo' }).waitFor()
  assert.equal(await caio.locator('.qd-hint-box').count(), 0)
  await mark(ana, 'Bia')
  // A reload keeps the answer. Reload one that is not the host, so the room keeps its host.
  const reloaded = [dani, caio].find(p => p !== host)
  const last = reloaded === dani ? caio : dani
  await mark(reloaded, 'Ana')
  await reloaded.reload()
  await reloaded.locator('.qd-option.mine', { hasText: 'Ana' }).waitFor()
  await reloaded.getByRole('heading', { name: 'Palpite enviado' }).waitFor()
  await checkLayout(reloaded, 'respondido')
  // The last answer ends the guess at once.
  await mark(last, 'Ana')

  // Reveal: the votes, then the author, then the talk with the rest of the story and no clock.
  const skip = host.getByRole('button', { name: /Pular/ })
  await skip.waitFor()
  assert.equal(await ana.locator('.qd-story').count(), 0)
  await skip.click()
  for (const p of participants) await p.locator('.qd-story .qd-line', { hasText: REPLY }).waitFor()
  await ana.locator('.qd-message.revealed .qd-message-head strong', { hasText: 'Bia' }).waitFor()
  await ana.getByRole('heading', { name: 'Resenha' }).waitFor()
  await ana.getByText('Sabiam a resposta: Bia.').waitFor()
  await ana.locator('.qd-gap', { hasText: '8 segundos depois' }).waitFor()
  for (const p of [ana, caio]) await p.getByRole('button', { name: 'Pérola' }).click()
  await checkLayout(dani, 'historia')
  await host.getByRole('button', { name: /Ver pontos/ }).click()
  await ana.getByRole('heading', { name: 'Pontos da rodada' }).waitFor()
  const tally = ana.locator('.qd-tally')
  // Right with the hint: up to 100 for the speed, minus 20.
  const mine = await tally.locator('li', { hasText: 'Você' }).textContent()
  const earned = Number(mine.match(/\+(\d+)/)[1])
  assert.ok(earned >= 30 && earned <= 80, mine)
  assert.match(mine, /pista/)
  assert.match(await tally.locator('li', { hasText: 'Caio' }).textContent(), /0/)
  await checkLayout(bia, 'pontos')
  await host.getByRole('button', { name: /Próxima rodada/ }).click()

  // Anyone can pull a card. Without a spare card the round is dropped and the match ends.
  for (const p of [ana, caio]) await p.locator('.qd-round .qd-quote', { hasText: SECOND }).waitFor()
  assert.match(await caio.locator('.qd-role').textContent(), /Já sabe/)
  await ana.getByRole('button', { name: 'Retirar esta carta' }).click()
  await ana.locator('dialog[open]').getByRole('button', { name: 'Retirar carta' }).click()
  for (const p of participants) await p.locator('.qd-final').waitFor()
  await ana.locator('.qd-ranking li.first', { hasText: 'Você' }).getByText(earned + '%').waitFor()
  await ana.locator('.qd-award.pearl', { hasText: 'agente' }).waitFor()
  await ana.locator('.qd-award', { hasText: 'Inocente mais acusado' }).getByText('Você').waitFor()
  await ana.locator('.qd-award', { hasText: 'Gatilho mais rápido' }).getByText('Você').waitFor()
  await bia.locator('.final-crest[src="/quem-logo.webp"]').evaluate(img => img.decode())
  await checkLayout(bia, 'final')

  // Back in the lobby, the pulled card shows up as withdrawn for its sender only.
  await host.getByText('Jogar de novo').click()
  await caio.locator('.qd-row.qd-card-withdrawn', { hasText: SECOND.slice(0, 20) }).getByText('Retirada durante uma partida').waitFor()
  await bia.locator('.qd-deck-status', { hasText: 'Nenhuma carta pronta' }).waitFor()
  await host.getByRole('button', { name: 'Trocar jogo' }).click()
  await watcher.locator('.game-menu').waitFor()
  console.log('OK: Quem disse isso? deck, approval, secret author, one timed answer, hint, reveal, talk, pulled card and final.')
}
