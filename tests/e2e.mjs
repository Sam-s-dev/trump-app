// Parcours réel dans un navigateur : node tests/e2e.mjs <dossier build> <dossier captures> <chromium>
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { makeWeb } from '../server/src/web.ts'
import { testServer } from './server.ts'
import { fromPassword, fromRecovery, b64, random, seal } from '../src/lib/crypto.ts'
const [dist, out, exe] = process.argv.slice(2)
const { files } = await import(pathToFileURL(join(dist, '../web.gen.ts')).href)
const site = makeWeb(files, 'https://s3.test')
let siteUp = true
const web = createServer(async (q, r) => {
  if (!siteUp) return q.socket.destroy()
  const chunks = []; for await (const c of q) chunks.push(c)
  const req = new Request('http://x' + q.url, { method: q.method, headers: q.headers, body: chunks.length ? Buffer.concat(chunks) : undefined })
  let x; try { x = q.url.startsWith('/api/') ? await srv.fetch(req.url, { method: q.method, headers: q.headers, body: Buffer.concat(chunks) }) : site(req) } catch { return q.socket.destroy() }
  r.writeHead(x.status, Object.fromEntries(x.headers)).end(Buffer.from(await x.arrayBuffer()))
})
await new Promise((ok) => web.listen(0, '127.0.0.1', ok))
const url = `http://127.0.0.1:${web.address().port}/`
const srv = await testServer({ quota: 1e9 })
const b = await chromium.launch({ executablePath: exe })
const errs = []
async function phone() {
  const c = await b.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, deviceScaleFactor: 2, locale: 'fr-FR' })
  await c.route(/https:\/\/s3\.test\//, async (r) => {
    const q = r.request(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: h })
    let x; try { x = await srv.fetch(q.url(), { method: q.method(), headers: q.headers(), body: q.postDataBuffer() ?? undefined }) } catch { return r.abort('internetdisconnected') }
    await r.fulfill({ status: x.status, headers: h, body: Buffer.from(await x.arrayBuffer()) })
  })
  const p = await c.newPage(); p.setDefaultTimeout(12000)
  p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/40[0-9]/.test(m.text()) && !/DISCONNECTED|ERR_|incorrect|connexion Internet/.test(m.text()) && errs.push(m.text()))
  await p.goto(url)
  const top = () => p.locator('.scr:not([inert])').last()
  const btn = (n, exact = false) => p.getByRole('button', { name: n, exact })
  const shot = (n) => p.waitForTimeout(650).then(() => p.screenshot({ path: `${out}/${n}.png` }))
  const pin = async (s) => { for (const d of s) await p.locator('.pad button', { hasText: d }).last().click() }
  return { c, p, top, btn, shot, pin }
}
const step = (n) => console.log(((performance.now()) / 1000).toFixed(1).padStart(5), n)
const must = (c, m) => { if (!c) throw new Error('ÉCHEC : ' + m) }
let A
try {
  // Compte créé d'avance, comme le fait scripts/compte.ts
  const salt = random(16), mk = random(32), pk = random(32), pw = await fromPassword('initial-1234', salt), rec = await fromRecovery('AAAA')
  const w = async (k, r) => b64(await seal(k, r))
  must((await srv.rpc('register', { email: 'client@test.fr', salt: b64(salt), auth: pw.auth, recAuth: rec.auth, keys: { mkPw: await w(pw.key, mk), pkPw: await w(pw.key, pk), mkRec: await w(rec.key, mk), pkRec: await w(rec.key, pk) } })).token, 'compte')
  const mkpdf = await b.newPage()
  await mkpdf.setContent(Array.from({ length: 160 }, (_, i) => `<section style="break-after:page;font:15px Georgia">${i % 40 === 0 ? `<h1>Chapitre ${i / 40 + 1}</h1>` : ''}<p>Page ${i + 1}. ${'Le présent document récapitule les pièces versées au dossier et les échanges entre les parties. '.repeat(14)}</p></section>`).join(''))
  writeFileSync(`${out}/gros.pdf`, await mkpdf.pdf({ format: 'A4', outline: true, tagged: true, margin: { top: '60px', left: '60px', right: '60px', bottom: '60px' } }))
  await mkpdf.setContent('<body style="margin:0;background:#555"><div style="position:absolute;left:90px;top:70px;width:420px;height:600px;background:#fff;transform:rotate(4deg);font:22px Georgia;padding:30px;box-sizing:border-box">Reçu photographié<br><br>Somme : 120</div>')
  await mkpdf.setViewportSize({ width: 620, height: 760 }); await mkpdf.screenshot({ path: `${out}/photo.png` }); await mkpdf.close()

  A = await phone(); let { p, top, btn, shot, pin } = A
  await shot('01-connexion')
  await p.getByLabel('Adresse e-mail').fill('client@test.fr'); await p.getByLabel('Mot de passe').fill('faux-faux-faux'); await btn('Se connecter').click()
  await p.getByText('E-mail ou mot de passe incorrect.').waitFor()
  await p.getByLabel('Mot de passe').fill('initial-1234'); await btn('Se connecter').click()
  await p.getByText('Votre code secret').waitFor(); await shot('02-code'); await pin('111111'); await p.getByText('trop facile').waitFor(); await p.waitForTimeout(200); await pin('258036'); await p.getByText('deuxième fois').waitFor(); await p.waitForTimeout(200); await pin('258036')
  await p.getByText('Vos dossiers').waitFor(); await shot('03-accueil-vide'); step('connexion et code')
  const add = async (files, title) => {
    await btn('Ajouter un dossier').click()
    const [fc] = await Promise.all([p.waitForEvent('filechooser'), btn('Importer photo').click()]); await fc.setFiles(files)
    await top().locator('.thumb').nth(files.length - 1).waitFor({ timeout: 30000 })
    if (title === 'Photo') { await top().locator('button.pic').first().click(); await shot('05-recadrer'); await btn('Recadrer', true).click(); await top().locator('.thumb').first().waitFor(); await shot('06-recadree') }
    await btn(/^Continuer/).click(); await p.getByLabel('Titre').fill(title); await p.getByLabel('Expéditeur').fill('Étude Lenoir'); await btn('Juridique').click()
    if (title === 'Succession Martin') await shot('04-fiche')
    await btn('Enregistrer le dossier').click(); await p.getByText('Historique').waitFor()
  }
  srv.ctl.online = false
  await add([`${out}/gros.pdf`], 'Succession Martin'); step('ajout PDF 160 pages hors ligne'); await shot('07-dossier')
  await btn('Lire', true).click(); await p.locator('.leaf.under canvas').waitFor(); await p.waitForTimeout(700); await shot('08-livre')
  await btn('Page suivante').click(); await p.waitForTimeout(900); must(await p.getByText('2 / 160').count(), 'tourner la page')
  const st = await p.locator('.stage').boundingBox()
  await p.mouse.move(st.x + 340, st.y + 300); await p.mouse.down(); await p.mouse.move(st.x + 170, st.y + 300, { steps: 6 }); await p.screenshot({ path: `${out}/09-page-tourne.png` }); await p.mouse.move(st.x + 60, st.y + 300, { steps: 4 }); await p.mouse.up(); await p.waitForTimeout(800); must(await p.getByText('3 / 160').count(), 'glisser la page')
  const canv = await p.locator('.leaf canvas').count(); must(canv <= 4, 'pages en mémoire : ' + canv)
  await btn('Ajouter un marque-page').click(); await btn('Annoter').click()
  await p.mouse.move(st.x + 80, st.y + 200); await p.mouse.down(); await p.mouse.move(st.x + 260, st.y + 210, { steps: 8 }); await p.mouse.up()
  await btn('Surligneur').click(); await p.mouse.move(st.x + 70, st.y + 260); await p.mouse.down(); await p.mouse.move(st.x + 300, st.y + 260, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(200)
  must(await p.locator('.leaf.under polyline').count() === 2, 'traits')
  await btn('Post-it').click(); await p.mouse.click(st.x + 200, st.y + 330); await p.getByLabel('Texte du post-it').fill('À vérifier avec le notaire'); await btn('Enregistrer', true).click(); await shot('10-annote'); await btn('Terminé').click()
  await btn('Sommaire').click(); await p.getByText('Chapitre 3').waitFor(); await shot('11-sommaire'); await p.getByText('Chapitre 3').click(); await p.getByText('81 / 160').waitFor(); await p.waitForTimeout(1500)
  await p.mouse.dblclick(st.x + 150, st.y + 200); await shot('12-zoom'); step('livre')
  await btn('Retour').last().click(); await p.getByText('reprise page 81').waitFor()
  await btn('Marquer comme traité').click(); await p.getByText('Où ranger').waitFor(); await shot('13-ranger')
  await p.locator('.sheet').getByRole('button', { name: 'Privé' }).click(); await p.waitForTimeout(500); await pin('258036'); await p.getByText('Rangé dans Privés.').waitFor(); step('traité et rangé en privé')
  await btn('Retour').last().click(); await p.waitForTimeout(600)
  await add([`${out}/photo.png`], 'Photo'); await btn('Marquer comme traité').click(); await p.locator('.sheet').getByRole('button', { name: 'Public' }).click(); await p.getByText('Rangé dans Publics.').waitFor(); await btn('Retour').last().click(); await p.waitForTimeout(600)
  if (existsSync(`${out}/test.docx`)) { await add([`${out}/test.docx`], 'Rapport Word'); await btn('Lire', true).click(); await p.waitForTimeout(1200); await shot('14-word'); console.log('      Word :', await p.locator('.pn').last().textContent()); await btn('Retour').last().click(); await p.waitForTimeout(600); await btn('Retour').last().click(); await p.waitForTimeout(600); step('Word') }
  // Passage en arrière-plan : tout se verrouille
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); Object.defineProperty(document, 'hidden', { value: false, configurable: true }) })
  await btn('Privés').last().click(); await shot('15-prive-verrouille'); must(!(await p.content()).includes('Succession Martin'), 'titre privé visible verrouillé')
  await btn('Recherche', true).last().click(); await p.getByLabel('Rechercher').fill('succession'); await p.getByText('Aucun dossier ne correspond').waitFor(); await p.getByLabel('Rechercher').fill('0001'); await p.getByText('Dossier privé').first().waitFor(); await shot('16-recherche')
  await p.getByLabel('Rechercher').fill('constats faits sur'); await p.locator('.hit').first().waitFor(); must(await p.locator('mark').first().textContent() === 'constats', 'mot trouvé dans le Word'); await shot('16b-recherche-mots')
  await p.getByLabel('Rechercher').fill('"45. Le présent"'); await p.getByText('Page 3').waitFor(); await p.locator('.hit').click(); await p.locator('.pn', { hasText: '3 / 3' }).waitFor(); await p.waitForTimeout(600); await btn('Retour').last().click(); await p.waitForTimeout(600)
  must(!(await p.getByLabel('Rechercher').fill('récapitule').then(() => p.waitForTimeout(500)).then(() => p.locator('.hit').count())), 'texte privé trouvé verrouillé')
  await btn('Effacer', true).click(); await btn('Mois dernier').click(); await p.getByText('Aucun dossier ne correspond').waitFor(); await btn('Ce mois-ci').click(); await p.getByText('3 dossiers').waitFor(); await btn('Plus de critères').click(); await shot('16c-recherche-periode'); step('recherche par mots et période')
  await btn('Privés').last().click(); for (const x of ['000000', '258036']) { await p.waitForTimeout(500); await pin(x); await p.waitForTimeout(1500) }
  await p.getByText('Dossiers privés').first().waitFor(); await p.getByText('Succession Martin').first().waitFor(); await shot('17-prive-ouvert')
  await btn('Recherche', true).last().click(); await p.getByLabel('Rechercher').fill('"Page 137."'); await p.getByText('Page 137', { exact: true }).waitFor({ timeout: 20000 }); await shot('17b-mot-dans-prive'); step('verrouillage')
  srv.ctl.online = true; await btn('Accueil').last().click(); await p.waitForTimeout(500); await shot('18-accueil')
  await btn('Paramètres').click(); await p.waitForTimeout(500); await p.locator('.scr:not([inert]) .row', { hasText: /Hors ligne|sauvegard/ }).first().click(); await p.getByText('Tout est sauvegardé').waitFor({ timeout: 40000 }); await shot('19-parametres')
  await btn('Changer mes identifiants').click(); await p.getByLabel('Adresse e-mail').fill('neuf@test.fr'); await p.getByLabel('Mot de passe actuel').fill('initial-1234'); await p.getByLabel('Nouveau mot de passe').fill('tout-nouveau-99'); await btn('Changer', true).click(); await p.getByText('Identifiants changés.').waitFor(); step('sauvegarde et identifiants changés')
  A = await phone(); ({ p, top, btn, shot, pin } = A)
  await p.getByLabel('Adresse e-mail').fill('neuf@test.fr'); await p.getByLabel('Mot de passe').fill('tout-nouveau-99'); await btn('Se connecter').click()
  await p.getByText('Votre code secret').waitFor(); await pin('147036'); await p.waitForTimeout(300); await pin('147036'); await p.getByText('Vos dossiers').waitFor()
  await p.getByLabel('Tout est sauvegardé').waitFor({ timeout: 30000 }); await btn('Privés').last().click(); await p.waitForTimeout(400); await pin('147036'); await p.getByText('Succession Martin').first().click(); await btn('Lire', true).click(); await p.getByText('81 / 160').waitFor(); await p.waitForTimeout(800); await shot('20-nouveau-telephone'); step('tout est revenu sur le nouveau téléphone')
  // Mode avion total : le site ne répond plus, l'app installée doit s'ouvrir et lire quand même.
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true)); siteUp = false; await p.reload(); await p.getByText('Vos dossiers').waitFor()
  await p.getByText('Rapport Word').click(); await btn('Lire', true).click(); await p.locator('.pn', { hasText: '3 / 3' }).waitFor(); await p.waitForTimeout(700); must(!(await p.locator('.leaf.under .wait').count()), 'lecture sans réseau'); step('app relancée et lue en mode avion')
  siteUp = true
} catch (e) { console.log(e.message.slice(0, 900)); await A?.p.screenshot({ path: `${out}/echec.png` }); process.exitCode = 1 }
{ const m = JSON.parse(readFileSync('public/manifest.webmanifest')); for (const i of m.icons) must(Object.hasOwn(files, i.src), i.src) }
console.log('erreurs console :', errs); if (errs.length) process.exitCode = 1
await b.close(); web.close()
