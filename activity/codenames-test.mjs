import assert from 'node:assert/strict'

const VIEWPORTS = [[1280, 800], [840, 480], [640, 360], [390, 844], [320, 568]]

// Every control and every card must be visible and clickable, and every word must fit its card.
async function checkLayout(page, scene) {
  const original = page.viewportSize()
  try {
    await page.evaluate(async () => {
      await Promise.all([...document.images].map(img => img.decode()))
      await document.fonts.ready
      await Promise.allSettled(document.getAnimations()
        .filter(a => a.effect && a.effect.getTiming().iterations !== Infinity).map(a => a.finished))
    })
    for (const [width, height] of VIEWPORTS) {
      await page.setViewportSize({ width, height })
      const problem = await page.evaluate(async () => {
        await document.fonts.ready
        if (document.documentElement.scrollWidth > innerWidth) return 'horizontal overflow'
        const label = el => el.className + ' (' + el.textContent.trim().slice(0, 28) + ')'
        const controls = document.querySelectorAll(
          'header button, main .primary, main .secondary, main .cn-join, .cn-clue-form input, .cn-card')
        for (const el of controls) {
          const rect = el.getBoundingClientRect()
          if (!rect.width || !rect.height || rect.left < 0 || rect.right > innerWidth ||
              rect.top < 0 || rect.bottom > innerHeight) return 'out-of-bounds control ' + label(el)
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
          if (!hit || !el.contains(hit)) return 'inaccessible control ' + label(el)
        }
        for (const card of document.querySelectorAll('.cn-card')) {
          const word = card.querySelector('.cn-word').getBoundingClientRect()
          if (word.width > card.clientWidth || word.height > card.clientHeight) return 'word overflows ' + label(card)
        }
        for (const list of document.querySelectorAll('.cn-column .players, .cn-side, .cn-history')) {
          if (list.clientHeight < 32) return 'crushed list ' + list.className
          if (list.scrollWidth > list.clientWidth) return 'clipped list ' + list.className
        }
        return null
      })
      const name = 'codenames-' + scene + '-' + width + 'x' + height
      if (process.env.PREVIEW_DIR) {
        await page.screenshot({ path: process.env.PREVIEW_DIR + '/' + name + '.png', animations: 'disabled' })
      }
      assert.equal(problem, null, name + ': ' + problem)
    }
  } finally {
    await page.setViewportSize(original)
  }
}

const card = (page, word) => page.locator('.cn-card').filter({
  has: page.locator('.cn-word', { hasText: new RegExp('^' + word + '$') }),
})
const count = (page, selector, n) => page.waitForFunction(
  ([selector, n]) => document.querySelectorAll(selector).length === n, [selector, n])

async function roleOf(page) {
  await page.locator('.cn-round').waitFor()
  return {
    page,
    role: (await page.locator('.cn-role span').first().textContent()).trim(),
    team: (await page.locator('.cn-role .cn-chip').textContent()).trim(),
  }
}

export async function testCodenames(host, guest, player) {
  const participants = [host, guest]
  for (const context of host.context().browser().contexts()) {
    for (const p of context.pages()) {
      if (!p.isClosed() && !participants.includes(p) && p.url().includes('?nome=')) participants.push(p)
    }
  }
  if (!(await host.locator('.game-menu').isVisible())) {
    await host.getByRole('button', { name: 'Trocar jogo' }).click()
  }
  await guest.locator('.game-menu').waitFor()
  await host.getByRole('button', { name: 'Codenames', exact: true }).click()
  await guest.getByRole('heading', { name: 'Codenames' }).waitFor()
  for (const p of [host, guest]) {
    await p.locator('.cn-art[src="/conexoes-banner.webp"]').evaluate(img => img.decode())
    await p.locator('.brand-mark[src="/conexoes-mark.webp"]').evaluate(img => img.decode())
  }
  // Verify header audio popover and track switch work cleanly in Codenames.
  await host.getByRole('button', { name: /Controles de áudio|Áudio mudo/ }).click()
  const audioDialog = host.getByRole('dialog', { name: 'Controles de áudio' })
  await audioDialog.waitFor()
  const initialTrack = await audioDialog.locator('.audio-track-meta strong').textContent()
  await audioDialog.getByRole('button', { name: 'Próxima faixa' }).click()
  await host.waitForFunction((prev) => {
    const el = document.querySelector('.audio-popover .audio-track-meta strong')
    return el && el.textContent !== prev
  }, initialTrack)
  await host.keyboard.press('Escape')
  await audioDialog.waitFor({ state: 'hidden' })
  for (const name of ['Caio', 'Dani'].slice(participants.length - 2)) {
    participants.push(await player(name, name === 'Caio' ? 840 : 640, name === 'Caio' ? 480 : 360))
  }
  assert.equal(participants.length, 4)
  // Teams are chosen freely: two people on each side.
  for (const [i, p] of participants.entries()) {
    const team = i % 2 ? 'Azul' : 'Vermelho'
    const name = new URL(p.url()).searchParams.get('nome')
    await p.getByRole('region', { name: 'Time ' + team }).getByRole('button', { name: 'Entrar' }).click()
    await host.getByRole('region', { name: 'Time ' + team }).getByText(name, { exact: true }).waitFor()
  }
  // Each setting waits for the echo, since a change sends both values.
  // Verify untimed mode ("Sem tempo") then switch to "Com calma" for timed layout check.
  await host.getByRole('button', { name: 'Sem tempo', exact: true }).click()
  await guest.getByText('Sem limite de tempo: avança quando os dois times concluírem.').waitFor({ state: 'attached' })
  await host.getByRole('button', { name: 'Com calma', exact: true }).click()
  await guest.getByText('Pista 1min30 · interceptação 30s · debate 2min').waitFor({ state: 'attached' })
  await host.getByLabel('rodadas', { exact: true }).fill('1')
  await host.getByLabel('rodadas', { exact: true }).blur()
  await guest.waitForFunction(() => document.querySelector('input[aria-label="rodadas"]').value === '1')
  await checkLayout(host, 'sala')
  await host.getByText('Iniciar partida').click()

  // Only each captain sees the three targets of their own team.
  const seats = await Promise.all(participants.map(roleOf))
  const find = (team, role) => seats.find(s => s.team === team && s.role === role).page
  const red = { captain: find('Vermelho', 'Capitão'), speaker: find('Vermelho', 'Porta-voz') }
  const blue = { captain: find('Azul', 'Capitão'), speaker: find('Azul', 'Porta-voz') }
  const board = await host.locator('.cn-word').allTextContents()
  assert.equal(new Set(board).size, 16)
  red.targets = await red.captain.locator('.cn-card.target .cn-word').allTextContents()
  blue.targets = await blue.captain.locator('.cn-card.target .cn-word').allTextContents()
  assert.equal(red.targets.length, 3)
  assert.equal(new Set([...red.targets, ...blue.targets]).size, 6)
  for (const p of [red.speaker, blue.speaker]) assert.equal(await p.locator('.cn-card.target').count(), 0)
  // Only the captains see the black card, and it is never a target.
  const black = await red.captain.locator('.cn-card.black .cn-word').textContent()
  assert.equal(await blue.captain.locator('.cn-card.black .cn-word').textContent(), black)
  for (const p of [red.speaker, blue.speaker]) assert.equal(await p.locator('.cn-card.black').count(), 0)
  const decoys = board.filter(word => word !== black && !red.targets.includes(word) && !blue.targets.includes(word))
  // Verify custom role portrait artwork decodes cleanly on desktop host & guest.
  await host.locator('.cn-role-art').evaluate(img => img.decode())
  await red.captain.locator('.cn-focus-box .cn-words b').first().waitFor({ state: 'attached' })

  // Clues stay sealed until both captains send them.
  const input = red.captain.getByLabel('Sua pista')
  await input.fill(board[0])
  await red.captain.getByText('está no tabuleiro').waitFor()
  assert.ok(await red.captain.getByRole('button', { name: /Enviar pista/ }).isDisabled())
  await input.fill('Galáxia')
  await checkLayout(red.captain, 'pista')
  await red.captain.getByRole('button', { name: /Enviar pista/ }).click()
  await red.captain.getByRole('heading', { name: 'Pista enviada' }).waitFor()
  await blue.speaker.locator('.cn-clue-card.cn-red').getByText('Pista enviada').waitFor({ state: 'attached' })
  assert.equal(await blue.speaker.getByText('Galáxia').count(), 0)
  // Blue's clue is for two words only, so its spokesperson can confirm at most two.
  await blue.captain.getByLabel('Sua pista').fill('Oceano')
  await blue.captain.getByRole('button', { name: 'Para 2 palavras' }).click()
  await blue.captain.getByLabel('Sua pista').press('Enter')

  // Silent interception: rival's clue card is spotlighted; red bets on a blue target, blue on a decoy.
  for (const p of participants) await p.locator('.cn-clue-card.cn-blue .cn-clue', { hasText: 'Oceano' }).waitFor()
  await red.speaker.locator('.cn-clue-card.cn-blue.target-clue').waitFor()
  await red.speaker.locator('.cn-focus-box .cn-focus-clue', { hasText: 'Oceano' }).waitFor({ state: 'attached' })
  assert.equal((await red.speaker.locator('.cn-clue-card.cn-blue .cn-clue-count').textContent()).trim(), '2')
  await card(red.speaker, blue.targets[0]).click()
  await red.speaker.locator('.cn-card.aimed').waitFor()
  await red.captain.locator('.cn-card.aimed').waitFor()
  assert.equal(await blue.captain.locator('.cn-card.aimed').count(), 0)
  await checkLayout(red.speaker, 'interceptacao')
  await red.speaker.getByRole('button', { name: /Travar interceptação/ }).click()
  await card(blue.speaker, decoys[0]).click()
  await blue.speaker.getByRole('button', { name: /Travar interceptação/ }).click()

  // Debate: the spokesperson's picks reach only their team and survive a reload.
  await red.speaker.getByRole('heading', { name: 'Registre os palpites' }).waitFor()
  for (const word of red.targets.slice(0, 2)) await card(red.speaker, word).click()
  await count(red.captain, '.cn-card.picked', 2)
  assert.equal(await blue.captain.locator('.cn-card.picked').count(), 0)
  await red.speaker.reload()
  await count(red.speaker, '.cn-card.picked', 2)
  await red.speaker.locator('button.cn-card').first().waitFor()
  await card(red.speaker, red.targets[2]).click()
  await count(red.speaker, '.cn-card.picked', 3)
  await checkLayout(red.captain, 'debate')
  await red.speaker.getByRole('button', { name: 'Confirmar palpites (3/3)' }).click()
  await card(blue.speaker, blue.targets[0]).click()
  await card(blue.speaker, decoys[1]).click()
  await count(blue.speaker, '.cn-card.picked', 2)
  assert.ok(await card(blue.speaker, blue.targets[1]).isDisabled())
  await blue.speaker.getByRole('button', { name: 'Confirmar palpites (2/2)' }).click()

  // Reveal: a perfect clue (three of three) and an interception for red, one hit of two for blue.
  for (const p of participants) await count(p, '.cn-card.owned', 6)
  for (const p of participants) await count(p, '.cn-card.black', 1)
  assert.equal((await host.locator('.cn-tally-team.cn-red h3 b').textContent()).trim(), '+5')
  await host.locator('.cn-tally-team.cn-red .cn-tally-perfect').waitFor()
  assert.equal(await host.locator('.cn-tally-team.cn-blue .cn-tally-perfect').count(), 0)
  assert.equal((await host.locator('.cn-tally-team.cn-blue h3 b').textContent()).trim(), '+1')
  // If host drew red.speaker, reloading transferred host to another player; locate the active host cleanly.
  let activeHost = host
  for (const p of participants) {
    if (await p.getByRole('button', { name: /Ver placar final/ }).count()) {
      activeHost = p
      break
    }
  }
  const activeGuest = participants.find(p => p !== activeHost)
  await checkLayout(activeGuest, 'apuracao')
  await activeHost.getByRole('button', { name: /Ver placar final/ }).click()
  for (const p of participants) await p.getByRole('heading', { name: 'Vitória do Vermelho' }).waitFor()
  await activeHost.locator('.final-crest[src="/conexoes-red.webp"]').evaluate(img => img.decode())
  await checkLayout(activeHost, 'final')
  // Verify untimed mode ("Sem tempo") end-to-end on the biggest board before returning to menu.
  await activeHost.getByText('Jogar de novo').click()
  await activeGuest.locator('.cn-lobby').waitFor()
  await activeHost.getByRole('button', { name: 'Sem tempo', exact: true }).click()
  await activeGuest.getByText('Sem limite de tempo: avança quando os dois times concluírem.').waitFor({ state: 'attached' })
  await activeHost.getByRole('group', { name: 'Palavras no tabuleiro' }).getByRole('button', { name: '25' }).click()
  await activeGuest.getByRole('group', { name: 'Palavras no tabuleiro' })
    .getByRole('button', { name: '25', pressed: true }).waitFor()
  await activeHost.getByText('Iniciar partida').click()
  await activeHost.locator('.cn-clock.cn-untimed').waitFor()
  await count(activeHost, '.cn-card', 25)
  await checkLayout(activeHost, 'sem-tempo')
  await activeHost.getByRole('button', { name: 'Encerrar partida' }).click()
  await activeHost.getByRole('button', { name: 'Encerrar', exact: true }).click()
  await activeGuest.locator('.cn-lobby').waitFor()
  await activeHost.getByRole('button', { name: 'Trocar jogo' }).click()
  await activeGuest.locator('.game-menu').waitFor()
  console.log('OK: Codenames teams, balanced deck, clue count, black card, 25-word board, untimed mode, audio controls, rival focus, reload, reveal and final.')
}
