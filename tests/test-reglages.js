// Refus et suppressions expliqués par le serveur (BL-321), adresse d'un
// nouveau marchand (BL-331), rayons conservés avec un marchand (BL-337).
//   node tests/test-reglages.js http://localhost:8099
// Écrit en base : serveur de TEST uniquement.
const B = process.argv[2] || 'http://localhost:8099';
if (!['localhost', '127.0.0.1'].includes(new URL(B).hostname)) { console.error('Serveur local uniquement'); process.exit(2); }
let ko = 0;
const ok = (nom, cond, vu) => { if (!cond) ko++; console.log(cond ? 'OK ' : 'KO ', nom, cond ? '' : JSON.stringify(vu)); };
const api = async (m, u, b) => {
  const r = await fetch(B + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) });
  const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch (_) {}
  return { s: r.status, j, txt: j ? undefined : txt.slice(0, 120) };
};
const T = 'zz' + Date.now() + ' ';
(async () => {
  const menage = [];
  try {
    // Rayons
    const ra = (await api('POST', '/api/rayons', { nom: T + 'A' })).j, rb = (await api('POST', '/api/rayons', { nom: T + 'B' })).j;
    menage.push('/api/rayons/' + ra.id, '/api/rayons/' + rb.id);
    let r = await api('PATCH', '/api/rayons/' + rb.id, { nom: T + 'A' });
    ok('rayon renommé avec un nom pris : 409 et raison', r.s === 409 && r.j.error === 'ce nom existe déjà', r);
    ok('  le nom n\'a pas changé', (await api('GET', '/api/rayons')).j.find(x => x.id === rb.id).nom === T + 'B');
    r = await api('POST', '/api/rayons', { nom: T + 'A' });
    ok('rayon créé en double : 409', r.s === 409, r);
    const lot = { rayons: [{ nom: T + 'P', children: [{ nom: T + 'E' }] }] };
    ok('import de rayons : compte les créations', (await api('POST', '/api/rayons/bulk-import', lot)).j.imported === 2);
    ok('  et 0 la deuxième fois', (await api('POST', '/api/rayons/bulk-import', lot)).j.imported === 0);
    (await api('GET', '/api/rayons')).j.filter(x => [T + 'P', T + 'E'].includes(x.nom)).forEach(x => menage.push('/api/rayons/' + x.id));

    // Marchands
    const url = 'https://exemple.test/s?q={q}';
    let m = (await api('POST', '/api/marchands', { nom: T + 'M', search_url: ' ' + url + ' ' })).j;
    ok('adresse enregistrée dès la création', m.search_url === url, m.search_url);
    const m2 = (await api('POST', '/api/marchands', { nom: T + 'M2' })).j;
    ok('création sans adresse', m2.id && m2.search_url === '', m2.search_url);
    r = await api('PATCH', '/api/marchands/' + m2.id, { search_url: url });
    ok('modification de l\'adresse', r.j.search_url === url);
    await api('POST', `/api/marchands/${m.id}/rayons`, { rayon_id: ra.id });
    const avant = (await api('GET', '/api/rayons')).j.length;
    for (const x of [m, m2]) ok('marchand supprimé', (await api('DELETE', '/api/marchands/' + x.id)).s === 204);
    ok('  tous les rayons sont conservés', (await api('GET', '/api/rayons')).j.length === avant);

    // Ingrédients
    const ing = async n => { const i = (await api('POST', '/api/ingredients', { nom: T + n })).j; menage.push('/api/ingredients/' + i.id); return i; };
    const i1 = await ing('persil'), i2 = await ing('cumin'), i3 = await ing('sumac');
    r = await api('PATCH', '/api/ingredients/' + i2.id, { nom: i1.nom });
    ok('ingrédient renommé avec un nom pris : 409 et raison', r.s === 409 && r.j.error === 'ce nom existe déjà', r);
    const rec = [];
    for (const n of [1, 2]) rec.push((await api('POST', '/api/recettes', { nom: T + 'R' + n, ingredients: [{ nom: i1.nom, qty: 1 }], etapes: [] })).j);
    menage.unshift(...rec.map(x => '/api/recettes/' + x.id));
    r = await api('DELETE', '/api/ingredients/' + i1.id);
    ok('ingrédient de 2 recettes : 409 et raison', r.s === 409 && r.j.error === 'utilisé dans 2 recettes', r);
    ok('  il existe toujours', (await api('GET', '/api/ingredients')).j.some(x => x.id === i1.id));
    const p = (await api('POST', '/api/produits', { nom: T + 'Prod', ingredient_id: i2.id })).j;
    r = await api('DELETE', '/api/ingredients/' + i2.id);
    ok('ingrédient lié à un produit : 409 et raison', r.s === 409 && r.j.error === 'lié à 1 produit', r);
    await api('PATCH', '/api/ingredients/' + i2.id, { parent_id: i3.id });
    const c1 = (await api('POST', '/api/courses/items', { n: i3.nom, m: '1', ingredientId: i3.id })).j;
    const c2 = (await api('POST', '/api/courses/items', { n: T + 'Prod', m: '1', produitId: p.id })).j;
    menage.unshift('/api/courses/items/' + c1.id, '/api/courses/items/' + c2.id);
    r = await api('DELETE', '/api/ingredients/' + i3.id);
    ok('ingrédient cité seulement par les courses : supprimé', r.s === 204, r);
    ok('  son sous-ingrédient remonte', (await api('GET', '/api/ingredients')).j.find(x => x.id === i2.id).parent_id === null);

    // Produit cité par la liste de courses
    r = await api('DELETE', '/api/produits/' + p.id);
    ok('produit cité par les courses : supprimé', r.s === 200 && r.j.ok, r);
    const cl = (await api('GET', '/api/courses')).j, items = cl.items || cl;
    ok('  les articles de courses restent, avec leur nom', [c1, c2].every(c => items.some(x => String(x.id) === String(c.id) && x.n)), items.length);
  } finally { for (const u of menage) await api('DELETE', u); }
  console.log(ko ? `${ko} échec(s)` : 'Tout est bon');
  process.exit(ko ? 1 : 0);
})();
