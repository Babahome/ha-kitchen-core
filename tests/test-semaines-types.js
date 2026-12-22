// Test des semaines types (BL-270).
//   node tests/test-semaines-types.js http://localhost:8099
// Écrit dans le Menu et les recettes : serveur de TEST uniquement. Le script
// refuse toute autre adresse que localhost.
const B = process.argv[2] || 'http://localhost:8099';
if (!['localhost', '127.0.0.1'].includes(new URL(B).hostname)) { console.error('Serveur local uniquement'); process.exit(2); }
let ko = 0;
const ok = (nom, cond, vu) => { if (!cond) ko++; console.log(cond ? 'OK ' : 'KO ', nom, cond ? '' : JSON.stringify(vu)); };
const api = async (m, u, c) => {
  const r = await fetch(B + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: c ? JSON.stringify(c) : undefined });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (_) {}
  return { s: r.status, j };
};
const compte = (d, s) => d.filter(c => c.statut === s).length;
(async () => {
  const L = '2031-03-31', AUJ = '2031-03-01';   // lundi ; la semaine enjambe un changement de mois
  const menus = [], recs = [], sems = [];
  try {
    const r1 = (await api('POST', '/api/recettes', { nom: 'Test Gratin', portions: 4 })).j.id;
    const r2 = (await api('POST', '/api/recettes', { nom: 'Test Gratin dauphinois', portions: 4 })).j.id;
    recs.push(r1, r2);
    ok('nom vide refusé', (await api('POST', '/api/semaines-types', { nom: ' ' })).s === 400);
    const s = (await api('POST', '/api/semaines-types', { nom: 'Test Rapide' })).j; sems.push(s.id);
    const U = '/api/semaines-types/' + s.id;
    await api('PUT', U + '/cases/0/n', { rid: r1, n: 'Test Gratin', portions: 3 });
    await api('PUT', U + '/cases/2/d', { rid: r2, n: 'Test Gratin dauphinois', portions: 5 });
    await api('PUT', U + '/cases/6/n', { n: 'Restes <b>', e: '📝', portions: 2 });
    let v = (await api('PUT', U + '/cases/6/n', { n: 'Restes & co', e: '📝', portions: 2 })).j;
    ok('une case remplie deux fois reste unique', v.repas.length === 3 && v.repas[2].n === 'Restes & co', v);
    ok('case invalide refusée', (await api('PUT', U + '/cases/7/n', { n: 'x' })).s === 400);
    ok('recette inexistante refusée', (await api('PUT', U + '/cases/1/n', { rid: 999999, n: 'x' })).s === 400);
    ok('semaine inconnue : 404', (await api('POST', '/api/semaines-types/999999/appliquer', { lundi: L, aujourdhui: AUJ })).s === 404);
    ok('un autre jour que lundi est refusé', (await api('POST', U + '/appliquer', { lundi: '2031-04-01', aujourdhui: AUJ })).s === 400);

    const pris = (await api('POST', '/api/menu', { date: L, n: 'Déjà là', t: 'n', portions: 2 })).j.id; menus.push(pris);
    const sim = (await api('POST', U + '/appliquer', { lundi: L, aujourdhui: AUJ, simuler: true })).j;
    let menu = (await api('GET', '/api/menu')).j;
    ok("l'aperçu n'écrit rien", sim.ajoutes.length === 0 && !menu['2031-04-02'], menu['2031-04-02']);
    const a = (await api('POST', U + '/appliquer', { lundi: L, aujourdhui: AUJ })).j; menus.push(...a.ajoutes);
    ok("l'application fait ce que l'aperçu annonçait", JSON.stringify(a.detail) === JSON.stringify(sim.detail), a);
    ok('2 ajoutés, 1 ignoré car occupé', compte(a.detail, 'ajoute') === 2 && compte(a.detail, 'occupe') === 1, a);
    menu = (await api('GET', '/api/menu')).j;
    ok('le repas existant est intact', menu[L].length === 1 && menu[L][0].n === 'Déjà là', menu[L]);
    const mer = menu['2031-04-02']?.[0];
    ok('mercredi : bon jour, bonne recette, bonnes portions', mer && mer.rid === r2 && mer.t === 'd' && mer.portions === 5, mer);
    ok('dimanche : note libre sans recette', menu['2031-04-06']?.[0]?.rid === null, menu['2031-04-06']);
    ok('appliquer deux fois : aucun doublon', (await api('POST', U + '/appliquer', { lundi: L, aujourdhui: AUJ })).j.ajoutes.length === 0);

    const jours = (await api('POST', U + '/appliquer', { lundi: '2031-04-07', aujourdhui: '2031-04-08', jours: [0, 6] })).j; menus.push(...jours.ajoutes);
    ok('jour passé et jour décoché ignorés', jours.detail.map(c => c.statut).join() === 'passe,decoche,ajoute', jours);
    const ret = (await api('POST', '/api/menu/retirer', { ids: a.ajoutes })).j;
    menu = (await api('GET', '/api/menu')).j;
    ok("l'annulation ne retire que ses ajouts", ret.retires === 2 && !menu['2031-04-02'] && menu[L].length === 1, ret);

    const cop = (await api('POST', '/api/semaines-types', { nom: 'Test copie', copie_de: s.id })).j; sems.push(cop.id);
    await api('DELETE', U + '/cases/0/n');
    ok('la copie est indépendante', cop.repas.length === 3 && (await api('GET', '/api/semaines-types')).j.find(x => x.id === cop.id).repas.length === 3);
    await api('PATCH', '/api/recettes/' + r2, { nom: 'Test Renommé' });
    ok('une recette renommée suit', (await api('GET', '/api/semaines-types')).j.find(x => x.id === s.id).repas[0].n === 'Test Renommé');
    const lie = (await api('POST', '/api/menu', { date: '2031-05-01', n: 'Test Renommé', t: 'n', rid: r2 })).j.id; menus.push(lie);
    ok('supprimer une recette planifiée fonctionne', (await api('DELETE', '/api/recettes/' + r2)).s === 204);
    ok('le repas planifié garde son nom', (await api('GET', '/api/menu')).j['2031-05-01'][0].n === 'Test Renommé');
    const sup = (await api('POST', U + '/appliquer', { lundi: '2031-04-14', aujourdhui: AUJ })).j; menus.push(...sup.ajoutes);
    ok('recette supprimée : ignorée et signalée', compte(sup.detail, 'supprimee') === 1 && compte(sup.detail, 'ajoute') === 1, sup);

    const exp = (await api('GET', '/api/backup/export')).j;
    ok("l'export contient les semaines types", exp.tables.semaines_types.length >= 2 && exp.tables.semaine_type_repas.length >= 5);
    await api('DELETE', '/api/semaines-types/' + cop.id);
    ok('la suppression emporte les cases', (await api('GET', '/api/backup/export')).j.tables.semaine_type_repas.every(c => c.semaine_type_id !== cop.id));
    const vide = Object.fromEntries(Object.keys(exp.tables).map(k => [k, []]));
    const imp = await api('POST', '/api/backup/import', { mode: 'merge', tables: { ...vide,
      recettes: exp.tables.recettes.filter(r => r.id === r1),
      semaines_types: exp.tables.semaines_types.filter(x => sems.includes(x.id)),
      semaine_type_repas: exp.tables.semaine_type_repas.filter(x => sems.includes(x.semaine_type_id)) } });
    const apres = (await api('GET', '/api/semaines-types')).j, revenue = apres.filter(x => x.nom === 'Test copie');
    revenue.forEach(x => sems.push(x.id));
    const copieRec = revenue[0]?.repas[0]?.rid; if (copieRec) recs.push(copieRec);
    ok('import « fusion » : absente recréée, présente conservée', imp.s === 200 && revenue.length === 1 && revenue[0].repas.length === 3 && apres.filter(x => x.nom === 'Test Rapide').length === 1, imp);
    ok('import « fusion » : la recette est rattachée à son nouvel id', copieRec && copieRec !== r1, revenue[0]);
  } finally {
    await api('POST', '/api/menu/retirer', { ids: menus });
    for (const i of sems) await api('DELETE', '/api/semaines-types/' + i);
    for (const i of recs) await api('DELETE', '/api/recettes/' + i);
  }
  console.log(ko ? ko + ' ÉCHEC(S)' : 'Tout est bon'); process.exit(ko ? 1 : 0);
})();
