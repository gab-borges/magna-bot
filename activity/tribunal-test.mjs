import assert from 'node:assert/strict'

const VIEWPORTS = [[1280, 800], [840, 480], [640, 360], [390, 844], [320, 568]]

async function assertImageDecoded(page, selector) {
  const img = page.locator(selector).first()
  await img.waitFor({ state: 'attached' })
  await img.evaluate(el => el.decode())
  const width = await img.evaluate(el => el.naturalWidth)
  assert.ok(width > 0, 'Expected decoded image with naturalWidth > 0: ' + selector)
}

// Exercise a player through desktop, compact call windows and both phone orientations.
async function checkLayout(page, scene) {
  const original = page.viewportSize()
  try {
    await page.evaluate(async () => {
      await Promise.all([...document.images].map(img => img.decode()))
      await document.fonts.ready
      await Promise.allSettled(
        document.getAnimations()
          .filter(a => a.effect && a.effect.getTiming().iterations !== Infinity)
          .map(a => a.finished),
      )
    })
    for (const [width, height] of VIEWPORTS) {
      await page.setViewportSize({ width, height })
      const problem = await page.evaluate(async () => {
        await document.fonts.ready
        if (document.documentElement.scrollWidth > innerWidth) {
          return 'horizontal overflow (' + document.documentElement.scrollWidth + ' > ' + innerWidth + ')'
        }
        const controls = document.querySelectorAll(
          'header button, main .primary, main .secondary, .tribunal-secret, .ballot-btn',
        )
        for (const el of controls) {
          const rect = el.getBoundingClientRect()
          if (!rect.width || !rect.height ||
              rect.left < 0 || rect.right > innerWidth ||
              rect.top < 0 || rect.bottom > innerHeight) {
            return 'out-of-bounds control ' + el.className + ' (' + el.textContent.trim().slice(0, 28) + ')'
          }
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
          if (!hit || !el.contains(hit)) {
            return 'inaccessible control ' + el.className + ' (' + el.textContent.trim().slice(0, 28) + ')'
          }
        }
        const lists = document.querySelectorAll(
          '.tribunal-scroll, .tribunal-roster, .tribunal-roster-list, .roster .players, .scoreboard-list, .archive-list, .final-archive',
        )
        for (const list of lists) {
          if (list.clientHeight < 32) {
            return 'crushed list ' + list.className + ' (h=' + list.clientHeight + ')'
          }
          if (list.scrollWidth > list.clientWidth) {
            return 'clipped list ' + list.className + ' (' + list.scrollWidth + ' > ' + list.clientWidth + ')'
          }
        }
        const twist = document.querySelector('.twist-banner')
        if (twist && twist.scrollHeight > twist.clientHeight + 1) {
          return 'crushed twist-banner (' + twist.scrollHeight + ' > ' + twist.clientHeight + ')'
        }
        return null
      })
      const name = 'tribunal-' + scene + '-' + width + 'x' + height
      if (process.env.PREVIEW_DIR) {
        await page.screenshot({ path: process.env.PREVIEW_DIR + '/' + name + '.png', animations: 'disabled' })
      }
      assert.equal(problem, null, name + ': ' + problem)
    }
  } finally {
    await page.setViewportSize(original)
  }
}

export async function testTribunal(host, guest, player) {
  const participants = [host, guest]
  for (const ctx of host.context().browser().contexts()) {
    for (const p of ctx.pages()) {
      if (!p.isClosed() && !participants.includes(p) && p.url().includes('?nome=')) {
        participants.push(p)
      }
    }
  }

  if (!(await host.locator('.game-menu').isVisible())) {
    await host.getByRole('button', { name: 'Trocar jogo' }).click()
  }
  await guest.locator('.game-menu').waitFor()
  await host.getByRole('button', { name: 'Tribunal da WG', exact: true }).click()

  if (participants.length === 2) {
    await host.getByText('Faltam 2 jogadores para começar.').waitFor()
    assert.ok(await host.getByRole('button', { name: 'Iniciar sessão' }).isDisabled())
    participants.push(await player('Caio', 840, 480))
  }
  if (participants.length === 3) {
    await host.getByText('Falta 1 jogador para começar.').waitFor()
    assert.ok(await host.getByRole('button', { name: 'Iniciar sessão' }).isDisabled())
  }

  for (const p of [host, guest]) {
    await assertImageDecoded(p, '.tribunal-art[src="/tribunal-banner.webp"]')
    await assertImageDecoded(p, '.brand-mark img[src="/tribunal-logo.webp"]')
  }

  if (participants.length < 4) {
    participants.push(await player('Dani', 640, 360))
  }
  assert.equal(participants.length, 4)
  await host.getByText('Dani', { exact: true }).waitFor()
  await host.locator('main .primary:enabled').waitFor()

  await checkLayout(host, 'sala')

  await host.getByLabel('casos', { exact: true }).fill('1')
  await host.getByLabel('casos', { exact: true }).blur()
  assert.equal(await host.getByRole('button', { name: 'Ativadas', exact: true }).getAttribute('aria-pressed'), 'true')
  assert.equal(await host.getByRole('button', { name: 'Oficial', exact: true }).getAttribute('aria-pressed'), 'true')
  await host.getByRole('button', { name: 'Iniciar sessão' }).click()

  for (const p of participants) {
    await p.locator('.tribunal-board').waitFor()
    await p.getByText('Leitura dos autos', { exact: true }).waitFor()
    // Preparation has no countdown clock even when timed mode is Oficial.
    assert.equal(await p.locator('header [role="timer"]').count(), 0)
    await p.getByText('Sem limite de tempo', { exact: true }).waitFor()
    await p.locator('.cast-role-badge').waitFor()
    await p.locator('.autos-charge strong').waitFor()
  }

  // Test the courtroom audio popover controls & track switcher in the header cleanly.
  const audioBtn = host.locator('header .audio-btn')
  await audioBtn.click()
  await host.locator('.audio-popover').waitFor()
  const trackLabel = host.locator('.audio-popover .audio-track-copy strong')
  const firstTrack = (await trackLabel.innerText()).trim()
  assert.ok(firstTrack.length > 0, 'Expected active track title in audio popover')
  await host.locator('.audio-popover').getByRole('button', { name: 'Trocar música' }).click()
  const secondTrack = (await trackLabel.innerText()).trim()
  assert.notEqual(secondTrack, firstTrack, 'Expected Trocar música to advance to another track')
  await host.locator('.audio-popover').getByRole('button', { name: /Música/ }).click()
  await host.locator('.audio-popover').getByRole('button', { name: /Música/ }).click()
  await audioBtn.click()
  assert.equal(await host.locator('.audio-popover').count(), 0)

  const mainPages = []
  const juryPages = []
  for (const p of participants) {
    if (await p.locator('.tribunal-secret.dossier').isVisible()) {
      mainPages.push(p)
    } else {
      juryPages.push(p)
    }
  }
  assert.equal(mainPages.length, 3, 'Expected 3 main roles with sealed secret dossiers')
  assert.equal(juryPages.length, 1, 'Expected 1 juror with Guia do Jurado card')

  const juror = juryPages[0]
  await juror.locator('.tribunal-secret.jury-card').waitFor()
  await assertImageDecoded(juror, '.my-role-art img[src="/tribunal-role-jury.webp"]')

  const roleArt = {
    prosecutor: '/tribunal-role-prosecutor.webp',
    defendant: '/tribunal-role-defendant.webp',
    defense: '/tribunal-role-defense.webp',
  }
  const byRole = {}
  for (const p of mainPages) {
    await assertImageDecoded(p, '.tribunal-secret .dossier-bg[src="/tribunal-dossier.webp"]')
    await p.getByText('Ver minha carta').click()
    await p.locator('.tribunal-secret.is-open .secret-body').waitFor()
    const cls = (await p.locator('.tribunal-secret.dossier').getAttribute('class')) ?? ''
    const role = ['prosecutor', 'defendant', 'defense'].find(r => cls.split(/\s+/).includes(r))
    assert.ok(role, 'Expected main role class on secret dossier: ' + cls)
    assert.equal(byRole[role], undefined, 'Duplicate role assigned: ' + role)
    byRole[role] = p
    await assertImageDecoded(p, `.my-role-art img[src="${roleArt[role]}"]`)
    // Clicking a local mission checkbox marks it done without closing the open dossier.
    const firstCheck = p.locator('.tribunal-secret.is-open .secret-check').first()
    await firstCheck.click()
    assert.ok(await p.locator('.tribunal-secret.is-open .secret-check.is-checked').first().isVisible())
    if (role === 'prosecutor') {
      assert.equal(await p.locator('.tribunal-secret .secret-item').count(), 2)
    } else if (role === 'defendant') {
      assert.ok((await p.locator('.tribunal-secret .secret-text').innerText()).trim().length > 0)
    } else if (role === 'defense') {
      assert.ok((await p.locator('.tribunal-secret .secret-text').innerText()).trim().length > 0)
      assert.ok((await p.locator('.tribunal-secret .secret-phrase').innerText()).trim().length > 0)
      // Verify explicit Ocultar carta button seals and re-opens cleanly.
      await p.getByRole('button', { name: 'Ocultar carta' }).click()
      await p.locator('.tribunal-secret.is-sealed').waitFor()
      await p.getByText('Ver minha carta').click()
      await p.locator('.tribunal-secret.is-open .secret-body').waitFor()
    }
    await p.getByRole('button', { name: 'Estou pronto' }).click()
  }
  assert.equal(Object.keys(byRole).length, 3)
  await host.getByText('3/3 prontos', { exact: true }).waitFor()

  await checkLayout(host, 'prep')
  const mainSample = byRole.defense === host ? byRole.prosecutor : byRole.defense
  await checkLayout(mainSample, 'prep-carta')

  const initialTitle = (await host.locator('.case-title').innerText()).trim()
  await host.getByRole('button', { name: 'Trocar caso' }).click()
  await host.waitForFunction(
    prev => {
      const el = document.querySelector('.case-title')
      return !!el && el.textContent.trim() !== '' && el.textContent.trim() !== prev
    },
    initialTitle,
  )
  const swappedTitle = (await host.locator('.case-title').innerText()).trim()
  assert.notEqual(swappedTitle, initialTitle)
  await host.getByText('0/3 prontos', { exact: true }).waitFor()

  // Advance through every trial stage to verdict_vote.
  await host.getByRole('button', { name: 'Abrir audiência' }).click()
  for (const p of participants) {
    await p.getByText('A promotoria abre o caso', { exact: true }).waitFor()
    await p.locator('header [role="timer"]').waitFor()
  }
  assert.match((await host.locator('header [role="timer"]').innerText()).trim(), /^01:(2\d|30)$/)
  await assertImageDecoded(host, '.cue-art img[src="/tribunal-role-prosecutor.webp"]')
  await checkLayout(byRole.prosecutor, 'audiencia')
  await byRole.prosecutor.getByRole('button', { name: 'Encerrar fala' }).click()

  for (const p of participants) {
    await p.getByText('O réu depõe', { exact: true }).waitFor()
  }
  await assertImageDecoded(host, '.cue-art img[src="/tribunal-role-defendant.webp"]')
  await byRole.defendant.getByRole('button', { name: 'Encerrar fala' }).click()

  for (const p of participants) {
    await p.getByText('A defesa se vira', { exact: true }).waitFor()
  }
  await assertImageDecoded(host, '.cue-art img[src="/tribunal-role-defense.webp"]')
  await byRole.defense.getByRole('button', { name: 'Ir para o júri' }).click()

  for (const p of participants) {
    await p.getByText('O júri interroga', { exact: true }).waitFor()
  }
  await assertImageDecoded(host, '.cue-art img[src="/tribunal-role-jury.webp"]')
  await host.getByRole('button', { name: 'Abrir envelope' }).click()

  for (const p of participants) {
    await p.getByText('Promotoria responde à novidade', { exact: true }).waitFor()
    await p.locator('.twist-banner').waitFor()
  }
  await assertImageDecoded(host, '.twist-art[src="/tribunal-envelope.webp"]')
  await checkLayout(host, 'reviravolta')
  await byRole.prosecutor.getByRole('button', { name: 'Encerrar fala' }).click()

  for (const p of participants) {
    await p.getByText('Defesa fala por último', { exact: true }).waitFor()
  }
  await byRole.defense.getByRole('button', { name: 'Ir para votação' }).click()

  // Verdict voting with revealed cards and secret ballot on juror page.
  for (const p of participants) {
    await p.getByText('Confira as cartas e dê o veredito', { exact: true }).waitFor()
  }
  for (const cls of [
    '.revealed-card.prosecutor',
    '.revealed-card.defendant',
    '.revealed-card.defense',
    '.revealed-card.twist-note',
  ]) {
    await juror.locator('.revealed-cards ' + cls).waitFor()
  }
  await checkLayout(juror, 'votacao')
  await juror.getByRole('button', { name: 'Culpado' }).click()
  await juror.getByRole('button', { name: 'Confirmar veredito' }).click()

  // Verdict reveal with artwork and Magna's sentence.
  for (const p of participants) {
    await p.getByText('Veredito da Magna', { exact: true }).waitFor()
  }
  await assertImageDecoded(host, '.verdict-art img[src="/tribunal-guilty.webp"]')
  assert.equal((await host.locator('.verdict-stamp').innerText()).trim(), 'CULPADO')
  assert.ok((await host.locator('.magna-sentence p').innerText()).trim().length > 10)
  await checkLayout(host, 'veredito')
  await host.getByRole('button', { name: 'Encerrar sessão' }).click()

  // End of session scoreboard, case archive and return to menu.
  for (const p of participants) {
    await p.getByText('Sessão Encerrada', { exact: true }).waitFor()
  }
  await assertImageDecoded(host, '.tribunal-final-crest[src="/tribunal-logo.webp"]')
  await host.locator('.archive-item').getByText(swappedTitle, { exact: true }).waitFor()
  await checkLayout(host, 'final')
  await host.getByRole('button', { name: 'Voltar ao menu' }).click()
  for (const p of participants) {
    await p.locator('.game-menu').waitFor()
  }
  console.log('OK: four players, private dossiers, case swap, all trial stages, twist, jury ballot, verdict and archive.')
}
