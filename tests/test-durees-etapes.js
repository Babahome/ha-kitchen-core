// Durées d'étape saisies en minutes au lieu de secondes, et photo d'un
// ingrédient seul dans une semaine type.
//   node tests/test-durees-etapes.js http://localhost:8099
// Écrit en base : serveur de TEST uniquement.
const B = process.argv[2] || 'http://localhost:8099';
if (!['localhost', '127.0.0.1'].includes(new URL(B).hostname)) { console.error('Serveur local uniquement'); process.exit(2); }
let ko = 0;
const ok = (nom, vu, attendu) => { const b = JSON.stringify(vu) === JSON.stringify(attendu); if (!b) ko++; console.log(b ? 'OK ' : 'KO ', nom, b ? '' : `vu ${JSON.stringify(vu)}, attendu ${JSON.stringify(attendu)}`); };
const api = async (m, u, b) => {
  const r = await fetch(B + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) });
  return r.status === 204 ? null : r.json();
};
const cas = [
  [50, 'Enfournez 45 à 55 minutes', 3000], [35, 'environ 35 minutes', 2100], [3, 'cuire 2-3 min', 180],
  [30, 'Faites sauter 30 secondes', 30], [30, 'Mixez 30 s puis cuisez 30 minutes', 30],
  [10, 'Laissez dorer', 10], [30, 'généralement 5 minutes', 30], [5, 'cuire 5 miettes', 5],
  [1200, 'cuire 20 minutes', 1200], [90, '1 à 2 minutes', 90], [0, 'cuire 5 minutes', 0],
];
(async () => {
  let rec, sem, ing;
  try {
    rec = await api('POST', '/api/recettes', { nom: 'Zz durées ' + Date.now(), etapes: cas.map(([timer, texte]) => ({ titre: '', texte, timer })) });
    const lire = async () => (await api('GET', '/api/recettes/' + rec.id)).etapes;
    cas.forEach(([t, texte, attendu], i) => ok(`${t} · ${texte}`, rec.etapes ? rec.etapes[i].timer : null, attendu));
    const et = await lire();
    const inv = (await api('GET', '/api/minuteurs/inventaire')).filter(x => et.some(e => e.id === x.id));
    ok('à vérifier : seulement les textes muets', inv.map(x => [x.timer, x.sur]), [[10, false], [30, false], [5, false]]);
    const id = et[5].id;
    ok('correction choisie', (await api('POST', '/api/minuteurs/corriger', { ids: [id] })).corrigees, 1);
    ok('une seule fois', (await api('POST', '/api/minuteurs/corriger', { ids: [id] })).corrigees, 0);
    ok('10 s devient 10 min', (await lire())[5].timer, 600);

    const nom = 'Zz salade ' + Date.now();
    ing = await api('POST', '/api/ingredients', { nom, icone: 'https://exemple.test/a.jpg' });
    sem = await api('POST', '/api/semaines-types', { nom });
    const c = (await api('PUT', `/api/semaines-types/${sem.id}/cases/0/n`, { n: nom, e: '🥕', portions: 3 })).repas[0];
    ok('ingrédient seul : photo et quantité', [c.photo, c.portions], ['https://exemple.test/a.jpg', 3]);
    const note = (await api('PUT', `/api/semaines-types/${sem.id}/cases/0/d`, { n: nom, e: '📝', portions: 1 })).repas[0];
    ok('note libre : pas de photo', note.photo, null);
  } finally {
    if (rec) await api('DELETE', '/api/recettes/' + rec.id);
    if (sem) await api('DELETE', '/api/semaines-types/' + sem.id);
    if (ing) await api('DELETE', '/api/ingredients/' + ing.id);
  }
  console.log(ko ? ko + ' erreur(s)' : 'Tout est bon'); process.exit(ko ? 1 : 0);
})();
