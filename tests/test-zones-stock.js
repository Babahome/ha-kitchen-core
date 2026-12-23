// Test des zones de stock (BL-324, BL-329) et de l'ajout d'une unité (BL-322).
//   node tests/test-zones-stock.js http://localhost:8099
// Écrit en base : à lancer sur un serveur de TEST, d'où le refus de toute
// autre adresse que localhost.
const B = process.argv[2] || 'http://localhost:8099';
if (!['localhost', '127.0.0.1'].includes(new URL(B).hostname)) { console.error('Serveur local uniquement'); process.exit(2); }
let ko = 0;
const ok = (nom, cond, vu) => { if (!cond) ko++; console.log(cond ? 'OK ' : 'KO ', nom, cond ? '' : JSON.stringify(vu)); };
const api = async (m, u, b) => { const r = await fetch(B + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) }); return { s: r.status, j: await r.json() }; };
const zones = async () => (await api('GET', '/api/zones-stock')).j;
const zoneDe = async id => (await api('GET', '/api/stocks')).j.find(s => s.produit_id === id);
(async () => {
  const produits = [], creees = [];
  try {
    const a = (await api('POST', '/api/zones-stock', { nom: 'Test A', emoji: '🧪' })).j;
    const b = (await api('POST', '/api/zones-stock', { nom: 'Test B' })).j;
    const c = (await api('POST', '/api/zones-stock', { nom: 'Test C' })).j;
    creees.push(a.id, b.id, c.id);
    for (const z of ['Test A', 'Test A', 'Test B']) produits.push((await api('POST', '/api/produits', { nom: 'Produit ' + z, zone: z })).j.id);
    const [p1, p2, p3] = produits;

    const aj = await api('POST', `/api/stocks/${p1}/ajouter`, { packs: 1 });
    ok('ajouter { packs: 1 } donne 1 unité', aj.j.packs_pleins === 1, aj);

    let r = await api('PATCH', `/api/zones-stock/${a.id}`, { nom: ' Test A2 ' });
    ok('renommage accepté, nom nettoyé', r.s === 200 && r.j.nom === 'Test A2', r);
    ok('les produits suivent', (await zoneDe(p1)).zone === 'Test A2' && (await zoneDe(p2)).zone === 'Test A2');
    ok('les autres zones ne bougent pas', (await zoneDe(p3)).zone === 'Test B');
    r = await api('PATCH', `/api/zones-stock/${a.id}`, { nom: 'Test B' });
    ok('nom déjà pris : 409', r.s === 409, r);
    ok('  et rien n\'a bougé (tout ou rien)', (await zoneDe(p1)).zone === 'Test A2' && (await zones()).some(z => z.nom === 'Test A2'));
    r = await api('PATCH', `/api/zones-stock/${a.id}`, { nom: '  ' });
    ok('nom vide : 400', r.s === 400, r);
    r = await api('PATCH', `/api/zones-stock/${a.id}`, { emoji: '🧫' });
    ok('changer l\'emoji ne touche pas les produits', r.s === 200 && (await zoneDe(p1)).zone === 'Test A2', r);
    r = await api('PATCH', '/api/zones-stock/99999999', { nom: 'X' });
    ok('zone inconnue : 404', r.s === 404, r);

    r = await api('DELETE', `/api/zones-stock/${a.id}`);
    ok('zone occupée : suppression refusée', r.s === 409, r);

    await api('POST', `/api/stocks/${p3}/ajouter`, { zone: 'Test A2' });
    const avant = await zones(), z = avant.find(x => x.id === b.id);
    r = await api('DELETE', `/api/zones-stock/${b.id}`);
    ok('zone vide : supprimée', r.s === 200 && !(await zones()).some(x => x.id === b.id), r);
    r = await api('POST', '/api/zones-stock', { id: z.id, nom: z.nom, emoji: z.emoji, ordre: z.ordre });
    ok('annuler : liste identique, même place', JSON.stringify(await zones()) === JSON.stringify(avant), await zones());

    await api('POST', `/api/stocks/${p3}/ajouter`, { zone: 'Test disparue' });
    await api('POST', `/api/stocks/${p2}/ajouter`, { zone: 'À définir' });
    const o = (await api('GET', '/api/zones-stock/orphelines')).j;
    ok('zone absente de la liste signalée', o.some(x => x.nom === 'Test disparue' && x.n === 1), o);
    ok('« À définir » n\'est pas signalée', !o.some(x => x.nom === 'À définir'), o);
    ok('le signalement ne déplace rien', (await zoneDe(p3)).zone === 'Test disparue');
  } finally {
    for (const id of produits) await api('DELETE', `/api/produits/${id}`);
    for (const id of creees) await api('DELETE', `/api/zones-stock/${id}`);
  }
  console.log(ko ? `${ko} échec(s)` : 'Tout est bon');
  process.exit(ko ? 1 : 0);
})();
