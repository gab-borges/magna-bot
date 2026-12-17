import assert from 'node:assert/strict'

// Exercise the same player through desktop, a compact call and both phone orientations.
async function checkLayout(page, scene) {
  const original = page.viewportSize()
  try {
    await page.evaluate(async () => {
      // A stinger can leave mid-decode; only images still on screen must decode.
      await Promise.all([...document.images].map(img => img.decode().catch(error => { if (img.isConnected) throw error })))
      await document.fonts.ready
      await Promise.all(document.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))
    })
    for (const [width, height] of [[1280, 800], [840, 480], [640, 360], [390, 844], [320, 568]]) {
      await page.setViewportSize({width, height})
      const problem = await page.evaluate(async () => {
        await document.fonts.ready
        if (document.documentElement.scrollWidth > innerWidth) return 'horizontal overflow'
        const controls = document.querySelectorAll('header button, main .primary, main .secondary, .spy-secret')
        for (const el of controls) {
          const rect = el.getBoundingClientRect()
          if (!rect.width || rect.top < 0 || rect.bottom > innerHeight ||
              !el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))) {
            return 'inaccessible control ' + el.className
          }
        }
        const list = document.querySelector('.spy-rows, .roster .players')
        if (list && (list.clientHeight < 32 || list.scrollWidth > list.clientWidth)) return 'clipped list'
        return null
      })
      const name = 'infiltrado-' + scene + '-' + width + 'x' + height
      if (process.env.PREVIEW_DIR) {
        await page.screenshot({ path: process.env.PREVIEW_DIR + '/' + name + '.png', animations: 'disabled' })
      }
      assert.equal(problem, null, name + ': ' + problem)
    }
  } finally {
    await page.setViewportSize(original)
  }
}

export async function testInfiltrado(host, guest, player) {
  await host.getByRole('button', { name: 'Trocar jogo' }).click()
  await guest.locator('.game-menu').waitFor()
  await host.getByRole('button', { name: 'Infiltrado', exact: true }).click()
  await host.getByText('Falta 1 jogador para começar.').waitFor()
  for (const p of [host, guest]) {
    await p.locator('.spy-art[src="/infiltrado-banner.webp"]').evaluate(img => img.decode())
    await p.locator('.brand-mark img[src="/infiltrado-logo.webp"]').evaluate(img => img.decode())
  }
  await host.getByRole('button', { name: 'Opções' }).first().click()
  await host.getByRole('dialog', { name: 'Opções' }).locator('.opt-track strong').waitFor()
  await host.keyboard.press('Escape')
  await host.getByRole('dialog', { name: 'Opções' }).waitFor({ state: 'detached' })
  const third = await player('Caio', 840, 480)
  await checkLayout(host, 'sala')
  await host.getByLabel('rodadas', { exact: true }).fill('1')
  await host.getByLabel('rodadas', { exact: true }).blur()
  await host.getByText('Iniciar partida').click()
  const participants = [host, guest, third]
  for (const p of participants) await p.getByText('Ver minha carta').click()
  const words = await Promise.all(participants.map(p => p.locator('.spy-secret strong').innerText()))
  assert.equal(new Set(words).size, 2)
  await checkLayout(host, 'dicas')
  for (let turn = 1; turn <= 3; turn++) {
    const clue = 'Dica ' + turn + ' de 3'
    for (const p of participants) await p.getByText(clue, {exact: true}).waitFor()
    const speakers = await Promise.all(participants.map(p => p.getByText('Já dei minha dica').isVisible()))
    assert.equal(speakers.filter(Boolean).length, 1)
    await participants[speakers.indexOf(true)].getByText('Já dei minha dica').click()
  }
  await host.getByText('Confirmar voto').waitFor()
  await checkLayout(host, 'voto')
  for (const [i, p] of participants.entries()) {
    await p.locator('.spy-rows button').filter({ hasText: ['Ana', 'Caio', 'Bia'][i] }).click()
    await p.getByText('Confirmar voto').click()
  }
  for (const p of participants) await p.getByText(/Empate! O infiltrado escapou/).waitFor()
  await checkLayout(host, 'resultado')
  await host.getByText('Ver pódio').click()
  await guest.getByText('Placar final').waitFor()
  await host.locator('.final-crest[src="/infiltrado-logo.webp"]').evaluate(img => img.decode())
  await checkLayout(host, 'podio')
  await host.getByText('Jogar de novo').click()
  await host.getByRole('button', { name: 'Trocar jogo' }).click()
  await third.locator('.game-menu').waitFor()
  await host.getByRole('button', { name: 'TimeGuessr', exact: true }).click()
  await third.getByText('Seleção de fotos').waitFor()
  await third.locator('.brand-mark[src="/logo-mark.webp"]').evaluate(img => img.decode())
  console.log('OK: three private cards, spoken clues, secret ballot, tie and return to TimeGuessr.')
}
