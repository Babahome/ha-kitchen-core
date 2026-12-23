// « Fois cuisinée » (BL-341) : repas du Menu dont la date est passée.
//   node tests/test-recettes-cuisinee.js http://localhost:8099
// Écrit en base : serveur de TEST uniquement.
const B = process.argv[2] || 'http://localhost:8099';
if (!['localhost', '127.0.0.1'].includes(new URL(B).hostname)) { console.error('Serveur local uniquement'); process.exit(2); }
let ko = 0;
const ok = (nom, vu, attendu) => { if (vu !== attendu) ko++; console.log(vu === attendu ? 'OK ' : 'KO ', nom, vu === attendu ? '' : `vu ${vu}, attendu ${attendu}`); };
const api = async (m, u, b) => {
  const r = await fetch(B + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) });
  return r.status === 204 ? null : r.json();
};
const jour = n => { const d = new Date(); d.setDate(d.getDate() + n);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };
(async () => {
  const nom = 'Zz Pâte ' + Date.now(), recettes = [], repas = [];
  const recette = async () => { const r = await api('POST', '/api/recettes', { nom }); recettes.push(r.id); return r.id; };
  const planifier = async (n, rid, nm = nom) => repas.push((await api('POST', '/api/menu', { date: jour(n), n: nm, rid })).id);
  const compte = async id => (await api('GET', '/api/recettes')).find(r => r.id === id).nb_cuisinee;
  try {
    const a = await recette();
    ok('jamais planifiée', await compte(a), 0);
    await planifier(0, a); await planifier(3, a);
    ok('aujourd\'hui et demain ne comptent pas', await compte(a), 0);
    await planifier(-1, a); await planifier(-40, a);
    ok('deux repas passés', await compte(a), 2);
    await planifier(-2, null, nom.toUpperCase());
    ok('ancien repas sans lien, retrouvé par son nom', await compte(a), 3);
    await api('PATCH', '/api/recettes/' + a, { nom: nom + ' bis' });
    ok('recette renommée : le lien par id tient', await compte(a), 2);
  } finally {
    for (const id of repas) await api('DELETE', '/api/menu/' + id);
    for (const id of recettes) await api('DELETE', '/api/recettes/' + id);
  }
  console.log(ko ? ko + ' échec(s)' : 'Tout est bon'); process.exit(ko ? 1 : 0);
})();
