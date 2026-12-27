// Une ligne passée d'ingrédient à sous-recette ne garde pas l'ancien lien
// (BL-354), ni à l'enregistrement, ni après une fusion ou un import.
//   node tests/test-liens-recettes.js http://localhost:8099
// Écrit en base : serveur de TEST uniquement.
const B = process.argv[2] || 'http://localhost:8099';
if (!['localhost', '127.0.0.1'].includes(new URL(B).hostname)) { console.error('Serveur local uniquement'); process.exit(2); }
let ko = 0;
const ok = (nom, cond, vu) => { if (!cond) ko++; console.log(cond ? 'OK ' : 'KO ', nom, cond ? '' : JSON.stringify(vu)); };
const api = async (m, u, b) => {
  const r = await fetch(B + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) });
  const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch (_) {}
  return { s: r.status, j };
};
const T = 'zz' + Date.now() + ' ';
const lignes = async () => (await api('GET', '/api/backup/export')).j.tables.recette_ingredients;
(async () => {
  const sub = (await api('POST', '/api/recettes', { nom: T + 'Pate', portions: 4, ingredients: [] })).j;
  const ing = (await api('POST', '/api/ingredients', { nom: T + 'Pate' })).j;
  const l = { nom: T + 'Pate', qty: '1', unite: '', type: 'ingredient', ingredient_id: ing.id };
  const rec = (await api('POST', '/api/recettes', { nom: T + 'Tarte', portions: 4, ingredients: [l] })).j;
  let r = await api('DELETE', '/api/ingredients/' + ing.id);
  ok('ingrédient réellement utilisé : refusé', r.s === 409, r);
  // La ligne devient une sous-recette, l'ancien lien est encore envoyé.
  await api('PATCH', '/api/recettes/' + rec.id, { ingredients: [{ ...l, type: 'sous_recette', sous_recette_id: sub.id }] });
  let row = (await lignes()).find(x => x.recette_id === rec.id);
  ok('lien ingrédient retiré, lien sous-recette posé', row.ingredient_id === null && row.sous_recette_id === sub.id, row);
  // Une fusion ne doit pas rattacher la sous-recette de même nom.
  const autre = (await api('POST', '/api/ingredients', { nom: T + 'Autre' })).j;
  r = await api('POST', '/api/ingredients/merge', { keep_id: autre.id, merge_ids: [ing.id], name: T + 'Autre' });
  row = (await lignes()).find(x => x.recette_id === rec.id);
  ok('fusion : la sous-recette garde nom et lien', r.s === 200 && row.nom === T + 'Pate' && row.ingredient_id === null, row);
  r = await api('DELETE', '/api/ingredients/' + autre.id);
  ok('ingrédient remplacé : supprimable', r.s === 204, r);
  // Retour en ingrédient : la sous-recette redevient supprimable.
  await api('PATCH', '/api/recettes/' + rec.id, { ingredients: [{ ...l, ingredient_id: null, sous_recette_id: sub.id }] });
  row = (await lignes()).find(x => x.recette_id === rec.id);
  ok('retour en ingrédient', row.sous_recette_id === null && row.ingredient_id > 0, row);
  r = await api('DELETE', '/api/recettes/' + sub.id);
  ok('sous-recette abandonnée : supprimable', r.s === 204, r);
  await api('DELETE', '/api/recettes/' + rec.id);
  await api('DELETE', '/api/ingredients/' + row.ingredient_id);
  console.log(ko ? `\n${ko} échec(s)` : '\nTout est bon');
  process.exit(ko ? 1 : 0);
})();
