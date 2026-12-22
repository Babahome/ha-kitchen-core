// Test de la recherche par code-barres (BL-313).
//   node tests/test-code-barres.js http://localhost:8099
// Crée puis supprime des produits : à lancer sur un serveur de TEST. Le
// script refuse toute autre adresse que localhost, pour ne jamais écrire
// dans la vraie base.
const B = process.argv[2] || 'http://localhost:8099';
if (!['localhost', '127.0.0.1'].includes(new URL(B).hostname)) { console.error('Serveur local uniquement'); process.exit(2); }
let ko = 0;
const ok = (nom, cond, vu) => { if (!cond) ko++; console.log(cond ? 'OK ' : 'KO ', nom, cond ? '' : JSON.stringify(vu)); };
const lire = async c => { const r = await fetch(`${B}/api/produits/barcode/${encodeURIComponent(c)}`); return { s: r.status, j: await r.json() }; };
const creer = async c => { const r = await fetch(`${B}/api/produits`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nom: 'Test ' + c, code_barres: c }) }); return { s: r.status, j: await r.json() }; };
(async () => {
  const crees = [];
  try {
    // [code enregistré, autres écritures du même code]
    for (const [code, formes] of [
      ['3560070540631', ['3560070540631', '03560070540631', ' 3560070540631 ', '3560070-540631']],
      ['213897056610',  ['213897056610', '0213897056610']],
      ['0036000291452', ['0036000291452', '036000291452']],
      ['96385074',      ['96385074', '0000096385074']],
    ]) {
      const p = await creer(code);
      ok(`création ${code}`, p.s === 201, p);
      if (p.s === 201) crees.push(p.j.id);
      for (const f of formes) {
        const r = await lire(f);
        ok(`  « ${f} » retrouve le produit`, r.s === 200 && r.j.id === p.j.id, r);
        const d = await creer(f);
        if (d.s === 201) crees.push(d.j.id);
        ok(`  « ${f} » ne crée pas de doublon`, d.s === 409, d);
      }
    }
    const i = await lire('9999999999994');
    ok('code inconnu : 404 et le message attendu par ui.html', i.s === 404 && i.j.error === 'Code-barres inconnu', i);
    const a = await creer(''), b = await creer('');
    [a, b].forEach(x => x.s === 201 && crees.push(x.j.id));
    ok('deux produits sans code-barres restent possibles', a.s === 201 && b.s === 201, [a, b]);
  } finally {
    for (const id of crees) await fetch(`${B}/api/produits/${id}`, { method: 'DELETE' });
  }
  console.log(ko ? `${ko} échec(s)` : 'Tout est bon');
  process.exitCode = ko ? 1 : 0;
})();
