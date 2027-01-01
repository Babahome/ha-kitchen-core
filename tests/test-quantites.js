// Quantités de recette : lecture tolérante, affichage en fractions, courses.
//   node tests/test-quantites.js http://localhost:8099
// Écrit en base : serveur de TEST uniquement.
const fs = require('fs'), path = require('path');
const B = process.argv[2] || 'http://localhost:8099';
if (!['localhost', '127.0.0.1'].includes(new URL(B).hostname)) { console.error('Serveur local uniquement'); process.exit(2); }
let ko = 0;
const ok = (nom, vu, attendu) => {
  const t = x => JSON.stringify(x, (_, v) => Number.isNaN(v) ? 'NaN' : v), b = t(vu) === t(attendu);
  if (!b) ko++;
  console.log(b ? 'OK ' : 'KO ', nom, b ? '' : `vu ${t(vu)}, attendu ${t(attendu)}`);
};
const api = async (m, u, b) => {
  const r = await fetch(B + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) });
  return r.status === 204 ? null : r.json();
};
// Les fonctions de l'app, prises telles quelles dans ui.html.
const html = fs.readFileSync(path.join(__dirname, '../kitchencore/ui.html'), 'utf8');
const bloc = html.split('// <quantites>')[1].split('// </quantites>')[0];
const { parseQty, formatQty, _qtySaisie, _qtyAvecFraction, _qtyAjustee } = new Function('norm',
  bloc + ';return { parseQty, formatQty, _qtySaisie, _qtyAvecFraction, _qtyAjustee };')(s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
const F = (v, u) => formatQty(v, u).replace(/\u00a0/g, ' ');

[['0.5', .5], ['0,5', .5], ['.5', .5], [',5', .5], ['1/2', .5], [' 1 / 2 ', .5], ['1 1/2', 1.5], ['½', .5], ['1½', 1.5], ['1 ⅔', 1.6666666667],
 ['2/3', .6666666667], ['0.333', .333], ['0', 0], ['10', 10], ['2.5', 2.5], ['', null], [null, null], ['1/0', NaN], ['abc', NaN], ['-1', NaN], ['1/', NaN]]
  .forEach(([t, n]) => ok(`lire « ${t} »`, parseQty(t), n));
[[.5, '', '1/2'], [.333, '', '1/3'], [.33, '', '1/3'], [.6667, '', '2/3'], [.67, '', '2/3'], [.66, '', '2/3'], [1.5, 'c.à.s', '1 1/2'], [2.25, '', '2 1/4'],
 [.125, '', '1/8'], [.45, '', '0,45'], [.35, '', '0,35'], [.3, '', '0,3'], [.1 + .2, '', '0,3'], [137, 'g', '137'], [0, '', '0'], [10, '', '10'], [12.5, '', '12,5'],
 [2.9999, '', '3'], [.999999, '', '1'], [.001, '', '0,001'], [.5, 'kg', '0,5'], [1.5, 'L', '1,5'], [.5, 'kilogramme', '0,5'], [.25, 'Litres', '0,25'], [.5, 'gousse', '1/2'],
 ['1/2', 'botte', '1/2'], ['0,5', '', '1/2'], ['quelques', '', 'quelques'], ['2-3', '', '2-3'], ['', '', '']]
  .forEach(([v, u, t]) => ok(`afficher ${v} ${u}`, F(v, u), t));
for (const n of [.125, .25, 1 / 3, .375, .5, .625, 2 / 3, .75, .875, 1.5, 2 + 1 / 3, 137, .45, 2.5])
  ok(`aller-retour ${n}`, Math.abs(parseQty(formatQty(n)) - n) < .001, true);
ok('saisies', ['0,5', '', 'abc', '2-3', '2 à 3', '1/0', '-2'].map(_qtySaisie), ['0.5', '', null, '2-3', '2 à 3', null, null]);
ok('puces', [['', '1/2'], ['1', '1/2'], ['1 1/2', '1/4'], ['0,5', '1/3'], ['abc', '1/2']].map(a => _qtyAvecFraction(...a)), ['1/2', '1 1/2', '1 1/4', '1/3', '1/2']);

// Fiche recette, autres portions : [quantité, unité, rapport, affiché]
[['200', 'g', 1.5, '300'], ['0.5', 'c.à.c', 1.5, '3/4'], ['3', '', 1.5, '4 1/2'], ['200', 'g', .5, '100'], ['0.5', 'c.à.c', .5, '1/4'], ['3', '', .5, '1 1/2'],
 ['1000', 'g', 1 / 3, '333'], ['2.5', 'g', 1.5, '3,75'], ['1', 'kg', 1 / 3, '0,33'], ['0.33', '', 3, '1'], ['0.67', '', 3, '2'], ['0.3', '', 1, '0,3'],
 ['au goût', '', 1.5, 'au goût'], ['quelques', '', 2, 'quelques'], ['', '', 2, ''], [null, '', 2, ''], ['2-3', '', 2, '4-6'], ['2 à 3', '', 1.5, '3 à 4 1/2'],
 ['2-3', '', 1, '2-3'], ['1/2 environ', '', 2, '1/2 environ'], ['0', '', 2, '0']]
  .forEach(([v, u, k, t]) => ok(`${v} ${u} × ${k.toFixed(2)}`, F(_qtyAjustee(v, k, u), u), t));

(async () => {
  let rec, sous;
  try {
    const lignes = ['0.5', '0,5', '1/2', '1 1/2', '½', '1/3', 'quelques', '2-3', '', 2];
    rec = await api('POST', '/api/recettes', { nom: 'Zz quantités ' + Date.now(), portions: 4, ingredients: lignes.map((qty, i) => ({ nom: 'Zz qté ' + i, qty })) });
    ok('en base', (await api('GET', '/api/recettes/' + rec.id)).ingredients.map(i => i.qty),
      ['0.5', '0.5', '0.5', '1.5', '0.5', '0.3333333333', 'quelques', '2-3', '', '2']);
    sous = await api('POST', '/api/recettes', { nom: 'Zz mère ' + Date.now(), portions: 1, ingredients: [{ nom: rec.nom, type: 'sous_recette', sous_recette_id: rec.id, qty: '1/2' }] });
    // Pour 6 au lieu de 4 : c'est ce qui part aux courses. « 1/2 » comptait pour 1.
    const courses = async (r, p) => (await api('GET', `/api/recettes/${r}/courses?portions=${p}`)).ingredients.map(i => i.qty);
    ok('aux courses, 6 au lieu de 4', await courses(rec.id, 6), ['0.75', '0.75', '0.75', '2.25', '0.75', '0.5', 'quelques', '3', '', '3']);
    ok('sous-recette 1/2 portion', (await courses(sous.id, 1))[3], '0.1875');

    const id = 'zz' + Date.now();
    await api('POST', '/api/courses/recipes', { id, nom: 'Zz', portions: 2 });
    const it = await api('POST', '/api/courses/items', { n: 'Zz tiers', qty: 1 / 3, origin: 'recette', recipeId: id });
    await api('PUT', '/api/courses/recipes/' + id, { portions: 3, qty_ratio: 1.5 });
    const vu = (await api('GET', '/api/courses')).items.find(x => x.id === it.id);
    ok('1/3 pour 2 devient 1/2 pour 3', F(vu.qty), '1/2');
    await api('DELETE', '/api/courses/recipes/' + id);
  } finally {
    if (sous) await api('DELETE', '/api/recettes/' + sous.id);
    if (rec) await api('DELETE', '/api/recettes/' + rec.id);
    for (const i of (await api('GET', '/api/ingredients')).filter(x => x.nom.startsWith('Zz qté'))) await api('DELETE', '/api/ingredients/' + i.id);
  }
  console.log(ko ? `${ko} échec(s)` : 'Tout est bon');
  process.exit(ko ? 1 : 0);
})();
