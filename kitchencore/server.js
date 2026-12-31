/**
 * KitchenCore v0.9 – Interface mobile avancée
 * Recettes, ingrédients, stocks, produits, IoT
 */
'use strict';

const express  = require('express');
const Database = require('better-sqlite3');
const path     = require('path');
const fs       = require('fs');

const app  = express();
const PORT = parseInt(process.env.INGRESS_PORT || process.env.PORT || '8080', 10);

const DATA_DIR   = process.env.DATA_PATH || '/data';
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const PHOTOS_DIR = path.join(DATA_DIR, 'photos');
if (!fs.existsSync(PHOTOS_DIR)) fs.mkdirSync(PHOTOS_DIR, { recursive: true });

// Une photo qui arrive en data URI (base64) est ecrite sur disque, et la BDD ne
// garde que son URL — comme le font deja les ingredients, les produits et l'import
// Mealie. Sans ca, GET /api/recettes transporte les images entieres a chaque
// chargement de la liste : mesure du 6 sept. 2026, 87,5 Mo pour 104 recettes dont
// 99,9 % de photos, et rien n'est mis en cache puisque tout est inline dans le JSON.
const PHOTO_EXT = { 'image/jpeg':'jpg', 'image/jpg':'jpg', 'image/png':'png',
                    'image/webp':'webp', 'image/gif':'gif', 'image/avif':'avif' };
function photoToFile(photo, prefix) {
  if (typeof photo !== 'string') return photo;
  const m = photo.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
  if (!m) return photo;                       // deja une URL, ou vide : on ne touche pas
  const ext  = PHOTO_EXT[m[1].toLowerCase()] || 'jpg';
  const name = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  fs.writeFileSync(path.join(PHOTOS_DIR, name), Buffer.from(m[2], 'base64'));
  return `/photos/${name}`;
}

const db = new Database(path.join(DATA_DIR, 'kitchencore.db'));
// œ et æ sont des LIGATURES, pas des lettres accentuees : NFD ne les decompose
// pas, donc « oeuf » et « œuf » ne se rencontraient jamais. On les deplie avant.
function norm(s) { return s ? String(s).replace(/œ/gi,'oe').replace(/æ/gi,'ae').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase() : ''; }
db.function('NORM', norm);

// Pertinence d'un resultat de recherche : score BAS = plus pertinent (BL-175).
// Cherchant « oeuf », on veut « Oeufs » avant « jaune d'oeuf », lui-meme avant
// « boeuf hache » — qui ne ressort que parce que NORM(« boeuf ») contient la
// sous-chaine « oeuf ». Apres NORM il ne reste que des minuscules sans accents,
// donc tout ce qui n'est ni lettre ni chiffre separe les mots : l'apostrophe de
// « jaune d'oeuf » compte comme une separation.
function searchRank(texte, q) {
  const n = norm(texte), t = norm(q).trim();
  if (!t) return 9;
  if (n === t) return 0;                                              // identique
  if (n.startsWith(t)) return 1;                                      // commence par
  const mots   = n.split(/[^a-z0-9]+/).filter(Boolean);
  const termes = t.split(/[^a-z0-9]+/).filter(Boolean);
  if (termes.every(x => mots.includes(x))) return 2;                  // chaque terme = un mot entier
  if (termes.every(x => mots.some(m => m.startsWith(x)))) return 3;   // chaque terme commence un mot
  return 4;                                                          // sous-chaine quelconque
}

// Trie par pertinence, puis le nom le plus court (le plus specifique), puis l'alphabet.
function sortByRank(rows, q, texteDe) {
  return rows
    .map(r => ({ ...r, rank: searchRank(texteDe(r), q) }))
    .sort((a, b) => a.rank - b.rank
      || texteDe(a).length - texteDe(b).length
      || String(a.nom).localeCompare(String(b.nom), 'fr'));
}
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ══════════════════════════════════════════════════════════════════════════════
// SCHÉMA
// ══════════════════════════════════════════════════════════════════════════════
db.exec(`
  CREATE TABLE IF NOT EXISTS ingredients (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    nom          TEXT NOT NULL UNIQUE,
    categorie    TEXT DEFAULT '',
    seuil_alerte REAL DEFAULT 1,
    icone        TEXT DEFAULT '🥫',
    created_at   TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS produits (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    ingredient_id INTEGER REFERENCES ingredients(id),
    nom           TEXT NOT NULL,
    marque        TEXT,
    code_barres   TEXT UNIQUE,
    contenance    REAL DEFAULT 1,
    unite         TEXT DEFAULT 'unité',
    created_at    TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS stocks (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    produit_id    INTEGER NOT NULL UNIQUE REFERENCES produits(id),
    packs_pleins  INTEGER DEFAULT 0,
    unites_ouvert INTEGER DEFAULT 0,
    zone          TEXT DEFAULT 'Frigo',
    updated_at    TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS mouvements (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    produit_id INTEGER NOT NULL,
    type       TEXT NOT NULL,
    delta      INTEGER DEFAULT 0,
    source     TEXT DEFAULT 'web',
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS unites (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    label      TEXT NOT NULL UNIQUE,
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS recettes (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    nom            TEXT NOT NULL,
    emoji          TEXT DEFAULT '🍽️',
    photo          TEXT DEFAULT '',
    description    TEXT DEFAULT '',
    portions       INTEGER DEFAULT 2,
    temps_prep     INTEGER DEFAULT 0,
    temps_cuisson  INTEGER DEFAULT 0,
    tags           TEXT DEFAULT '[]',
    favori         INTEGER DEFAULT 0,
    note           REAL DEFAULT 0,
    source         TEXT DEFAULT '',
    created_at     TEXT DEFAULT (datetime('now')),
    updated_at     TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS recette_ingredients (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    recette_id       INTEGER NOT NULL REFERENCES recettes(id) ON DELETE CASCADE,
    position         INTEGER DEFAULT 0,
    type             TEXT DEFAULT 'ingredient',
    nom              TEXT NOT NULL,
    qty              TEXT DEFAULT '',
    unite            TEXT DEFAULT '',
    sous_recette_id  INTEGER REFERENCES recettes(id) ON DELETE SET NULL,
    note             TEXT DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS recette_etapes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    recette_id INTEGER NOT NULL REFERENCES recettes(id) ON DELETE CASCADE,
    position   INTEGER DEFAULT 0,
    titre      TEXT DEFAULT '',
    texte      TEXT NOT NULL,
    timer      INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS menu (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    date     TEXT NOT NULL,
    nom      TEXT NOT NULL,
    type     TEXT NOT NULL DEFAULT 'n',
    portions INTEGER DEFAULT 2,
    emoji    TEXT DEFAULT '🍽️',
    note     TEXT DEFAULT '',
    photo    TEXT
  );
  CREATE TABLE IF NOT EXISTS courses_items (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    nom       TEXT NOT NULL,
    icone     TEXT,
    marchand  TEXT NOT NULL DEFAULT 'drive',
    rayon     TEXT DEFAULT 'Autre',
    qty       REAL DEFAULT 1,
    unite     TEXT DEFAULT '',
    done      INTEGER DEFAULT 0,
    origin    TEXT DEFAULT 'manuel',
    recipe_id TEXT
  );
  CREATE TABLE IF NOT EXISTS courses_recipes (
    recipe_id TEXT PRIMARY KEY,
    nom       TEXT NOT NULL,
    photo     TEXT,
    portions  INTEGER DEFAULT 2
  );
  CREATE TABLE IF NOT EXISTS marchands (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    nom      TEXT NOT NULL,
    emoji    TEXT DEFAULT '🏪',
    image    TEXT,
    position INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS rayons (
    id    INTEGER PRIMARY KEY AUTOINCREMENT,
    nom   TEXT NOT NULL UNIQUE,
    emoji TEXT DEFAULT '📦'
  );
  CREATE TABLE IF NOT EXISTS marchand_rayons (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    marchand_id INTEGER NOT NULL REFERENCES marchands(id) ON DELETE CASCADE,
    rayon_id    INTEGER NOT NULL REFERENCES rayons(id) ON DELETE CASCADE,
    position    INTEGER DEFAULT 0,
    UNIQUE(marchand_id, rayon_id)
  );
  CREATE TABLE IF NOT EXISTS tags (
    id  INTEGER PRIMARY KEY AUTOINCREMENT,
    nom TEXT NOT NULL UNIQUE
  );
  CREATE TABLE IF NOT EXISTS suggestion_rules (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL DEFAULT 'Règle',
    active     INTEGER DEFAULT 1,
    days       TEXT DEFAULT '[]',
    meals      TEXT DEFAULT '[]',
    conditions TEXT DEFAULT '[]',
    position   INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS zones_stock (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    nom      TEXT NOT NULL UNIQUE,
    emoji    TEXT DEFAULT '📦',
    ordre    INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS ingredient_aliases (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
    alias         TEXT NOT NULL,
    created_at    TEXT DEFAULT (datetime('now')),
    UNIQUE(alias)
  );
  CREATE TABLE IF NOT EXISTS conversions (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
    unite         TEXT NOT NULL,
    grammes       REAL NOT NULL,
    UNIQUE(ingredient_id, unite)
  );
`);

// Migrations : ajout de colonnes manquantes sur DB existantes (idempotent)
[
  ['stocks',      'packs_pleins',  'INTEGER DEFAULT 0'],
  ['stocks',      'unites_ouvert', 'INTEGER DEFAULT 0'],
  ['stocks',      'zone',          "TEXT DEFAULT 'Frigo'"],
  ['stocks',      'updated_at',    "TEXT DEFAULT (datetime('now'))"],
  ['produits',    'contenance',    'REAL DEFAULT 1'],
  ['produits',    'unite',         "TEXT DEFAULT 'unité'"],
  ['ingredients', 'seuil_alerte',  'REAL DEFAULT 1'],
  ['ingredients', 'icone',         "TEXT DEFAULT '🥫'"],
  ['ingredients', 'created_at',    "TEXT DEFAULT (datetime('now'))"],
  ['recettes',    'source',        "TEXT DEFAULT ''"],
  ['recettes',    'remarque',      "TEXT DEFAULT ''"],
  ['recettes',    'updated_at',    "TEXT DEFAULT (datetime('now'))"],
  ['recette_ingredients', 'note',          "TEXT DEFAULT ''"],
  ['recette_ingredients', 'ingredient_id', 'INTEGER REFERENCES ingredients(id)'],
  ['ingredients',    'rayon_id',      'INTEGER REFERENCES rayons(id)'],
  ['ingredients',    'saison',        "TEXT DEFAULT '[]'"],
  ['ingredients',    'nom_pluriel',   'TEXT'],
  ['ingredients',    'parent_id',     'INTEGER REFERENCES ingredients(id)'],
  ['menu',           'position',      'INTEGER DEFAULT 0'],
  ['menu',           'recette_id',    'INTEGER REFERENCES recettes(id)'],
  ['courses_items',  'ingredient_id', 'INTEGER REFERENCES ingredients(id)'],
  ['courses_items',  'produit_id',    'INTEGER REFERENCES produits(id)'],
  // Article introuvable en magasin (BL-236). `introuvable_le` porte une date
  // LOCALE : l'etat ne vaut que pour la sortie du jour.
  ['courses_items',  'introuvable',      'INTEGER DEFAULT 0'],
  ['courses_items',  'introuvable_chez', 'TEXT'],
  ['courses_items',  'introuvable_le',   'TEXT'],
  ['marchands',      'search_url',    "TEXT DEFAULT ''"],
  ['produits',       'rayon_id',      'INTEGER REFERENCES rayons(id)'],
  ['rayons',         'icone',         'TEXT'],
  ['rayons',         'parent_id',     'INTEGER REFERENCES rayons(id)'],
  ['rayons',         'position',      'INTEGER DEFAULT 0'],
].forEach(([table, col, def]) => {
  try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); }
  catch (e) {
    // SQLite REFUSE une valeur par defaut non constante sur une table qui
    // existe deja : « Cannot add a column with non-constant default »
    // (mesure, BL-241). Les trois colonnes en `datetime('now')` n'ont donc
    // JAMAIS ete ajoutees sur une base ancienne, et le try/catch muet le
    // cachait. On rajoute la colonne sans valeur par defaut : les lignes
    // existantes restent vides — on n'invente pas une date qu'on ignore —
    // et les insertions posent la date elles-memes.
    if (/non-constant default/i.test(e.message)) {
      const nu = String(def).replace(/\s*DEFAULT\s*\(.*\)\s*$/i, '');
      try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${nu}`); } catch(_) {}
    }
  }
});

// Migration idempotente : photos de recettes stockees en base64 -> fichiers.
// Ne fait rien aux prochains demarrages (le LIKE 'data:%' ne remonte plus rien).
try {
  const b64 = db.prepare("SELECT id, photo FROM recettes WHERE photo LIKE 'data:%'").all();
  if (b64.length) {
    console.log(`[migration photos] ${b64.length} recette(s) avec photo en base64 -> fichiers`);
    const upd = db.prepare('UPDATE recettes SET photo=? WHERE id=?');
    let ok = 0;
    for (const r of b64) {
      try {
        const url = photoToFile(r.photo, `rec${r.id}`);
        if (url !== r.photo) { upd.run(url, r.id); ok++; }
      } catch (e) { console.error(`[migration photos] recette ${r.id} :`, e.message); }
    }
    console.log(`[migration photos] ${ok}/${b64.length} converties`);
    // Le fichier SQLite ne se retrecit pas tout seul apres suppression du base64
    if (ok) { try { db.exec('VACUUM'); console.log('[migration photos] VACUUM ok'); }
              catch (e) { console.error('[migration photos] VACUUM :', e.message); } }
  }
} catch (e) { console.error('[migration photos]', e.message); }

// Migration : peupler recette_ingredients.ingredient_id depuis les noms existants
try {
  db.exec(`
    UPDATE recette_ingredients
    SET ingredient_id = (
      SELECT i.id FROM ingredients i
      WHERE LOWER(TRIM(i.nom)) = LOWER(TRIM(recette_ingredients.nom))
      LIMIT 1
    )
    WHERE ingredient_id IS NULL AND nom IS NOT NULL AND nom != '' AND type != 'sous_recette'
  `);
} catch(_) {}

// Une ligne de recette pointe vers un ingredient OU vers une sous-recette,
// jamais les deux : un lien reste de l'ancien type interdisait de supprimer
// l'ingredient (ou la recette) remplace (BL-354). Rejouee au demarrage et
// apres un import de sauvegarde ; sans effet quand tout est propre.
function nettoyerLiensRecettes() {
  const a = db.prepare("UPDATE recette_ingredients SET ingredient_id=NULL WHERE type='sous_recette' AND ingredient_id IS NOT NULL").run().changes;
  const b = db.prepare("UPDATE recette_ingredients SET sous_recette_id=NULL WHERE COALESCE(type,'')<>'sous_recette' AND sous_recette_id IS NOT NULL").run().changes;
  if (a + b) console.log(`[liens recettes] ${a + b} ligne(s) réparée(s)`);
}
try { nettoyerLiensRecettes(); } catch (e) { console.error('[liens recettes]', e.message); }

// Détecte si l'ancienne colonne aliment_id existe (DB créée avant v0.9)
// On ne copie PAS aliment_id → ingredient_id car les deux tables sont différentes (aliments ≠ ingredients)
// Les anciens produits gardent ingredient_id=NULL et s'affichent via leur propre colonne `nom`
// Couples d'ingredients que Baptiste a declares « pas un doublon »
// (BL-225). Le couple est ordonne (a < b) et la cle primaire porte sur les
// deux colonnes : impossible de l'enregistrer deux fois, ni a l'envers.
// CASCADE : un ingredient fusionne ou supprime emporte ses couples, sinon
// la table garderait des references mortes.
try { db.exec(`CREATE TABLE IF NOT EXISTS doublons_ignores (
  a INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  b INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  PRIMARY KEY (a, b)
)`); } catch(_) {}

// Reglages internes (cle -> valeur). Sert aux reprises qu'on ne peut pas
// rendre idempotentes : une date ne dit pas si elle a deja ete corrigee.
// Volontairement absente de BACKUP_TABLES, voir /api/menu/recaler-dates.
try { db.exec(`CREATE TABLE IF NOT EXISTS reglages (
  cle    TEXT PRIMARY KEY,
  valeur TEXT
)`); } catch(_) {}

// ── Semaines types (BL-270) ──────────────────────────────────────────
// Un modele de semaine : un nom, et au plus un repas par couple (jour, type).
// jour : 0 = lundi ... 6 = dimanche. Ancre sur des jours, jamais sur des dates.
// `nature` dit ce que la case contient : 'recette', 'libre' (note), et plus
// tard 'regle' (tirage aleatoire, decrit en JSON dans `regle`). Sans elle, une
// recette supprimee (recette_id remis a NULL) ressemblerait a une note libre.
// `nom` est une copie de secours : l'affichage prend le nom actuel de la recette.
db.exec(`CREATE TABLE IF NOT EXISTS semaines_types (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  nom     TEXT NOT NULL,
  cree_le TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS semaine_type_repas (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  semaine_type_id INTEGER NOT NULL REFERENCES semaines_types(id) ON DELETE CASCADE,
  jour            INTEGER NOT NULL,
  type            TEXT NOT NULL DEFAULT 'n',
  nature          TEXT NOT NULL DEFAULT 'recette',
  recette_id      INTEGER REFERENCES recettes(id) ON DELETE SET NULL,
  nom             TEXT DEFAULT '',
  emoji           TEXT DEFAULT '',
  portions        INTEGER DEFAULT 2,
  regle           TEXT,
  UNIQUE (semaine_type_id, jour, type)
);`);

try { db.exec(`ALTER TABLE produits ADD COLUMN ingredient_id INTEGER REFERENCES ingredients(id)`); } catch(_) {}
try { db.exec(`ALTER TABLE produits ADD COLUMN icone TEXT`); } catch(_) {}
try { db.exec(`ALTER TABLE produits ADD COLUMN pourcentage INTEGER`); } catch(_) {}
try { db.exec(`ALTER TABLE stocks ADD COLUMN dlc TEXT`); } catch(_) {}
try { db.exec(`ALTER TABLE ingredients ADD COLUMN duree_conservation_jours INTEGER`); } catch(_) {}
try { db.exec(`ALTER TABLE ingredients ADD COLUMN toujours_dispo INTEGER DEFAULT 0`); } catch(_) {}
const HAS_ALIMENT_ID = db.prepare("SELECT COUNT(*) as n FROM pragma_table_info('produits') WHERE name='aliment_id'").get().n > 0;

// Migration : ancienne table marchands_rayons → rayons + marchand_rayons (jonction)

if (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='marchands_rayons'").get()) {
  try {
    db.exec(`INSERT OR IGNORE INTO rayons(nom,emoji) SELECT DISTINCT nom,emoji FROM marchands_rayons`);
    db.exec(`INSERT OR IGNORE INTO marchand_rayons(marchand_id,rayon_id,position)
      SELECT mr.marchand_id,r.id,mr.position FROM marchands_rayons mr
      JOIN rayons r ON LOWER(TRIM(r.nom))=LOWER(TRIM(mr.nom))`);
    db.exec(`DROP TABLE marchands_rayons`);
  } catch(e) { console.warn('[Migration marchands_rayons]', e.message); }
}

// Seed rayons par défaut si la table est vide
if (db.prepare('SELECT COUNT(*) as n FROM rayons').get().n === 0) {
  const ins = db.prepare('INSERT OR IGNORE INTO rayons(nom,emoji) VALUES(?,?)');
  [
    ['Fruits et Légumes','🥦'],['Viandes et Poissons','🥩'],
    ['Crèmerie et Produits laitiers','🥛'],['Charcuterie et Traiteur','🧂'],
    ['Surgelés','❄️'],['Épicerie sucrée','🍫'],['Épicerie salée','🫙'],
    ['Boissons','🧃'],['Pains et Pâtisseries','🍞'],['Bio et Écologie','🫒'],
    ['Entretien et Nettoyage','🧴'],['Hygiène et Beauté','🍷'],['Autre','📦'],
  ].forEach(([n,e]) => ins.run(n,e));
}

// Migration : mapper ingredients.categorie → rayon_id (correspondance par nom).
// « Autre » est EXCLU : c'est la valeur fourre-tout de categorie, et il existe un
// rayon du meme nom. Sans ce garde-fou, tout ingredient cree automatiquement
// (categorie='Autre' en dur) se voyait attribuer le rayon « Autre » au demarrage
// suivant, disparaissait du filtre « Sans rayon » et n'etait donc jamais
// categorise — 95 ingredients s'y etaient accumules. Meme effet en vidant le
// rayon d'un ingredient : il revenait sur « Autre » au redemarrage.
db.exec(`UPDATE ingredients SET rayon_id=(
  SELECT id FROM rayons WHERE LOWER(TRIM(nom))=LOWER(TRIM(ingredients.categorie)) LIMIT 1
) WHERE rayon_id IS NULL AND categorie IS NOT NULL AND categorie!=''
    AND LOWER(TRIM(categorie)) != 'autre'`);

// Seed tags : récupère les tags des recettes existantes + liste de base
{
  const n = db.prepare('SELECT COUNT(*) as n FROM tags').get().n;
  if (n === 0) {
    const base = ['soupe','tarte','onepot','diner','dessert','rapide','veggie','déjeuner','petit-déj'];
    const all  = new Set(base);
    try {
      db.prepare("SELECT tags FROM recettes WHERE tags IS NOT NULL AND tags != '[]'").all()
        .forEach(r => {
          try { JSON.parse(r.tags||'[]').forEach(t => { if(t) all.add(t.trim().toLowerCase()); }); }
          catch(_) {}
        });
    } catch(_) {}
    const ins = db.prepare('INSERT OR IGNORE INTO tags(nom) VALUES(?)');
    all.forEach(nom => { if(nom) ins.run(nom); });
  }
}

// Helper : normaliser une liste de tags (trim, minuscules, dédoublonnage) — doit produire
// exactement les mêmes valeurs que celles insérées dans la table `tags` par syncTagsToTable,
// pour que recettes.tags corresponde toujours aux tags du catalogue (filtres, édition).
function normalizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  return [...new Set(tags.filter(t => t && typeof t === 'string').map(t => t.trim().toLowerCase()).filter(Boolean))];
}

// Helper : s'assurer que chaque tag d'une liste existe dans la table tags
function syncTagsToTable(tags) {
  if (!Array.isArray(tags)) return;
  const ins = db.prepare('INSERT OR IGNORE INTO tags(nom) VALUES(?)');
  tags.forEach(t => { if (t && typeof t === 'string') ins.run(t.trim().toLowerCase()); });
}

// Migration : synchroniser tous les tags présents dans recettes.tags mais absents de la table tags
{
  const ins = db.prepare('INSERT OR IGNORE INTO tags(nom) VALUES(?)');
  db.prepare("SELECT tags FROM recettes WHERE tags IS NOT NULL AND tags != '[]'").all().forEach(r => {
    try { JSON.parse(r.tags || '[]').forEach(t => { if (t) ins.run(t.trim().toLowerCase()); }); } catch(_) {}
  });
}

// Migration : renormaliser recettes.tags (trim/minuscules) pour les recettes importées avant
// la correction de normalizeTags — sinon leurs tags ne correspondent plus au catalogue
// (filtres et panel édition qui comparent par nom exact).
{
  const upd = db.prepare('UPDATE recettes SET tags=? WHERE id=?');
  db.prepare("SELECT id, tags FROM recettes WHERE tags IS NOT NULL AND tags != '[]'").all().forEach(r => {
    try {
      const arr  = JSON.parse(r.tags || '[]');
      const norm = [...new Set(arr.filter(t => t && typeof t === 'string').map(t => t.trim().toLowerCase()).filter(Boolean))];
      if (JSON.stringify(norm) !== JSON.stringify(arr)) upd.run(JSON.stringify(norm), r.id);
    } catch(_) {}
  });
}

// Seed zones_stock par défaut si vide
if (db.prepare('SELECT COUNT(*) as n FROM zones_stock').get().n === 0) {
  const ins = db.prepare('INSERT OR IGNORE INTO zones_stock(nom,emoji,ordre) VALUES(?,?,?)');
  [['Frigo','🧊',0],['Freezer','❄️',1],['Placard','🚪',2]].forEach(([n,e,o]) => ins.run(n,e,o));
}

// ── Unités : une seule écriture par unité (BL-220) ───────────────────────
// Le champ unité d'une ligne d'ingrédient est du texte libre, et rien
// n'empêche deux écritures de la même unité. Les variantes viennent des
// recettes IMPORTÉES (Mealie, JSON collé), qui apportent leur propre
// orthographe. L'écriture officielle est celle que l'app utilise depuis le
// début, en abréviations : c'est la liste amorcée dans `unites`.
//
// La clé de comparaison retire tout ce qui n'est ni lettre ni chiffre, donc
// les points, les espaces et les apostrophes : « c.à.s », « c. à s. » et
// « càs » donnent tous « cas ». norm() ayant déjà enlevé les accents, pas
// besoin de lister les variantes accentuées.
// Forme unique d'un code-barres (BL-313), à l'enregistrement ET à la recherche.
// Un UPC-A (12 chiffres) est un EAN-13 dont on a omis le zéro de tête : selon
// le téléphone, la caméra donne l'un ou l'autre pour le même article. Même
// règle que _codeCle() dans ui.html.
function codeNorm(code) {
  const c = String(code == null ? '' : code).replace(/[\s-]/g, '');
  if (!/^\d+$/.test(c)) return c;
  const n = c.replace(/^0+/, '');
  return n.padStart(n.length > 8 ? 13 : 8, '0');
}
db.function('CODE_NORM', codeNorm);
// Les codes déjà en base gardent leur écriture : on compare les deux côtés
// normalisés plutôt que de réécrire les données.
function findProduitIdByCode(code) {
  const c = codeNorm(code);
  if (!c) return null;
  const r = db.prepare('SELECT id FROM produits WHERE code_barres IS NOT NULL AND CODE_NORM(code_barres)=? ORDER BY (code_barres=?) DESC, id LIMIT 1').get(c, String(code));
  return r ? r.id : null;
}

function normUnite(s) { return norm(s).replace(/[^a-z0-9]/g, ''); }

const UNITE_SYNONYMES = {
  'g':       ['gr', 'grs', 'gramme', 'grammes'],
  'kg':      ['kilo', 'kilos', 'kilogramme', 'kilogrammes'],
  'ml':      ['millilitre', 'millilitres'],
  'cl':      ['centilitre', 'centilitres'],
  'L':       ['l', 'litre', 'litres'],
  'c.à.s':   ['cas', 'cs', 'c a s', 'c a soupe', 'cuillere a soupe', 'cuilleres a soupe',
                'cuillere de soupe', 'cuillere soupe', 'cuilleres soupe', 'tbsp', 'tbs'],
  'c.à.c':   ['cac', 'cc', 'c a c', 'c a cafe', 'cuillere a cafe', 'cuilleres a cafe',
                'cuillere de cafe', 'cuillere cafe', 'cuilleres cafe', 'tsp'],
  'pièce':   ['piece', 'pieces', 'pc', 'pcs', 'unite', 'unites'],
  'pincée':  ['pincee', 'pincees'],
  'bouquet': ['bouquets'],
  'sachet':  ['sachets'],
  'tranche': ['tranches'],
  'gousse':  ['gousses'],
  'brin':    ['brins'],
  'boîte':   ['boite', 'boites', 'bte'],
  'paquet':  ['paquets', 'pqt'],
};

const UNITES_CANON = Object.keys(UNITE_SYNONYMES);

const _UNITE_INDEX = (() => {
  const m = new Map();
  for (const canon of UNITES_CANON) {
    m.set(normUnite(canon), canon);
    UNITE_SYNONYMES[canon].forEach(v => m.set(normUnite(v), canon));
  }
  return m;
})();

// Une unité inconnue n'est JAMAIS perdue ni devinée : on la rend telle
// quelle, simplement débarrassée des espaces de bord. Déformer une recette
// vaudrait bien pire qu'une unité mal écrite.
function uniteCanon(u) {
  const cle = normUnite(u);
  if (!cle) return (u || '').trim();
  return _UNITE_INDEX.get(cle) || String(u).trim();
}

// Seed unités de base si vide
if (db.prepare('SELECT COUNT(*) as n FROM unites').get().n === 0) {
  const ins = db.prepare('INSERT OR IGNORE INTO unites(label) VALUES(?)');
  UNITES_CANON.forEach(u => ins.run(u));
}

app.use(express.json({ limit: '50mb' }));

// ── Compression des réponses texte (BL-221) ─────────────────────────
// Mesuré avant d'écrire une ligne : ui.html fait 741 Ko brut et 173 Ko
// compressé (-77 %), et les réponses de l'API gagnent de 52 à 94 %. C'est
// de loin le plus gros gain pour le moins de risque.
// Pas de paquet `compression` ajouté : `zlib` est dans Node, et une
// dépendance de plus veut dire un `npm install` de plus au build Docker,
// dont l'échec rendrait l'add-on indémarrable.
const zlib = require('zlib');
const COMPRESS_MIN = 1024;   // en dessous, l'en-tête coûte plus que le gain

app.use((req, res, next) => {
  const accepte = String(req.headers['accept-encoding'] || '');
  const algo = /\bbr\b/.test(accepte) ? 'br' : /\bgzip\b/.test(accepte) ? 'gzip' : null;
  if (!algo) return next();
  const envoi = res.send.bind(res);
  res.send = (corps) => {
    try {
      // Seules les chaînes passent ici : du HTML ou du JSON. Les photos sont
      // servies par express.static, qui n'utilise pas res.send — et elles
      // sont déjà compressées de toute façon.
      if (res.getHeader('Content-Encoding') || typeof corps !== 'string') return envoi(corps);
      const brut = Buffer.from(corps, 'utf8');
      if (brut.length < COMPRESS_MIN) return envoi(corps);
      // On pose le type nous-mêmes : Express le devinerait à partir du Buffer
      // compressé et annoncerait application/octet-stream.
      if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'text/html; charset=utf-8');
      const zip = algo === 'br'
        ? zlib.brotliCompressSync(brut, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } })
        : zlib.gzipSync(brut, { level: 6 });
      res.setHeader('Content-Encoding', algo);
      res.setHeader('Vary', 'Accept-Encoding');
      res.removeHeader('Content-Length');
      return envoi(zip);
    } catch (_) { return envoi(corps); }
  };
  next();
});

// ── Reprise des photos déjà stockées (BL-221) ───────────────────────
// Les colonnes qui portent une URL de photo sont vérifiées à l'appel :
// certaines sont arrivées par migration (produits.icone, rayons.icone), et
// une liste écrite en dur finirait par mentir.
const PHOTO_COLONNES = [
  ['ingredients', 'icone'], ['produits', 'icone'], ['rayons', 'icone'],
  ['marchands', 'image'], ['recettes', 'photo'], ['menu', 'photo'],
  ['courses_items', 'icone'], ['courses_recipes', 'photo'],
];

function photoColonnes() {
  return PHOTO_COLONNES.filter(([t, c]) => {
    try { return db.prepare(`PRAGMA table_info(${t})`).all().some(x => x.name === c); }
    catch (_) { return false; }
  });
}

// Toutes les URL /photos/... réellement citées en base.
function photosReferencees() {
  const vues = new Set();
  photoColonnes().forEach(([t, c]) => {
    try {
      db.prepare(`SELECT DISTINCT ${c} AS v FROM ${t} WHERE ${c} LIKE '/photos/%'`)
        .all().forEach(r => vues.add(path.basename(r.v)));
    } catch (_) {}
  });
  return vues;
}

// NE MODIFIE RIEN : dit ce qu'il y a sur le disque.
app.get('/api/photos/inventaire', (_req, res) => {
  try {
    const fichiers = fs.readdirSync(PHOTOS_DIR).filter(f => !/\.t\.jpg$/i.test(f));
    const refs = photosReferencees();
    let total = 0, sansVignette = 0, orphelines = 0, poidsOrphelines = 0;
    const lourdes = [];
    fichiers.forEach(f => {
      let o = 0;
      try { o = fs.statSync(path.join(PHOTOS_DIR, f)).size; } catch (_) { return; }
      total += o;
      const vignette = f.replace(/\.[^.]+$/, '') + '.t.jpg';
      if (!fs.existsSync(path.join(PHOTOS_DIR, vignette))) sansVignette++;
      if (!refs.has(f)) { orphelines++; poidsOrphelines += o; }
      lourdes.push({ nom: f, octets: o, vignette: fs.existsSync(path.join(PHOTOS_DIR, vignette)), utilisee: refs.has(f) });
    });
    lourdes.sort((a, b) => b.octets - a.octets);
    res.json({
      fichiers: fichiers.length, octets: total,
      sansVignette, orphelines, poidsOrphelines,
      plusLourdes: lourdes.slice(0, 10),
      aTraiter: lourdes.filter(x => x.utilisee).map(x => ({ nom: x.nom, octets: x.octets, vignette: x.vignette })),
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Remplace une photo par sa version réduite, sous un NOUVEAU nom, et
// reporte le changement partout où l'ancienne était citée. Un nom neuf
// évite le cache d'un an posé sur /photos (v0.10.311).
app.post('/api/photos/remplacer', (req, res) => {
  try {
    const ancien = path.basename(String(req.body?.nom || ''));
    const data = String(req.body?.data || '');
    if (!/^[A-Za-z0-9_.-]+\.(jpg|jpeg|png|webp|gif)$/i.test(ancien)) return res.status(400).json({ error: 'nom invalide' });
    const m = data.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,([\s\S]+)$/);
    if (!m) return res.status(400).json({ error: 'image invalide' });
    const brut = Buffer.from(m[1], 'base64');
    // Si la « réduction » pese plus lourd, on ne touche a rien.
    let avant = 0;
    try { avant = fs.statSync(path.join(PHOTOS_DIR, ancien)).size; } catch (_) {}
    if (avant && brut.length >= avant) return res.json({ ok: true, inchange: true, octets: avant });

    const base = ancien.replace(/\.[^.]+$/, '');
    const nouveau = `${base}_r${Date.now()}.jpg`;
    fs.writeFileSync(path.join(PHOTOS_DIR, nouveau), brut);

    const ancienneUrl = '/photos/' + ancien;
    const nouvelleUrl = '/photos/' + nouveau;
    let lignes = 0;
    photoColonnes().forEach(([t, c]) => {
      try { lignes += db.prepare(`UPDATE ${t} SET ${c}=? WHERE ${c}=?`).run(nouvelleUrl, ancienneUrl).changes; }
      catch (_) {}
    });
    // L'ancienne photo et son ancienne vignette n'ont plus de référence.
    try { fs.unlinkSync(path.join(PHOTOS_DIR, ancien)); } catch (_) {}
    try { fs.unlinkSync(path.join(PHOTOS_DIR, base + '.t.jpg')); } catch (_) {}
    res.json({ ok: true, url: nouvelleUrl, nom: nouveau, lignes, avant, apres: brut.length });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Vignette déposée par le navigateur juste après l'envoi d'une photo
// (BL-221). Aucune bibliothèque d'image côté serveur : une dépendance de
// plus au build Docker peut rendre l'add-on indémarrable, et le canvas du
// navigateur fait le travail aussi bien.
app.post('/api/photos/vignette', (req, res) => {
  try {
    const { nom, data } = req.body || {};
    // `nom` vient du client : on ne garde que le nom de fichier, et
    // seulement s'il ressemble à ce que nous écrivons nous-mêmes. Sans ça,
    // un « ../ » suffirait à écrire n'importe où.
    const base = path.basename(String(nom || ''));
    if (!/^[A-Za-z0-9_.-]+\.(jpg|jpeg|png|webp|gif)$/i.test(base)) return res.status(400).json({ error: 'nom invalide' });
    const m = String(data || '').match(/^data:image\/[a-zA-Z0-9.+-]+;base64,([\s\S]+)$/);
    if (!m) return res.status(400).json({ error: 'image invalide' });
    const cible = base.replace(/\.[^.]+$/, '') + '.t.jpg';
    fs.writeFileSync(path.join(PHOTOS_DIR, cible), Buffer.from(m[1], 'base64'));
    res.json({ ok: true, url: '/photos/' + cible });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Le repli est fait ICI, pas dans le navigateur : une vignette qui n'existe
// pas sert la grande image. Le front peut donc demander la vignette partout
// sans se soucier des photos d'avant cette version, et sans enchaîner un
// onerror dans chacun des rendus.
app.use('/photos', (req, res, next) => {
  const m = req.path.match(/^\/(.+)\.t\.jpg$/i);
  if (!m) return next();
  if (fs.existsSync(path.join(PHOTOS_DIR, path.basename(req.path)))) return next();
  for (const ext of ['jpg', 'jpeg', 'png', 'webp', 'gif']) {
    const grande = path.basename(m[1]) + '.' + ext;
    if (fs.existsSync(path.join(PHOTOS_DIR, grande))) { req.url = '/' + grande; return next(); }
  }
  next();
});

// Les photos ne changent jamais sous un nom donné : chaque envoi écrit un
// fichier horodaté (`prod_12_1699….jpg`). Un cache d'un an est donc sûr et
// ne peut pas rejouer le défaut BL-184 (photo qui ne se rafraîchit pas).
app.use('/photos', express.static(PHOTOS_DIR, { maxAge: '365d', immutable: true }));
app.use((_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
  next();
});
app.options('*', (_req, res) => res.sendStatus(204));

// ── UI ────────────────────────────────────────────────────────────────────────
// Version réelle de l'add-on, lue dans config.yaml : source unique de vérité,
// affichée dans le menu burger pour vérifier qu'une mise à jour HA a bien été prise.
const ADDON_VERSION = (() => {
  try {
    const m = fs.readFileSync(path.join(__dirname, 'config.yaml'), 'utf8').match(/^version:\s*"?([^"\s]+)"?/m);
    return m ? m[1] : '?';
  } catch (_) { return '?'; }
})();
const HTML = fs.readFileSync(path.join(__dirname, 'ui.html'), 'utf8');
// ── Cache hors-ligne (BL-221, étape 3) ───────────────────────────
// Servi en clair plutôt qu'écrit dans un fichier à part : tout le code Node
// vit dans server.js, et ça garantit que le worker porte toujours la même
// version que l'add-on qui le sert.
const SW_SOURCE = `
// Service worker KitchenCore — version ${ADDON_VERSION}
const CACHE = 'kitchencore-v${ADDON_VERSION}';

// Une mise a jour de l'add-on change le nom du cache : le nouveau worker
// prend la main tout de suite et efface les caches des versions passees.
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const noms = await caches.keys();
    await Promise.all(noms.filter(n => n !== CACHE).map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

// Cache d'abord : uniquement les photos. Leur nom change a chaque envoi,
// donc une photo donnee ne change jamais de contenu.
async function photo(req) {
  const c = await caches.open(CACHE);
  const vu = await c.match(req);
  if (vu) return vu;
  const rep = await fetch(req);
  if (rep && rep.ok) c.put(req, rep.clone());
  return rep;
}

// Reseau d'abord : la page et l'API. Sur un reseau qui repond, rien ne
// change ; sans reseau, on ressort la derniere reponse connue. C'est ce
// qui empeche le worker de masquer une mise a jour de l'add-on.
async function reseauDabord(req) {
  const c = await caches.open(CACHE);
  try {
    const rep = await fetch(req);
    if (rep && rep.ok) c.put(req, rep.clone());
    return rep;
  } catch (err) {
    const vu = await c.match(req);
    if (!vu) throw err;
    // La page verifie alors si le serveur repond, et previent (BL-356).
    self.clients.matchAll().then(l => l.forEach(x => x.postMessage({ kcCache: 1 })));
    return vu;
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;                 // rien d'autre que la lecture
  let url;
  try { url = new URL(req.url); } catch (_) { return; }
  if (url.origin !== self.location.origin) return;  // OpenFoodFacts & co : on laisse passer
  if (url.pathname.endsWith('/sw.js')) return;      // jamais le worker lui-meme
  if (url.pathname.endsWith('/health')) return;     // le controle du serveur : jamais depuis le cache
  if (url.pathname.includes('/photos/')) { e.respondWith(photo(req)); return; }
  if (url.pathname.includes('/api/') || req.mode === 'navigate') { e.respondWith(reseauDabord(req)); return; }
});
`;

app.get('/sw.js', (_req, res) => {
  // Jamais de cache sur le worker lui-meme : un worker fige ne pourrait
  // plus etre remplace, et c'est lui qui decide de tout le reste.
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Service-Worker-Allowed', '/');
  res.send(SW_SOURCE);
});

app.get('/', (req, res) => {
  const base = req.headers['x-ingress-path'] || '';
  // Sans Cache-Control, Chrome applique un cache heuristique et continue de servir
  // l'ancienne page après une mise à jour de l'add-on. no-cache = revalidation
  // systématique (l'ETag renvoie un 304 quand rien n'a changé, donc ça reste léger).
  res.setHeader('Cache-Control', 'no-cache');
  // Injecter la version + le chemin ingress HA (pour que fetch('/api/...') soit redirigé)
  const inject = `<script>window._kcVersion=${JSON.stringify(ADDON_VERSION)};`
    + (base ? `window._haIngressPath=${JSON.stringify(base)};` : '')
    + `</script></head>`;
  res.send(HTML.replace('</head>', inject));
});
app.get('/scanner-debug.html', (_req, res) => res.sendFile(path.join(__dirname, 'scanner-debug.html')));
app.get('/health', (_req, res) => res.json({ status: 'ok', version: ADDON_VERSION }));

// ══════════════════════════════════════════════════════════════════════════════
// INGRÉDIENTS
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/ingredients', (_req, res) => {
  try {
    const lignes = db.prepare(`
      SELECT a.*, COUNT(DISTINCT p.id) AS nb_produits,
        COALESCE(SUM((s.packs_pleins*p.contenance)+s.unites_ouvert),0) AS stock_total
      FROM ingredients a
      LEFT JOIN produits p ON p.ingredient_id=a.id
      LEFT JOIN stocks   s ON s.produit_id=p.id
      GROUP BY a.id ORDER BY a.categorie,a.nom
    `).all();
    try {
      const parIng = {};
      for (const a of db.prepare('SELECT ingredient_id, alias FROM ingredient_aliases').all()) {
        (parIng[a.ingredient_id] = parIng[a.ingredient_id] || []).push(a.alias);
      }
      lignes.forEach(l => { l.alias = parIng[l.id] || []; });
    } catch(_) {}
    res.json(lignes);
  } catch(e) {
    console.error('[API] GET /api/ingredients error:', e.message);
    // Fallback : retourner les ingrédients sans les stats stock (schéma DB potentiellement ancien)
    try {
      res.json(db.prepare('SELECT * FROM ingredients ORDER BY categorie,nom').all());
    } catch(e2) {
      res.status(500).json({ error: e.message });
    }
  }
});

app.post('/api/ingredients', (req, res) => {
  const { nom, categorie='', seuil_alerte=1, icone='🥫' } = req.body;
  if (!nom) return res.status(400).json({ error: 'nom requis' });
  // Doublon de casse : la contrainte UNIQUE de ingredients.nom est sensible à la
  // casse (collation BINARY), donc « Tomate » et « tomate » passeraient tous les
  // deux. On refuse avant l'INSERT, comme le font déjà saveIngredients() et
  // l'import de sauvegarde, et on renvoie l'ingrédient existant.
  const deja = findIngByNameOrAlias(nom);
  if (deja) {
    const ex = db.prepare('SELECT * FROM ingredients WHERE id=?').get(deja.id);
    return res.status(409).json({ error: `« ${ex.nom} » existe déjà.`, ingredient: ex });
  }
  try {
    // La date est posee EXPLICITEMENT : sur une base rattrapee la colonne n'a
    // pas de valeur par defaut (BL-241).
    const i = db.prepare("INSERT INTO ingredients(nom,categorie,seuil_alerte,icone,created_at) VALUES(?,?,?,?,datetime('now'))").run(nom.trim(), categorie, seuil_alerte, icone);
    res.status(201).json(db.prepare('SELECT * FROM ingredients WHERE id=?').get(i.lastInsertRowid));
  } catch(e) {
    res.status(e.message.includes('UNIQUE') ? 409 : 500).json({ error: e.message.includes('UNIQUE') ? 'Ingrédient déjà existant.' : e.message });
  }
});

app.patch('/api/ingredients/:id', (req, res) => {
  // Anti-cycle : vérifier que parent_id n'est pas un descendant de cet ingrédient
  if (req.body.parent_id !== undefined && req.body.parent_id !== null) {
    const isDesc = (nodeId, targetId) => {
      if (nodeId === targetId) return true;
      const n = db.prepare('SELECT parent_id FROM ingredients WHERE id=?').get(nodeId);
      return n && n.parent_id ? isDesc(n.parent_id, targetId) : false;
    };
    if (isDesc(req.body.parent_id, parseInt(req.params.id)))
      return res.status(400).json({ error: 'Cycle détecté' });
  }
  const f=[], v=[];
  ['nom','categorie','rayon_id','seuil_alerte','icone','saison','nom_pluriel','parent_id','duree_conservation_jours','toujours_dispo'].forEach(k => { if (req.body[k] !== undefined) { f.push(k+'=?'); v.push(req.body[k]); } });
  if (!f.length) return res.status(400).json({ error: 'Rien à modifier' });
  v.push(req.params.id);
  try {
    db.prepare(`UPDATE ingredients SET ${f.join(',')} WHERE id=?`).run(...v);
  } catch(e) {
    const pris = e.message.includes('UNIQUE');
    return res.status(pris ? 409 : 500).json({ error: pris ? 'ce nom existe déjà' : e.message });
  }
  res.json(db.prepare('SELECT * FROM ingredients WHERE id=?').get(req.params.id));
});

app.post('/api/ingredients/:id/photo', (req, res) => {
  const { base64, mime } = req.body;
  if (!base64 || !mime) return res.status(400).json({ error: 'base64 et mime requis' });
  const ext = (mime.split('/')[1] || 'jpg').replace(/[^a-z0-9]/gi, '');
  const filename = `ing_${req.params.id}_${Date.now()}.${ext}`;
  const filepath = path.join(PHOTOS_DIR, filename);
  try {
    fs.writeFileSync(filepath, Buffer.from(base64, 'base64'));
    const url = `/photos/${filename}`;
    db.prepare('UPDATE ingredients SET icone=? WHERE id=?').run(url, req.params.id);
    res.json({ url });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/produits/:id/photo', (req, res) => {
  const { base64, mime } = req.body;
  if (!base64 || !mime) return res.status(400).json({ error: 'base64 et mime requis' });
  const ext = (mime.split('/')[1] || 'jpg').replace(/[^a-z0-9]/gi, '');
  const filename = `prod_${req.params.id}_${Date.now()}.${ext}`;
  const filepath = path.join(PHOTOS_DIR, filename);
  try {
    fs.writeFileSync(filepath, Buffer.from(base64, 'base64'));
    const url = `/photos/${filename}`;
    db.prepare('UPDATE produits SET icone=? WHERE id=?').run(url, req.params.id);
    res.json({ url });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/ingredients/:id', (req, res) => {
  const { id } = req.params;
  const pl = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
  try {
    // Dit pourquoi au lieu de laisser la base refuser avec une erreur 500 (BL-321).
    const nr = db.prepare('SELECT COUNT(DISTINCT recette_id) as n FROM recette_ingredients WHERE ingredient_id=?').get(id).n;
    const np = db.prepare('SELECT COUNT(*) as n FROM produits WHERE ingredient_id=?').get(id).n;
    const raisons = [nr && `utilisé dans ${pl(nr, 'recette')}`, np && `lié à ${pl(np, 'produit')}`].filter(Boolean);
    if (raisons.length) return res.status(409).json({ error: raisons.join(' et ') });
    db.transaction(() => {
      // Simples liens : l'article de courses garde son nom, les
      // sous-ingrédients remontent à la racine.
      db.prepare('UPDATE courses_items SET ingredient_id=NULL WHERE ingredient_id=?').run(id);
      db.prepare('UPDATE ingredients SET parent_id=NULL WHERE parent_id=?').run(id);
      db.prepare('DELETE FROM ingredients WHERE id=?').run(id);
    })();
    res.status(204).end();
  } catch(e) {
    console.error('[DELETE /api/ingredients/:id]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ── Aliases routes ──────────────────────────────────────────────────────────
app.get('/api/ingredients/:id/aliases', (req, res) => {
  try {
    res.json(db.prepare('SELECT * FROM ingredient_aliases WHERE ingredient_id=? ORDER BY id').all(req.params.id));
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/ingredients/:id/aliases', (req, res) => {
  const { alias } = req.body;
  if (!alias?.trim()) return res.status(400).json({ error: 'alias requis' });
  try {
    const r = db.prepare('INSERT INTO ingredient_aliases(ingredient_id, alias) VALUES(?,?)').run(req.params.id, alias.trim());
    res.status(201).json({ id: r.lastInsertRowid, ingredient_id: parseInt(req.params.id), alias: alias.trim() });
  } catch(e) {
    res.status(e.message.includes('UNIQUE') ? 409 : 500).json({ error: e.message.includes('UNIQUE') ? 'Alias déjà utilisé.' : e.message });
  }
});

app.delete('/api/ingredients/:id/aliases/:aliasId', (req, res) => {
  db.prepare('DELETE FROM ingredient_aliases WHERE id=? AND ingredient_id=?').run(req.params.aliasId, req.params.id);
  res.status(204).end();
});
// ────────────────────────────────────────────────────────────────────────────

// ── Conversions unité → grammes ─────────────────────────────────────────────
// Unité vide (ex: "2 tomates") = 1 pièce
const CONV_UNITE_DEFAUT = 'pièce';
function convNormUnite(u) { return (u || '').trim() || CONV_UNITE_DEFAUT; }

// Retourne le poids en grammes d'UNE unité, ou null si aucune conversion connue
function convGrammes(ingredientId, unite) {
  if (!ingredientId) return null;
  try {
    const row = db.prepare(
      'SELECT grammes FROM conversions WHERE ingredient_id=? AND NORM(unite)=NORM(?) LIMIT 1'
    ).get(ingredientId, convNormUnite(unite));
    return row ? row.grammes : null;
  } catch(_) { return null; }
}

app.get('/api/ingredients/:id/conversions', (req, res) => {
  try {
    res.json(db.prepare('SELECT * FROM conversions WHERE ingredient_id=? ORDER BY id').all(req.params.id));
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/ingredients/:id/conversions', (req, res) => {
  const unite   = convNormUnite(req.body.unite);
  const grammes = parseFloat(String(req.body.grammes ?? '').replace(',', '.'));
  if (!isFinite(grammes) || grammes <= 0) return res.status(400).json({ error: 'grammes doit être un nombre > 0' });
  const ing = db.prepare('SELECT id FROM ingredients WHERE id=?').get(req.params.id);
  if (!ing) return res.status(404).json({ error: 'Ingrédient introuvable' });
  try {
    // Même unité déjà enregistrée (à l'accent/casse près) → on met à jour au lieu de dupliquer
    const existing = db.prepare('SELECT id FROM conversions WHERE ingredient_id=? AND NORM(unite)=NORM(?)').get(ing.id, unite);
    if (existing) {
      db.prepare('UPDATE conversions SET unite=?, grammes=? WHERE id=?').run(unite, grammes, existing.id);
      return res.json(db.prepare('SELECT * FROM conversions WHERE id=?').get(existing.id));
    }
    const r = db.prepare('INSERT INTO conversions(ingredient_id, unite, grammes) VALUES(?,?,?)').run(ing.id, unite, grammes);
    res.status(201).json(db.prepare('SELECT * FROM conversions WHERE id=?').get(r.lastInsertRowid));
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/conversions/:id', (req, res) => {
  db.prepare('DELETE FROM conversions WHERE id=?').run(req.params.id);
  res.status(204).end();
});
// ────────────────────────────────────────────────────────────────────────────

// ── Couples « pas un doublon » (BL-225) ───────────────────────
function _coupleOrdonne(x, y) {
  const a = Number(x), b = Number(y);
  if (!a || !b || a === b) return null;
  return a < b ? [a, b] : [b, a];
}

app.get('/api/doublons-ignores', (_req, res) => {
  try { res.json(db.prepare('SELECT a, b FROM doublons_ignores').all()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/doublons-ignores', (req, res) => {
  const { ids } = req.body;                 // tous les ids d'un groupe
  if (!Array.isArray(ids) || ids.length < 2)
    return res.status(400).json({ error: 'au moins deux ids requis' });
  try {
    // Un groupe de N ingredients donne toutes ses paires : c'est ce qui
    // permet de le dissoudre meme s'il est ensuite regroupe autrement.
    const ins = db.prepare('INSERT OR IGNORE INTO doublons_ignores(a, b) VALUES(?,?)');
    let n = 0;
    db.transaction(() => {
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        const c = _coupleOrdonne(ids[i], ids[j]);
        if (c) { ins.run(c[0], c[1]); n++; }
      }
    })();
    res.json({ ok: true, couples: n });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/doublons-ignores', (req, res) => {
  const c = _coupleOrdonne(req.query.a, req.query.b);
  if (!c) return res.status(400).json({ error: 'a et b requis' });
  try {
    db.prepare('DELETE FROM doublons_ignores WHERE a=? AND b=?').run(c[0], c[1]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/ingredients/merge', (req, res) => {
  const { keep_id, merge_ids, name } = req.body;
  if (!keep_id || !name || !Array.isArray(merge_ids))
    return res.status(400).json({ error: 'keep_id, name et merge_ids requis' });

  const doMerge = db.transaction(() => {
    const kept = db.prepare('SELECT nom FROM ingredients WHERE id=?').get(keep_id);
    db.prepare('UPDATE ingredients SET nom=? WHERE id=?').run(name, keep_id);
    if (kept && kept.nom !== name) {
      db.prepare('UPDATE recette_ingredients SET nom=?, ingredient_id=? WHERE nom=? AND COALESCE(type,\'\')<>\'sous_recette\'').run(name, keep_id, kept.nom);
    }
    // Aussi mettre à jour les lignes déjà liées à keep_id (au cas où le nom change)
    db.prepare('UPDATE recette_ingredients SET nom=? WHERE ingredient_id=?').run(name, keep_id);
    const addAlias = db.prepare(
      'INSERT OR IGNORE INTO ingredient_aliases(ingredient_id, alias) VALUES(?,?)'
    );
    // Si le nom de keep_id a changé, sauvegarder l'ancien nom comme alias
    if (kept && kept.nom !== name) {
      addAlias.run(keep_id, kept.nom);
    }
    for (const id of merge_ids) {
      const ing = db.prepare('SELECT nom, nom_pluriel FROM ingredients WHERE id=?').get(id);
      if (!ing) continue;
      db.prepare('UPDATE recette_ingredients SET nom=?, ingredient_id=? WHERE (nom=? AND COALESCE(type,\'\')<>\'sous_recette\') OR ingredient_id=?').run(name, keep_id, ing.nom, id);
      try { db.prepare('UPDATE produits SET ingredient_id=? WHERE ingredient_id=?').run(keep_id, id); } catch(_) {}
      // Sauvegarder le nom (et nom_pluriel) de l'ingrédient supprimé comme alias
      addAlias.run(keep_id, ing.nom);
      if (ing.nom_pluriel) addAlias.run(keep_id, ing.nom_pluriel);
      // Récupérer les alias de l'ingrédient supprimé et les rattacher à keep_id
      const oldAliases = db.prepare('SELECT alias FROM ingredient_aliases WHERE ingredient_id=?').all(id);
      for (const a of oldAliases) addAlias.run(keep_id, a.alias);
      db.prepare('DELETE FROM ingredient_aliases WHERE ingredient_id=?').run(id);
      // Récupérer les conversions (unité → g) de l'ingrédient supprimé
      try {
        const oldConv = db.prepare('SELECT unite, grammes FROM conversions WHERE ingredient_id=?').all(id);
        const addConv = db.prepare('INSERT OR IGNORE INTO conversions(ingredient_id, unite, grammes) VALUES(?,?,?)');
        for (const c of oldConv) addConv.run(keep_id, c.unite, c.grammes);
      } catch(_) {}
      db.prepare('DELETE FROM ingredients WHERE id=?').run(id);
    }
    // S'assurer que le nom final de keep_id n'est pas lui-même un alias
    db.prepare('DELETE FROM ingredient_aliases WHERE ingredient_id=? AND alias=?').run(keep_id, name);
  });

  try {
    doMerge();
    res.json(db.prepare('SELECT * FROM ingredients WHERE id=?').get(keep_id));
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

// FIX #5 — Route search ajoutée (manquait, utilisée par l'autocomplétion recettes)
app.get('/api/ingredients/search', (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.json([]);
  // LIMIT large puis classement : avec un LIMIT 8 alphabetique, le resultat le
  // plus pertinent pouvait etre coupe avant d'arriver au navigateur.
  const rows = db.prepare(
    `SELECT i.id, i.nom, i.categorie, i.icone, r.nom AS rayon_nom
     FROM ingredients i
     LEFT JOIN rayons r ON r.id = i.rayon_id
     WHERE NORM(i.nom) LIKE NORM(?) ORDER BY i.nom LIMIT 60`
  ).all(`%${q}%`);
  res.json(sortByRank(rows, q, r => r.nom).slice(0, 25));
});

// Recherche dans les produits deja scannes, pour les ajouter a la liste de courses.
// Cherche sur le nom ET la marque (« eau de repassage carrefour »), d'ou le
// decoupage de la requete en mots : chaque mot doit apparaitre dans « nom marque ».
// Le rayon vient du produit s'il en a un, sinon de l'ingredient lie.
app.get('/api/produits/search', (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.json([]);
  const mots = q.split(/\s+/).filter(Boolean).slice(0, 6);
  const cond = mots.map(() => "NORM(COALESCE(p.nom,'') || ' ' || COALESCE(p.marque,'')) LIKE NORM(?)").join(' AND ');
  try {
    const rows = db.prepare(
      `SELECT p.id, p.nom, p.marque, p.ingredient_id,
              COALESCE(p.icone, a.icone)        AS icone,
              COALESCE(rp.nom, ra.nom)          AS rayon_nom
       FROM produits p
       LEFT JOIN ingredients a  ON a.id  = p.ingredient_id
       LEFT JOIN rayons      rp ON rp.id = p.rayon_id
       LEFT JOIN rayons      ra ON ra.id = a.rayon_id
       WHERE ${cond}
       ORDER BY p.nom LIMIT 60`
    ).all(...mots.map(m => `%${m}%`));
    // La marque fait partie de ce qu'on cherche (« eau de repassage carrefour »)
    res.json(sortByRank(rows, q, r => `${r.nom} ${r.marque || ''}`.trim()).slice(0, 25));
  } catch (e) {
    console.error('[/api/produits/search]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// Auto-ajout transparent d'un ingrédient (appelé depuis saveIngredients)
app.post('/api/ingredients/auto-add', (req, res) => {
  const { nom } = req.body;
  if (!nom?.trim()) return res.status(400).json({ error: 'nom requis' });
  const found = findIngByNameOrAlias(nom.trim());
  if (found) return res.json(db.prepare('SELECT * FROM ingredients WHERE id=?').get(found.id));
  try {
    const i = db.prepare("INSERT INTO ingredients(nom,categorie,seuil_alerte,icone,created_at) VALUES(?,?,?,?,datetime('now'))").run(nom.trim(), '', 1, '🥫');
    res.status(201).json(db.prepare('SELECT * FROM ingredients WHERE id=?').get(i.lastInsertRowid));
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// PRODUITS
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/produits', (_req, res) => {
  res.json(db.prepare(`
    -- a.icone ecrasait p.icone venu de p.* : la route annoncait la photo de
    -- l'ingredient (souvent nulle) a la place de celle du produit. Meme
    -- resolution que /api/stocks et /api/produits/barcode (BL-184).
    SELECT p.*, a.nom AS ingredient_nom, COALESCE(p.icone, a.icone) AS icone, a.seuil_alerte,
           s.packs_pleins, s.unites_ouvert, s.zone,
           ((COALESCE(s.packs_pleins,0)*p.contenance)+COALESCE(s.unites_ouvert,0)) AS total_unites
    FROM produits p LEFT JOIN ingredients a ON a.id=p.ingredient_id
    LEFT JOIN stocks s ON s.produit_id=p.id
    ORDER BY s.zone,p.nom
  `).all());
});

app.get('/api/produits/barcode/:code', (req, res) => {
  try {
    const row = db.prepare(`
      SELECT p.*, a.nom AS ingredient_nom, COALESCE(p.icone, a.icone) AS icone, a.seuil_alerte, s.packs_pleins, s.unites_ouvert, s.zone,
             COALESCE(rp.nom, ra.nom) AS rayon_nom
      FROM produits p LEFT JOIN ingredients a ON a.id=p.ingredient_id LEFT JOIN stocks s ON s.produit_id=p.id
      LEFT JOIN rayons rp ON rp.id = p.rayon_id
      LEFT JOIN rayons ra ON ra.id = a.rayon_id
      WHERE p.id=?
    `).get(findProduitIdByCode(req.params.code));
    if (!row) return res.status(404).json({ error: 'Code-barres inconnu', code: req.params.code });
    res.json(row);
  } catch(e) {
    console.error('[/api/produits/barcode]', e.message);
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/produits', (req, res) => {
  const { ingredient_id=null, nom, marque, contenance=1, unite='unité', zone='Frigo', icone=null } = req.body;
  if (!nom) return res.status(400).json({ error: 'nom requis' });
  const code_barres = codeNorm(req.body.code_barres) || null;
  // La contrainte UNIQUE compare le texte brut : elle laisserait passer le
  // même article avec et sans zéro de tête.
  if (code_barres && findProduitIdByCode(code_barres)) return res.status(409).json({ error: 'Code-barres déjà utilisé' });
  try {
    let i;
    if (HAS_ALIMENT_ID) {
      // Ancienne DB : aliment_id NOT NULL avec FK sur aliments — on désactive les FK le temps de l'insert
      db.pragma('foreign_keys = OFF');
      try {
        // aliment_id est NOT NULL dans l'ancienne DB — on met 0 comme placeholder si pas d'ingrédient
        i = db.prepare('INSERT INTO produits(ingredient_id,aliment_id,nom,marque,code_barres,contenance,unite,icone) VALUES(?,?,?,?,?,?,?,?)').run(ingredient_id, ingredient_id || 0, nom.trim(), marque||null, code_barres||null, contenance, unite, icone||null);
      } finally {
        db.pragma('foreign_keys = ON');
      }
    } else {
      i = db.prepare('INSERT INTO produits(ingredient_id,nom,marque,code_barres,contenance,unite,icone) VALUES(?,?,?,?,?,?,?)').run(ingredient_id, nom.trim(), marque||null, code_barres||null, contenance, unite, icone||null);
    }
    db.prepare('INSERT INTO stocks(produit_id,zone) VALUES(?,?)').run(i.lastInsertRowid, zone);
    res.status(201).json(db.prepare('SELECT * FROM produits WHERE id=?').get(i.lastInsertRowid));
  } catch(e) {
    console.error('[POST /api/produits]', e.message);
    res.status(e.message.includes('UNIQUE') ? 409 : 500).json({ error: e.message.includes('UNIQUE') ? 'Code-barres déjà utilisé' : e.message });
  }
});

app.patch('/api/produits/:id', (req, res) => {
  if (req.body.code_barres) {
    req.body.code_barres = codeNorm(req.body.code_barres) || null;
    const autre = findProduitIdByCode(req.body.code_barres);
    if (autre && String(autre) !== String(req.params.id)) return res.status(409).json({ error: 'Code-barres déjà utilisé' });
  }
  const f=[], v=[];
  ['nom','marque','code_barres','contenance','unite','ingredient_id','pourcentage','rayon_id','zone'].forEach(k => { if (req.body[k] !== undefined) { f.push(k+'=?'); v.push(req.body[k]); } });
  if (!f.length) return res.status(400).json({ error: 'Rien à modifier' });
  v.push(req.params.id);
  try {
    db.prepare(`UPDATE produits SET ${f.join(',')} WHERE id=?`).run(...v);
    res.json(db.prepare('SELECT * FROM produits WHERE id=?').get(req.params.id));
  } catch(e) { res.status(409).json({ error: 'Code-barres déjà utilisé' }); }
});

app.delete('/api/produits/:id', (req, res) => {
  const { id } = req.params;
  try {
    // Tout ou rien. Un article de courses qui cite le produit bloquait la
    // dernière ligne : le stock était déjà effacé et le produit restait,
    // invisible partout (BL-321). L'article garde son nom, il perd le lien.
    db.transaction(() => {
      db.prepare('UPDATE courses_items SET produit_id=NULL WHERE produit_id=?').run(id);
      db.prepare('DELETE FROM mouvements WHERE produit_id=?').run(id);
      db.prepare('DELETE FROM stocks WHERE produit_id=?').run(id);
      db.prepare('DELETE FROM produits WHERE id=?').run(id);
    })();
    res.json({ ok: true });
  } catch(e) {
    console.error('[DELETE /api/produits/:id]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ZONES STOCK
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/zones-stock', (_req, res) => {
  res.json(db.prepare('SELECT * FROM zones_stock ORDER BY ordre, id').all());
});

// Zones citées par des produits mais absentes de la liste (BL-324) : restes
// d'un renommage d'avant la v0.10.337. On les signale, on ne déplace rien.
// « À définir » est la zone normale d'un produit pas encore rangé.
app.get('/api/zones-stock/orphelines', (_req, res) => {
  res.json(db.prepare(`
    SELECT s.zone AS nom, COUNT(*) AS n FROM stocks s
    WHERE TRIM(COALESCE(s.zone,'')) <> '' AND s.zone <> 'À définir'
      AND NOT EXISTS (SELECT 1 FROM zones_stock z WHERE z.nom = s.zone)
    GROUP BY s.zone ORDER BY s.zone
  `).all());
});

// `id` et `ordre` ne servent qu'à « Annuler » après une suppression (BL-329) :
// la zone revient telle quelle, à sa place.
app.post('/api/zones-stock', (req, res) => {
  const { nom, emoji = '📦' } = req.body;
  if (!nom || !nom.trim()) return res.status(400).json({ error: 'nom requis' });
  try {
    const ordre = Number.isInteger(req.body.ordre) ? req.body.ordre
      : (db.prepare('SELECT MAX(ordre) as m FROM zones_stock').get().m ?? -1) + 1;
    const id = Number.isInteger(req.body.id) ? req.body.id : null;
    const r = db.prepare('INSERT INTO zones_stock(id,nom,emoji,ordre) VALUES(?,?,?,?)').run(id, nom.trim(), emoji, ordre);
    res.status(201).json(db.prepare('SELECT * FROM zones_stock WHERE id=?').get(r.lastInsertRowid));
  } catch(e) {
    res.status(e.message.includes('UNIQUE') ? 409 : 500).json({ error: e.message.includes('UNIQUE') ? 'Zone déjà existante' : e.message });
  }
});

app.patch('/api/zones-stock/:id', (req, res) => {
  const { nom, emoji, ordre } = req.body;
  const sets = []; const vals = [];
  if (nom !== undefined) {
    if (typeof nom !== 'string' || !nom.trim()) return res.status(400).json({ error: 'nom requis' });
    sets.push('nom=?'); vals.push(nom.trim());
  }
  if (emoji !== undefined) { sets.push('emoji=?'); vals.push(emoji); }
  if (ordre !== undefined) { sets.push('ordre=?'); vals.push(ordre); }
  if (!sets.length) return res.status(400).json({ error: 'rien à modifier' });
  vals.push(req.params.id);
  try {
    // Un produit est rattaché à sa zone par le NOM : renommer la zone sans
    // suivre les produits les laissait sur l'ancien nom (BL-324). Les deux
    // écritures passent ensemble ou pas du tout.
    const avant = db.prepare('SELECT nom FROM zones_stock WHERE id=?').get(req.params.id);
    if (!avant) return res.status(404).json({ error: 'Zone introuvable' });
    db.transaction(() => {
      db.prepare(`UPDATE zones_stock SET ${sets.join(',')} WHERE id=?`).run(...vals);
      if (nom !== undefined && nom.trim() !== avant.nom) {
        db.prepare('UPDATE stocks SET zone=? WHERE zone=?').run(nom.trim(), avant.nom);
      }
    })();
    res.json(db.prepare('SELECT * FROM zones_stock WHERE id=?').get(req.params.id));
  } catch(e) {
    res.status(e.message.includes('UNIQUE') ? 409 : 500).json({ error: e.message.includes('UNIQUE') ? 'Zone déjà existante' : e.message });
  }
});

app.delete('/api/zones-stock/:id', (req, res) => {
  const zone = db.prepare('SELECT * FROM zones_stock WHERE id=?').get(req.params.id);
  if (!zone) return res.status(404).json({ error: 'Zone introuvable' });
  const count = db.prepare("SELECT COUNT(*) as n FROM stocks WHERE zone=?").get(zone.nom).n;
  if (count > 0) return res.status(409).json({ error: `Impossible : ${count} produit(s) dans cette zone. Déplace-les d'abord.` });
  db.prepare('DELETE FROM zones_stock WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

// ══════════════════════════════════════════════════════════════════════════════
// STOCKS
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/stocks', (_req, res) => {
  res.json(db.prepare(`
    SELECT s.*, s.dlc, p.nom AS produit_nom, p.marque, p.ingredient_id, p.contenance, p.unite, p.code_barres, p.pourcentage, p.rayon_id,
           a.nom AS ingredient_nom, COALESCE(p.icone, a.icone) AS icone, a.icone AS ingredient_icone, a.seuil_alerte, a.categorie, a.duree_conservation_jours AS ingredient_conservation_jours,
           ((s.packs_pleins*p.contenance)+s.unites_ouvert) AS total_unites,
           r.nom AS rayon_nom, r.emoji AS rayon_emoji,
           a.rayon_id AS ingredient_rayon_id, ir.nom AS ingredient_rayon_nom, ir.emoji AS ingredient_rayon_emoji
    FROM stocks s
    JOIN produits p ON p.id=s.produit_id
    LEFT JOIN ingredients a ON a.id=p.ingredient_id
    LEFT JOIN rayons r ON r.id=p.rayon_id
    LEFT JOIN rayons ir ON ir.id=a.rayon_id
    ORDER BY s.zone, p.nom
  `).all());
});

app.post('/api/stocks/:id/ajouter', (req, res) => {
  const { packs=0, unites=0, zone } = req.body; const { id } = req.params;
  const s=['packs_pleins=MAX(0,packs_pleins+?)','unites_ouvert=MAX(0,unites_ouvert+?)',"updated_at=datetime('now')"], v=[+packs,+unites];
  if (zone) { s.push('zone=?'); v.push(zone); } v.push(id);
  db.prepare(`UPDATE stocks SET ${s.join(',')} WHERE produit_id=?`).run(...v);
  const d = +packs+(+unites);
  if (d !== 0) db.prepare("INSERT INTO mouvements(produit_id,type,delta,source) VALUES(?,'ajout',?,'web')").run(id, d);
  res.json(db.prepare('SELECT * FROM stocks WHERE produit_id=?').get(id));
});

app.post('/api/stocks/:id/consommer', (req, res) => {
  const { id } = req.params; const src = req.body.source || 'web';
  const p = db.prepare('SELECT s.packs_pleins,s.unites_ouvert FROM stocks s WHERE s.produit_id=?').get(id);
  if (!p) return res.status(404).json({ error: 'Introuvable' });
  let { packs_pleins, unites_ouvert } = p;
  if (packs_pleins <= 0 && unites_ouvert <= 0) return res.status(422).json({ error: 'Stock vide' });
  if (unites_ouvert > 0) unites_ouvert--;
  else packs_pleins--;
  db.prepare("UPDATE stocks SET packs_pleins=?,unites_ouvert=?,updated_at=datetime('now') WHERE produit_id=?").run(packs_pleins, unites_ouvert, id);
  db.prepare("INSERT INTO mouvements(produit_id,type,delta,source) VALUES(?,'consommation',-1,?)").run(id, src);
  res.json({ stock: db.prepare('SELECT * FROM stocks WHERE produit_id=?').get(id) });
});

app.patch('/api/stocks/:id/dlc', (req, res) => {
  const { dlc } = req.body;
  db.prepare("UPDATE stocks SET dlc=? WHERE produit_id=?").run(dlc || null, req.params.id);
  res.json({ ok: true });
});

app.post('/api/stocks/:id/corriger', (req, res) => {
  const { packs_pleins=0, unites_ouvert=0, zone } = req.body; const { id } = req.params;
  const s=['packs_pleins=?','unites_ouvert=?',"updated_at=datetime('now')"], v=[+packs_pleins,+unites_ouvert];
  if (zone) { s.push('zone=?'); v.push(zone); } v.push(id);
  db.prepare(`UPDATE stocks SET ${s.join(',')} WHERE produit_id=?`).run(...v);
  db.prepare("INSERT INTO mouvements(produit_id,type,delta,source) VALUES(?,'correction',0,'web')").run(id);
  res.json(db.prepare('SELECT * FROM stocks WHERE produit_id=?').get(id));
});

// ══════════════════════════════════════════════════════════════════════════════
// IOT
// ══════════════════════════════════════════════════════════════════════════════
app.post('/api/iot/scan', (req, res) => {
  const { code_barres } = req.body;
  if (!code_barres) return res.status(400).json({ error: 'code_barres requis' });
  const p = db.prepare('SELECT p.*,s.packs_pleins,s.unites_ouvert,s.zone FROM produits p LEFT JOIN stocks s ON s.produit_id=p.id WHERE p.id=?').get(findProduitIdByCode(code_barres));
  if (!p) return res.status(404).json({ error: 'Code-barres inconnu', code_barres });
  let { packs_pleins, unites_ouvert, contenance } = p; let pd = false;
  unites_ouvert -= 1;
  if (unites_ouvert < 0) {
    if (packs_pleins <= 0) return res.status(422).json({ error: 'Stock vide', produit_nom: p.nom });
    packs_pleins--; unites_ouvert += contenance; pd = true;
  }
  db.prepare("UPDATE stocks SET packs_pleins=?,unites_ouvert=?,updated_at=datetime('now') WHERE produit_id=?").run(packs_pleins, unites_ouvert, p.id);
  db.prepare("INSERT INTO mouvements(produit_id,type,delta,source) VALUES(?,'consommation',-1,'iot')").run(p.id);
  res.json({ ok: true, produit_nom: p.nom, packs_pleins, unites_ouvert, pack_deballe: pd, zone: p.zone });
});

// ══════════════════════════════════════════════════════════════════════════════
// MOUVEMENTS
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/mouvements', (_req, res) => {
  res.json(db.prepare(`
    SELECT m.*, p.nom AS produit_nom, a.icone
    FROM mouvements m JOIN produits p ON p.id=m.produit_id LEFT JOIN ingredients a ON a.id=p.ingredient_id
    ORDER BY m.created_at DESC LIMIT 100
  `).all());
});

// ══════════════════════════════════════════════════════════════════════════════
// UNITÉS
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/unites', (_req, res) => {
  res.json(db.prepare('SELECT * FROM unites ORDER BY label').all());
});
// Inventaire des unités réellement écrites en base, avec leur nombre
// d'utilisations et ce qu'elles deviendraient. NE MODIFIE RIEN : la fiche
// demande que Baptiste valide la correspondance sur ses vraies données
// avant qu'on y touche.
app.get('/api/unites/inventaire', (_req, res) => {
  try {
    const lignes = db.prepare(`
      SELECT unite, COUNT(*) AS n
      FROM recette_ingredients
      WHERE TRIM(COALESCE(unite,'')) <> ''
      GROUP BY unite
      ORDER BY n DESC, unite
    `).all();
    res.json(lignes.map(l => {
      const canon = uniteCanon(l.unite);
      return {
        unite: l.unite,
        n: l.n,
        canon,
        change: canon !== l.unite,
        connue: _UNITE_INDEX.has(normUnite(l.unite)),
      };
    }));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Applique la correspondance sur l'existant. Déclenché à la main depuis la
// page Sauvegarde, jamais au démarrage : c'est une écriture sur les
// recettes de Baptiste, elle doit être voulue.
app.post('/api/unites/normaliser', (_req, res) => {
  try {
    const lignes = db.prepare(`
      SELECT unite, COUNT(*) AS n FROM recette_ingredients
      WHERE TRIM(COALESCE(unite,'')) <> '' GROUP BY unite
    `).all();
    const maj = db.prepare('UPDATE recette_ingredients SET unite=? WHERE unite=?');
    const faits = [];
    const tx = db.transaction(() => {
      lignes.forEach(l => {
        const canon = uniteCanon(l.unite);
        if (canon !== l.unite) { maj.run(canon, l.unite); faits.push({ de: l.unite, vers: canon, n: l.n }); }
      });
    });
    tx();
    res.json({ ok: true, corrigees: faits.reduce((t, f) => t + f.n, 0), details: faits });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Durees d'etape sous la minute, a corriger ou a verifier. NE MODIFIE RIEN.
app.get('/api/minuteurs/inventaire', (_req, res) => {
  res.json(db.prepare(`SELECT e.id, e.titre, e.texte, e.timer, r.nom AS recette
      FROM recette_etapes e JOIN recettes r ON r.id = e.recette_id
      WHERE e.timer BETWEEN 1 AND 59 ORDER BY NORM(r.nom), e.position`).all()
    .map(e => ({ ...e, etat: minuteurSuspect(e.timer, e.texte) }))
    .filter(e => e.etat)
    .map(({ etat, ...e }) => ({ ...e, sur: etat === 'sur' }))
    .sort((a, b) => b.sur - a.sur));
});
// Seules les durees choisies, et une seule fois : une fois corrigee, une duree
// fait au moins 60 secondes et n'est plus concernee.
app.post('/api/minuteurs/corriger', (req, res) => {
  if (!Array.isArray(req.body.ids)) return res.status(400).json({ error: 'aucune durée choisie' });
  const maj = db.prepare('UPDATE recette_etapes SET timer = timer * 60 WHERE id=? AND timer BETWEEN 1 AND 59');
  let corrigees = 0;
  db.transaction(() => req.body.ids.forEach(id => { corrigees += maj.run(id).changes; }))();
  res.json({ ok: true, corrigees });
});

app.post('/api/unites', (req, res) => {
  const { label } = req.body;
  if (!label?.trim()) return res.status(400).json({ error: 'label requis' });
  try {
    const i = db.prepare('INSERT INTO unites(label) VALUES(?)').run(label.trim());
    res.status(201).json(db.prepare('SELECT * FROM unites WHERE id=?').get(i.lastInsertRowid));
  } catch(e) { res.status(409).json({ error: 'Unité déjà existante' }); }
});
app.delete('/api/unites/:id', (req, res) => {
  db.prepare('DELETE FROM unites WHERE id=?').run(req.params.id);
  res.status(204).end();
});

// ══════════════════════════════════════════════════════════════════════════════
// RECETTES — helpers internes
// ══════════════════════════════════════════════════════════════════════════════
function getRecette(id) {
  const r = db.prepare('SELECT * FROM recettes WHERE id=?').get(id);
  if (!r) return null;
  r.tags        = JSON.parse(r.tags || '[]');
  r.favori      = !!r.favori;
  r.ingredients = db.prepare(`
    SELECT ri.*, COALESCE(i1.icone, i2.icone) as ingredient_icone,
           COALESCE(ri.ingredient_id, i2.id) as ingredient_id,
           COALESCE(i1.nom_pluriel, i2.nom_pluriel) as nom_pluriel
    FROM recette_ingredients ri
    LEFT JOIN ingredients i1 ON i1.id = ri.ingredient_id
    LEFT JOIN ingredients i2 ON NORM(i2.nom) = NORM(ri.nom) AND ri.ingredient_id IS NULL
    WHERE ri.recette_id=? ORDER BY ri.position
  `).all(id);
  // Conversion unité → grammes (informatif dans le détail recette)
  r.ingredients.forEach(ri => {
    ri.conversion_grammes = ri.type === 'sous_recette' ? null : convGrammes(ri.ingredient_id, ri.unite);
  });
  r.etapes      = db.prepare('SELECT * FROM recette_etapes WHERE recette_id=? ORDER BY position').all(id);
  return r;
}

// Lecture tolerante d'une quantite (BL-357) : « 0.5 », « 0,5 », « 1/2 »,
// « 1 1/2 », « ½ ». MEME REGLE que parseQty dans ui.html. null = vide, NaN =
// illisible. parseFloat seul lisait « 1/2 » comme 1 et « 0,5 » comme 0.
const QTY_SIGNES = { '½':'1/2','¼':'1/4','¾':'3/4','⅓':'1/3','⅔':'2/3','⅛':'1/8','⅜':'3/8','⅝':'5/8','⅞':'7/8' };
function parseQty(v) {
  const t = String(v ?? '').replace(/[½¼¾⅓⅔⅛⅜⅝⅞]/g, c => ' ' + QTY_SIGNES[c])
    .replace(/[⁄∕]/g, '/').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const f = t.match(/^(?:(\d+) )?(\d+) ?\/ ?(\d+)$/);
  let n = NaN;
  if (f) { if (+f[3]) n = (+f[1] || 0) + f[2] / f[3]; }
  else if (/^(\d+([.,]\d*)?|[.,]\d+)$/.test(t)) n = parseFloat(t.replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 1e10) / 1e10 : NaN;
}
// Pour calculer : une fourchette « 2-3 » compte pour sa borne basse.
function qtyNum(v) { const n = parseQty(v); return n === null || Number.isNaN(n) ? parseFloat(v) : n; }
// Ce qu'on ecrit en base : un nombre, ou le texte d'origine s'il n'en est pas un
// (« quelques », « 2-3 »), jamais devine.
function qtyCanon(v) {
  const n = parseQty(v);
  return n === null ? '' : Number.isNaN(n) ? String(v).trim() : String(n);
}

function expandIngredients(recetteId, portions, basePortions, depth) {
  depth = depth || 0;
  if (depth > 3) return [];
  const ingredients = db.prepare(`
    SELECT ri.*, COALESCE(i1.icone, i2.icone) as ingredient_icone,
           COALESCE(r1.nom, r2.nom) as rayon_nom,
           COALESCE(i1.id, i2.id) as ing_id,
           COALESCE(i1.toujours_dispo, i2.toujours_dispo, 0) as toujours_dispo
    FROM recette_ingredients ri
    LEFT JOIN ingredients i1 ON i1.id = ri.ingredient_id
    LEFT JOIN rayons r1 ON r1.id = i1.rayon_id
    LEFT JOIN ingredients i2 ON NORM(i2.nom) = NORM(ri.nom) AND ri.ingredient_id IS NULL
    LEFT JOIN rayons r2 ON r2.id = i2.rayon_id
    WHERE ri.recette_id=? ORDER BY ri.position
  `).all(recetteId);
  const result = [];
  const ratio  = basePortions > 0 ? portions / basePortions : 1;
  for (const ing of ingredients) {
    if (ing.type === 'sous_recette' && ing.sous_recette_id) {
      const sub = db.prepare('SELECT * FROM recettes WHERE id=?').get(ing.sous_recette_id);
      if (sub) {
        const q = qtyNum(ing.qty);
        const subPortions = q ? q * ratio : sub.portions;
        result.push(...expandIngredients(ing.sous_recette_id, subPortions, sub.portions, depth + 1));
        continue;
      }
    }
    // Sans changement de portions, un texte comme « 2-3 » reste lisible.
    const n = qtyNum(ing.qty);
    const scaledQty = Number.isNaN(n) || (ratio === 1 && Number.isNaN(parseQty(ing.qty)))
      ? ing.qty : String(Math.round(n * ratio * 1e6) / 1e6);
    result.push(Object.assign({}, ing, { qty: scaledQty }));
  }
  return result;
}

// Recherche un ingrédient par nom exact, nom_pluriel, ou alias (insensible à la casse)
// Les mots « utiles » d'un nom. MEME REGLE que `_ingMotsDoublon()` dans
// ui.html (BL-240) : ligatures depliees et accents retires par `norm()`, puis
// decoupe sur tout ce qui n'est ni lettre ni chiffre — l'apostrophe comprise,
// sinon « d'oeuf » resterait colle en « doeuf » —, pluriel retire, mots vides
// ecartes, et tri pour que l'ordre des mots ne compte pas.
const MOTS_VIDES = ['de','du','des','d','la','le','les','a','au','aux','en','et','l'];
function motsCles(nom) {
  return norm(nom).split(/[^a-z0-9]+/).filter(Boolean)
    .map(m => m.replace(/(s|x)$/, ''))
    .filter(m => m && !MOTS_VIDES.includes(m))
    .sort();
}
function cleNom(nom) { return motsCles(nom).join(' '); }

// LA COMPARAISON SE FAIT EN JAVASCRIPT, PLUS EN SQL, et c'est le coeur de
// BL-240. `LOWER()` de SQLite ne met en minuscules QUE LES LETTRES ASCII :
// mesure, `LOWER('ÉTÉ')` vaut `'ÉtÉ'` et `LOWER('Œuf')` vaut `'Œuf'`. Donc
// « œuf » ne retrouvait jamais « Œuf » et l'import d'une recette creait un
// doublon — tandis que « ŒUFS » retrouvait « Œufs » par pur accident, les
// lettres ASCII etant abaissees autour de la ligature qui ne bouge pas.
// Le catalogue fait quelques centaines de lignes : la comparaison est
// immediate, et elle devient enfin previsible.
function findIngByNameOrAlias(nom) {
  const cle = cleNom(nom);
  if (!cle) return null;
  for (const r of db.prepare('SELECT id, nom, nom_pluriel FROM ingredients').all()) {
    if (cleNom(r.nom) === cle) return { id: r.id };
    if (r.nom_pluriel && cleNom(r.nom_pluriel) === cle) return { id: r.id };
  }
  try {
    for (const a of db.prepare('SELECT ingredient_id AS id, alias FROM ingredient_aliases').all()) {
      if (cleNom(a.alias) === cle) return { id: a.id };
    }
  } catch(_) {}
  return null;
}

function saveIngredients(recetteId, ingredients) {
  db.prepare('DELETE FROM recette_ingredients WHERE recette_id=?').run(recetteId);
  const ins     = db.prepare('INSERT INTO recette_ingredients(recette_id,position,type,nom,qty,unite,sous_recette_id,note,ingredient_id) VALUES(?,?,?,?,?,?,?,?,?)');
  const autoAdd = db.prepare("INSERT OR IGNORE INTO ingredients(nom,categorie,seuil_alerte,icone,created_at) VALUES(?,?,?,?,datetime('now'))");
  (ingredients || []).forEach((ing, i) => {
    // Un seul lien selon le type de la ligne, voir nettoyerLiensRecettes().
    const estSous = ing.type === 'sous_recette';
    let ingredient_id = !estSous && ing.ingredient_id ? parseInt(ing.ingredient_id) : null;
    if (!estSous && ing.nom?.trim()) {
      // Cherche par nom, nom_pluriel ou alias avant de créer
      const found = findIngByNameOrAlias(ing.nom.trim());
      if (found) {
        ingredient_id = ingredient_id || found.id;
      } else {
        autoAdd.run(ing.nom.trim(), '', 1, '🥫');
        if (!ingredient_id) {
          const created = db.prepare('SELECT id FROM ingredients WHERE LOWER(TRIM(nom))=LOWER(TRIM(?)) LIMIT 1').get(ing.nom.trim());
          if (created) ingredient_id = created.id;
        }
      }
    }
    // Point unique de normalisation (BL-220) : les trois appelants de cette
    // fonction sont l'import Mealie, la création et la modification d'une
    // recette, donc tout ce qui entre passe ici.
    ins.run(recetteId, i, ing.type||'ingredient', ing.nom||'', qtyCanon(ing.qty), uniteCanon(ing.unite), (estSous && ing.sous_recette_id) || null, ing.note||'', ingredient_id||null);
  });
}

// Une duree d'etape est en SECONDES. Des recettes importees ont donne des
// minutes (« timer: 50 » pour 50 minutes de four). Rend, pour une duree sous
// la minute : 'sur' si le texte donne la meme duree en minutes, 'doute' s'il
// ne dit rien, null si la duree est bonne (texte en secondes compris).
function minuteurSuspect(timer, texte) {
  if (!(timer > 0 && timer < 60)) return null;
  const cite = unite => [...String(texte || '').matchAll(new RegExp(
    '(\\d+)(?:\\s*(?:à|a|-|–|ou)\\s*(\\d+))?\\s*(?:' + unite + ')(?![a-zà-ÿ])', 'gi'))]
    .some(m => timer >= +m[1] && timer <= +(m[2] || m[1]));
  if (cite('secondes?|sec|s')) return null;
  return cite('minutes?|mins?|mn') ? 'sur' : 'doute';
}

function saveEtapes(recetteId, etapes) {
  db.prepare('DELETE FROM recette_etapes WHERE recette_id=?').run(recetteId);
  const ins = db.prepare('INSERT INTO recette_etapes(recette_id,position,titre,texte,timer) VALUES(?,?,?,?,?)');
  (etapes || []).forEach((e, i) => {
    const timer = parseInt(e.timer) || 0;
    ins.run(recetteId, i, e.titre||'', e.texte||'', minuteurSuspect(timer, e.texte) === 'sur' ? timer * 60 : timer);
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// RECETTES — routes
// ══════════════════════════════════════════════════════════════════════════════

// Reprise des photos restees en URL externe (recettes importees avant le correctif
// du jeton Mealie). Le slug est recuperable dans recettes.source, renseigne a
// l'import : on redemande l'id Mealie, puis on telecharge l'image en local.
// A placer avant /api/recettes/:id, comme les routes d'import.
app.post('/api/recettes/reparer-photos-mealie', async (req, res) => {
  const { url: mealie_url, token } = req.body || {};
  if (!mealie_url) return res.status(400).json({ error: 'url requis' });
  const base    = String(mealie_url).replace(/\/$/, '');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const rows = db.prepare("SELECT id, nom, source FROM recettes WHERE photo LIKE 'http%'").all();
  const out  = { total: rows.length, reparees: 0, echecs: [] };
  for (const r of rows) {
    const slug = (r.source || '').split('/r/')[1]?.split(/[/?#]/)[0];
    if (!slug) { out.echecs.push({ id: r.id, nom: r.nom, raison: 'slug introuvable dans source' }); continue; }
    try {
      const meta = await fetch(`${base}/api/recipes/${encodeURIComponent(slug)}`, { headers });
      if (!meta.ok) { out.echecs.push({ id: r.id, nom: r.nom, raison: `Mealie ${meta.status}` }); continue; }
      const mealieId = (await meta.json())?.id;
      if (!mealieId) { out.echecs.push({ id: r.id, nom: r.nom, raison: 'id Mealie absent' }); continue; }
      const img = await fetch(`${base}/api/media/recipes/${mealieId}/images/original.webp`, { headers });
      if (!img.ok) { out.echecs.push({ id: r.id, nom: r.nom, raison: `image ${img.status}` }); continue; }
      const filename = `r${r.id}.webp`;
      fs.writeFileSync(path.join(PHOTOS_DIR, filename), Buffer.from(await img.arrayBuffer()));
      db.prepare('UPDATE recettes SET photo=? WHERE id=?').run(`/photos/${filename}`, r.id);
      out.reparees++;
    } catch (e) { out.echecs.push({ id: r.id, nom: r.nom, raison: e.message }); }
  }
  console.log(`[reparer-photos-mealie] ${out.reparees}/${out.total} reparee(s)`);
  res.json(out);
});

// IMPORTANT : les routes /import/mealie/* doivent être AVANT /api/recettes/:id
app.get('/api/recettes/import/mealie/search', async (req, res) => {
  const { url: mealie_url, q='', token } = req.query;
  if (!mealie_url) return res.status(400).json({ error: 'url requis' });
  try {
    const base    = mealie_url.replace(/\/$/, '');
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const search  = q ? `&search=${encodeURIComponent(q)}` : '';
    const PER_PAGE = 50;
    let page = 1, allItems = [], total = 0;
    do {
      const mRes = await fetch(`${base}/api/recipes?page=${page}&perPage=${PER_PAGE}${search}`, { headers });
      if (!mRes.ok) return res.status(mRes.status).json({ error: 'Mealie inaccessible' });
      const data = await mRes.json();
      total = data.total || 0;
      allItems = allItems.concat(data.items || []);
      page++;
    } while (allItems.length < total);
    res.json({
      total,
      items: allItems.map(r => ({
        slug:        r.slug,
        nom:         r.name,
        description: r.description || '',
        photo:       r.image ? `${base}${r.image}` : '',
      }))
    });
  } catch(e) {
    const detail = e.cause?.code || e.cause?.message || e.message;
    res.status(500).json({ error: `Impossible de joindre Mealie (${detail})` });
  }
});

app.post('/api/recettes/import/mealie', async (req, res) => {
  const { mealie_url, recipe_slug, api_token } = req.body;
  if (!mealie_url || !recipe_slug) return res.status(400).json({ error: 'mealie_url et recipe_slug requis' });
  try {
    const base    = mealie_url.replace(/\/$/, '');
    const headers = { 'Content-Type': 'application/json' };
    if (api_token) headers['Authorization'] = `Bearer ${api_token}`;
    const mRes    = await fetch(`${base}/api/recipes/${recipe_slug}`, { headers });
    if (!mRes.ok) return res.status(mRes.status).json({ error: `Mealie: ${await mRes.text()}` });
    const m       = await mRes.json();

    const parseDuration = d => {
      if (!d) return 0;
      if (typeof d === 'number') return d;
      const match = String(d).match(/PT(?:(\d+)H)?(?:(\d+)M)?/);
      return match ? (parseInt(match[1]||0)*60)+parseInt(match[2]||0) : 0;
    };

    const tags = [
      ...(m.tags||[]).map(t=>t.name?.toLowerCase()).filter(Boolean),
      ...(m.categories||[]).map(c=>c.name?.toLowerCase()).filter(Boolean),
    ].slice(0, 5);

    const ingredients = (m.recipeIngredient||[]).map((ing, i) => ({
      position: i, type: 'ingredient',
      nom:   ing.food?.name || ing.display || '',
      qty:   ing.quantity != null ? String(ing.quantity) : '',
      unite: ing.unit?.name || '',
      note:  ing.note || '',
      sous_recette_id: null,
    }));

    const etapes = (m.recipeInstructions||[]).map((s, i) => ({
      position: i, titre: s.title||'', texte: s.text||'', timer: 0,
    }));

    const existing = db.prepare('SELECT id FROM recettes WHERE nom=?').get(m.name);
    if (existing) return res.status(409).json({ error: `"${m.name}" existe déjà.`, existing_id: existing.id });

    syncTagsToTable(tags);
    const ins  = db.prepare('INSERT INTO recettes(nom,emoji,photo,description,portions,temps_prep,temps_cuisson,tags,favori,note,source) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
    const info = ins.run(
      m.name||'Recette importée', '🍽️',
      // Jamais d'URL externe ici : le champ `image` de Mealie contient souvent un
      // simple jeton de cache-busting (« 23GB », « kGfS ») et non un chemin, ce qui
      // produisait une adresse malformee du type http://host:30111kGfS. Le bloc de
      // telechargement ci-dessous est la seule source de verite : il ecrit la photo
      // en local puis fait l'UPDATE. recettes.photo ne contient donc que /photos/… .
      '',
      m.description||'',
      m.recipeYield ? parseInt(m.recipeYield)||2 : 2,
      parseDuration(m.prepTime),
      parseDuration(m.performTime||m.cookTime),
      JSON.stringify(tags), 0,
      m.rating ? Math.round(parseFloat(m.rating)) : 0,
      m.orgURL || `${base}/g/home/r/${recipe_slug}`
    );
    saveIngredients(info.lastInsertRowid, ingredients);
    saveEtapes(info.lastInsertRowid, etapes);

    // Télécharger la photo depuis Mealie
    const imgRef  = (typeof m.image === 'string' && (m.image.startsWith('/') || m.image.startsWith('http'))) ? m.image : '';
    const imgPath = imgRef || (m.id ? `/api/media/recipes/${m.id}/images/original.webp` : '');
    if (imgPath) {
      try {
        const imgUrl = imgPath.startsWith('http') ? imgPath : `${base}${imgPath}`;
        console.log('[import/mealie] téléchargement photo :', imgUrl);
        const imgRes = await fetch(imgUrl, { headers });
        console.log('[import/mealie] photo status :', imgRes.status);
        if (imgRes.ok) {
          const filename = `r${info.lastInsertRowid}.webp`;
          fs.writeFileSync(path.join(PHOTOS_DIR, filename), Buffer.from(await imgRes.arrayBuffer()));
          db.prepare('UPDATE recettes SET photo=? WHERE id=?').run(`/photos/${filename}`, info.lastInsertRowid);
          console.log('[import/mealie] photo sauvegardée :', filename);
        } else {
          console.error('[import/mealie] photo refusée :', imgRes.status);
        }
      } catch(imgErr) {
        console.error('[import/mealie] photo erreur :', imgErr.message, imgErr.cause?.code || '');
      }
    }

    res.status(201).json({ message: `"${m.name}" importée`, recette: getRecette(info.lastInsertRowid) });
  } catch(e) {
    console.error('[import/mealie]', e);
    const detail = e.cause?.code || e.cause?.message || e.message;
    res.status(500).json({ error: `Erreur import Mealie (${detail})` });
  }
});

app.get('/api/recettes', (_req, res) => {
  const rows = db.prepare(`
    SELECT r.*,
      COUNT(DISTINCT ri.id) AS nb_ingredients,
      COUNT(DISTINCT re.id) AS nb_etapes,
      GROUP_CONCAT(ri.nom, '|') AS ingredients_text
    FROM recettes r
    LEFT JOIN recette_ingredients ri ON ri.recette_id=r.id AND ri.type != 'sous_recette'
    LEFT JOIN recette_etapes      re ON re.recette_id=r.id
    GROUP BY r.id ORDER BY r.updated_at DESC
  `).all();
  // « Fois cuisinee » (BL-341) : les repas du Menu dont la date est passee.
  // Lien par id ; par nom pour les repas planifies avant `recette_id`.
  const parId = new Map(), parNom = new Map();
  db.prepare(`SELECT recette_id AS rid, NORM(nom) AS nom, COUNT(*) AS n FROM menu
              WHERE date < date('now','localtime') GROUP BY recette_id, NORM(nom)`).all()
    .forEach(m => {
      const [map, cle] = m.rid ? [parId, m.rid] : [parNom, m.nom];
      map.set(cle, (map.get(cle) || 0) + m.n);
    });
  rows.forEach(r => {
    r.tags = JSON.parse(r.tags||'[]'); r.favori = !!r.favori;
    r.nb_cuisinee = (parId.get(r.id) || 0) + (parNom.get(norm(r.nom)) || 0);
  });
  res.json(rows);
});

app.get('/api/ingredients/usedIn', (_req, res) => {
  // Résolution fiable : ingredient_id en priorité, fallback sur le nom
  // La comparaison des noms se fait ici et non par une jointure SQL sur NORM() :
  // SQLite rappelait cette fonction pour chaque couple ligne x ingredient, soit
  // 4 a 7 s pendant lesquelles tout le serveur etait bloque.
  const idsParNom = new Map();   // nom normalise -> ids (plusieurs si homonymes)
  db.prepare('SELECT id, nom FROM ingredients').all().forEach(({ id, nom }) => {
    const cle = norm(nom);
    if (idsParNom.has(cle)) idsParNom.get(cle).push(id);
    else idsParNom.set(cle, [id]);
  });
  const rows = db.prepare(`
    SELECT ingredient_id, nom, recette_id FROM recette_ingredients
    WHERE nom IS NOT NULL AND nom != '' AND type != 'sous_recette'
  `).all();
  const map = {};
  rows.forEach(({ ingredient_id, nom, recette_id }) => {
    const ids = ingredient_id !== null ? [ingredient_id] : (idsParNom.get(norm(nom)) || []);
    ids.forEach(id => {
      if (!map[id]) map[id] = [];
      if (!map[id].includes(recette_id)) map[id].push(recette_id);
    });
  });
  res.json(map);
});

app.get('/api/recettes/:id', (req, res) => {
  const r = getRecette(req.params.id);
  if (!r) return res.status(404).json({ error: 'Recette introuvable' });
  res.json(r);
});

app.post('/api/recettes', (req, res) => {
  const { nom, emoji='🍽️', photo='', description='', portions=2,
          temps_prep=0, temps_cuisson=0, tags=[], favori=false,
          note=0, source='', remarque='', ingredients=[], etapes=[] } = req.body;
  if (!nom?.trim()) return res.status(400).json({ error: 'nom requis' });
  const normTags = normalizeTags(tags);
  syncTagsToTable(normTags);
  const photoUrl = photoToFile(photo, 'rec');
  const ins  = db.prepare('INSERT INTO recettes(nom,emoji,photo,description,portions,temps_prep,temps_cuisson,tags,favori,note,source,remarque) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
  const info = ins.run(nom.trim(), emoji, photoUrl, description, portions, temps_prep, temps_cuisson, JSON.stringify(normTags), favori?1:0, note, source, remarque);
  saveIngredients(info.lastInsertRowid, ingredients);
  saveEtapes(info.lastInsertRowid, etapes);
  res.status(201).json(getRecette(info.lastInsertRowid));
});

app.patch('/api/recettes/:id', (req, res) => {
  const id = req.params.id;
  if (!db.prepare('SELECT id FROM recettes WHERE id=?').get(id)) return res.status(404).json({ error: 'Introuvable' });
  const sets=[], vals=[];
  ['nom','emoji','photo','description','portions','temps_prep','temps_cuisson','favori','note','source','remarque'].forEach(k => {
    if (req.body[k] === undefined) return;
    let v = req.body[k];
    if (k === 'favori') v = v ? 1 : 0;
    if (k === 'photo')  v = photoToFile(v, `rec${id}`);  // base64 -> fichier
    sets.push(k+'=?'); vals.push(v);
  });
  if (req.body.tags !== undefined) { const normTags = normalizeTags(req.body.tags); syncTagsToTable(normTags); sets.push('tags=?'); vals.push(JSON.stringify(normTags)); }
  sets.push("updated_at=datetime('now')");
  if (sets.length > 1) { vals.push(id); db.prepare(`UPDATE recettes SET ${sets.join(',')} WHERE id=?`).run(...vals); }
  if (req.body.ingredients !== undefined) saveIngredients(id, req.body.ingredients);
  if (req.body.etapes      !== undefined) saveEtapes(id, req.body.etapes);
  res.json(getRecette(id));
});

app.delete('/api/recettes/:id', (req, res) => {
  const used = db.prepare('SELECT COUNT(*) as n FROM recette_ingredients WHERE sous_recette_id=?').get(req.params.id).n;
  if (used > 0) return res.status(409).json({ error: `Utilisée comme sous-recette dans ${used} recette(s).` });
  // Un repas planifie garde son nom mais perd son lien : `menu.recette_id` n'a
  // pas de ON DELETE, la suppression echouait donc (erreur 500) des que la
  // recette figurait au Menu.
  db.transaction(() => {
    db.prepare('UPDATE menu SET recette_id=NULL WHERE recette_id=?').run(req.params.id);
    db.prepare('DELETE FROM recettes WHERE id=?').run(req.params.id);
  })();
  res.status(204).end();
});

app.post('/api/recettes/:id/favori', (req, res) => {
  const r = db.prepare('SELECT * FROM recettes WHERE id=?').get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Introuvable' });
  const newVal = r.favori ? 0 : 1;
  db.prepare("UPDATE recettes SET favori=?,updated_at=datetime('now') WHERE id=?").run(newVal, req.params.id);
  res.json({ favori: !!newVal });
});

app.post('/api/recettes/:id/note', (req, res) => {
  const { note } = req.body;
  if (note === undefined || note < 0 || note > 5) return res.status(400).json({ error: 'note entre 0 et 5' });
  db.prepare("UPDATE recettes SET note=?,updated_at=datetime('now') WHERE id=?").run(note, req.params.id);
  res.json({ note });
});

app.get('/api/recettes/:id/courses', (req, res) => {
  const r = db.prepare('SELECT * FROM recettes WHERE id=?').get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Introuvable' });
  const portions = parseInt(req.query.portions) || r.portions;
  res.json({ recette_id: r.id, nom: r.nom, photo: r.photo||null, portions, ingredients: expandIngredients(r.id, portions, r.portions) });
});

// ══════════════════════════════════════════════════════════════════════════════
// MENU
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/menu', (_req, res) => {
  const rows = db.prepare("SELECT * FROM menu ORDER BY date, CASE type WHEN 'p' THEN 0 WHEN 'd' THEN 1 WHEN 'g' THEN 2 WHEN 'n' THEN 3 ELSE 4 END, position, id").all();
  const grouped = {};
  for (const r of rows) {
    if (!grouped[r.date]) grouped[r.date] = [];
    grouped[r.date].push({ id: r.id, n: r.nom, t: r.type, portions: r.portions, e: r.emoji || '🍽️', note: r.note || '', photo: r.photo || null, rid: r.recette_id || null });
  }
  res.json(grouped);
});

app.post('/api/menu', (req, res) => {
  const { date, n, t = 'n', portions = 2, e = '🍽️', note = '', photo = null, rid = null } = req.body;
  if (!date || !n) return res.status(400).json({ error: 'date et nom requis' });
  const r = db.prepare('INSERT INTO menu (date,nom,type,portions,emoji,note,photo,recette_id) VALUES (?,?,?,?,?,?,?,?)').run(date, n, t, portions, e || '🍽️', note || '', photo, rid || null);
  res.json({ id: r.lastInsertRowid });
});

// ── Reprise des dates du menu (BL-223) ───────────────────────────
// Place AVANT /api/menu/:id : un segment fixe doit passer avant un parametre.
function reglageLire(cle) {
  try { return db.prepare('SELECT valeur FROM reglages WHERE cle=?').get(cle)?.valeur || null; }
  catch (_) { return null; }
}

// Ne modifie rien : dit seulement ce qu'il y a et ce que ça deviendrait.
app.get('/api/menu/inventaire-dates', (_req, res) => {
  try {
    const fait = reglageLire('menu_dates_recalees');
    const lignes = db.prepare(`
      SELECT date, COUNT(*) AS n FROM menu GROUP BY date ORDER BY date
    `).all();
    const total = lignes.reduce((t, l) => t + l.n, 0);
    const decale = d => {
      const [a, m, j] = String(d).split('-').map(Number);
      if (!a || !m || !j) return null;                 // date illisible : on n'y touche pas
      const t = new Date(Date.UTC(a, m - 1, j + 1));   // UTC : pas d'heure d'ete en jeu
      return t.toISOString().slice(0, 10);
    };
    res.json({
      deja_fait: fait,
      total,
      jours: lignes.length,
      premier: lignes[0]?.date || null,
      dernier: lignes[lignes.length - 1]?.date || null,
      illisibles: lignes.filter(l => decale(l.date) === null).map(l => l.date),
      exemples: lignes.slice(0, 8).map(l => ({ de: l.date, vers: decale(l.date), n: l.n })),
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Applique le decalage de +1 jour. Déclenché à la main depuis la page
// Sauvegarde, jamais au démarrage : c'est une écriture sur les données de
// Baptiste, elle doit être voulue. Et une seule fois : voir l'en-tête.
app.post('/api/menu/recaler-dates', (_req, res) => {
  try {
    const fait = reglageLire('menu_dates_recalees');
    if (fait) return res.status(409).json({ error: 'déjà fait le ' + fait, deja_fait: fait });
    const lignes = db.prepare('SELECT id, date FROM menu').all();
    let corrigees = 0, ignorees = 0;
    const maj = db.prepare('UPDATE menu SET date=? WHERE id=?');
    const tx = db.transaction(() => {
      lignes.forEach(l => {
        const [a, m, j] = String(l.date).split('-').map(Number);
        if (!a || !m || !j) { ignorees++; return; }
        const t = new Date(Date.UTC(a, m - 1, j + 1));
        maj.run(t.toISOString().slice(0, 10), l.id);
        corrigees++;
      });
      db.prepare('INSERT OR REPLACE INTO reglages(cle, valeur) VALUES(?,?)')
        .run('menu_dates_recalees', new Date().toISOString().slice(0, 10));
    });
    tx();
    res.json({ ok: true, corrigees, ignorees });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Retire d'un coup les repas ajoutes par une semaine type (« Annuler »).
// Uniquement les identifiants recus : rien d'autre n'est touche.
app.post('/api/menu/retirer', (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids.map(Number).filter(Number.isInteger) : [];
  const del = db.prepare('DELETE FROM menu WHERE id=?');
  let n = 0;
  db.transaction(() => { ids.forEach(id => { n += del.run(id).changes; }); })();
  res.json({ ok: true, retires: n });
});

app.put('/api/menu/:id', (req, res) => {
  const { date, n, t, portions, e, note, photo, position, rid } = req.body;
  const fields = [], vals = [];
  if (date     !== undefined) { fields.push('date=?');     vals.push(date); }
  if (n        !== undefined) { fields.push('nom=?');      vals.push(n); }
  if (t        !== undefined) { fields.push('type=?');     vals.push(t); }
  if (portions !== undefined) { fields.push('portions=?'); vals.push(portions); }
  if (e        !== undefined) { fields.push('emoji=?');    vals.push(e); }
  if (note     !== undefined) { fields.push('note=?');     vals.push(note); }
  if (photo    !== undefined) { fields.push('photo=?');    vals.push(photo); }
  if (position !== undefined) { fields.push('position=?'); vals.push(position); }
  if (rid      !== undefined) { fields.push('recette_id=?'); vals.push(rid || null); }
  if (!fields.length) return res.json({ ok: true });
  vals.push(req.params.id);
  db.prepare(`UPDATE menu SET ${fields.join(',')} WHERE id=?`).run(...vals);
  res.json({ ok: true });
});

app.delete('/api/menu/:id', (req, res) => {
  db.prepare('DELETE FROM menu WHERE id=?').run(req.params.id);
  res.status(204).end();
});

// ══════════════════════════════════════════════════════════════════════════════
// SEMAINES TYPES (BL-270)
// ══════════════════════════════════════════════════════════════════════════════
const REPAS_TYPES = ['p', 'd', 'g', 'n', 'a'];   // ordre d'affichage dans la journee

// Case qui est un simple ingredient (emoji carotte, sans recette) : sa photo.
function photoIngredientSeul(c) {
  if (c.rid || c.e !== '🥕') return null;
  const i = findIngByNameOrAlias(c.n);
  const icone = i && db.prepare('SELECT icone FROM ingredients WHERE id=?').get(i.id).icone;
  return /^(https?:|\/)/.test(icone || '') ? icone : null;
}

function semaineTypeRepas(id) {
  return db.prepare(`
    SELECT s.jour, s.type AS t, s.nature, s.portions, s.emoji AS e, s.recette_id AS rid,
           COALESCE(r.nom, s.nom) AS n, r.photo
    FROM semaine_type_repas s LEFT JOIN recettes r ON r.id = s.recette_id
    WHERE s.semaine_type_id=?`).all(id)
    .map(c => ({ ...c, supprimee: c.nature === 'recette' && !c.rid, photo: c.photo || photoIngredientSeul(c) }))
    .sort((a, b) => a.jour - b.jour || REPAS_TYPES.indexOf(a.t) - REPAS_TYPES.indexOf(b.t));
}
function semaineType(id) {
  const s = db.prepare('SELECT id, nom FROM semaines_types WHERE id=?').get(id);
  return s ? { ...s, repas: semaineTypeRepas(s.id) } : null;
}
function caseValide(jour, t) {
  return Number.isInteger(jour) && jour >= 0 && jour <= 6 && REPAS_TYPES.includes(t);
}

app.get('/api/semaines-types', (_req, res) => {
  res.json(db.prepare('SELECT id FROM semaines_types ORDER BY NORM(nom), id').all().map(s => semaineType(s.id)));
});

// `copie_de` : duplique une semaine existante, cases comprises.
app.post('/api/semaines-types', (req, res) => {
  const nom = String(req.body.nom || '').trim();
  if (!nom) return res.status(400).json({ error: 'nom requis' });
  const source = req.body.copie_de;
  if (source && !semaineType(source)) return res.status(404).json({ error: 'Semaine type introuvable' });
  let id;
  db.transaction(() => {
    id = db.prepare('INSERT INTO semaines_types(nom) VALUES(?)').run(nom).lastInsertRowid;
    if (source) db.prepare(`INSERT INTO semaine_type_repas
      (semaine_type_id,jour,type,nature,recette_id,nom,emoji,portions,regle)
      SELECT ?,jour,type,nature,recette_id,nom,emoji,portions,regle
      FROM semaine_type_repas WHERE semaine_type_id=?`).run(id, source);
  })();
  res.status(201).json(semaineType(id));
});

app.patch('/api/semaines-types/:id', (req, res) => {
  const nom = String(req.body.nom || '').trim();
  if (!nom) return res.status(400).json({ error: 'nom requis' });
  const r = db.prepare('UPDATE semaines_types SET nom=? WHERE id=?').run(nom, req.params.id);
  if (!r.changes) return res.status(404).json({ error: 'Semaine type introuvable' });
  res.json({ ok: true });
});

app.delete('/api/semaines-types/:id', (req, res) => {
  db.prepare('DELETE FROM semaines_types WHERE id=?').run(req.params.id);
  res.status(204).end();
});

// Remplit (ou remplace) une case.
app.put('/api/semaines-types/:id/cases/:jour/:t', (req, res) => {
  const jour = Number(req.params.jour), t = req.params.t;
  if (!caseValide(jour, t)) return res.status(400).json({ error: 'case invalide' });
  if (!semaineType(req.params.id)) return res.status(404).json({ error: 'Semaine type introuvable' });
  const rid = req.body.rid || null, n = String(req.body.n || '').trim();
  if (!n) return res.status(400).json({ error: 'recette ou note requise' });
  if (rid && !db.prepare('SELECT 1 FROM recettes WHERE id=?').get(rid)) return res.status(400).json({ error: 'Recette introuvable' });
  const portions = Math.max(1, Math.min(20, parseInt(req.body.portions, 10) || 2));
  db.prepare(`INSERT INTO semaine_type_repas (semaine_type_id,jour,type,nature,recette_id,nom,emoji,portions)
    VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(semaine_type_id,jour,type) DO UPDATE SET
      nature=excluded.nature, recette_id=excluded.recette_id, nom=excluded.nom,
      emoji=excluded.emoji, portions=excluded.portions, regle=NULL`)
    .run(req.params.id, jour, t, rid ? 'recette' : 'libre', rid, n, req.body.e || '', portions);
  res.json(semaineType(req.params.id));
});

app.delete('/api/semaines-types/:id/cases/:jour/:t', (req, res) => {
  db.prepare('DELETE FROM semaine_type_repas WHERE semaine_type_id=? AND jour=? AND type=?')
    .run(req.params.id, Number(req.params.jour), req.params.t);
  res.json(semaineType(req.params.id));
});

// Copie une semaine type dans le Menu, en UNE transaction : tout ou rien.
// La regle « ne remplir que les cases vides » est decidee ICI et non dans le
// navigateur, pour rester juste si deux appareils appliquent en meme temps.
// Avec `simuler`, le meme calcul est rendu sans rien ecrire : l'apercu ne peut
// donc pas annoncer autre chose que ce qui sera fait.
//   lundi       : 'AAAA-MM-JJ', le lundi de la semaine visee
//   aujourdhui  : la date du telephone (le conteneur peut etre en UTC)
//   jours       : jours retenus (0 a 6) ; absent = tous
app.post('/api/semaines-types/:id/appliquer', (req, res) => {
  const { lundi, aujourdhui, jours, simuler } = req.body;
  const estDate = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
  if (!estDate(lundi) || !estDate(aujourdhui)) return res.status(400).json({ error: 'date invalide' });
  const [a, m, j] = lundi.split('-').map(Number);
  // UTC de bout en bout : on ne fait qu'ajouter des jours, aucune heure d'ete.
  const jourDe = i => new Date(Date.UTC(a, m - 1, j + i));
  if (jourDe(0).getUTCDay() !== 1) return res.status(400).json({ error: 'la semaine doit commencer un lundi' });
  const semaine = semaineType(req.params.id);
  if (!semaine) return res.status(404).json({ error: 'Semaine type introuvable' });

  const detail = [], ids = [];
  const occupe = db.prepare('SELECT 1 FROM menu WHERE date=? AND type=?');
  const ins = db.prepare('INSERT INTO menu (date,nom,type,portions,emoji,note,photo,recette_id) VALUES (?,?,?,?,?,?,?,?)');
  db.transaction(() => {
    semaine.repas.forEach(c => {
      const date = jourDe(c.jour).toISOString().slice(0, 10);
      const statut = Array.isArray(jours) && !jours.includes(c.jour) ? 'decoche'
        : date < aujourdhui       ? 'passe'
        : c.supprimee             ? 'supprimee'
        : c.nature === 'regle'    ? 'non_gere'
        : occupe.get(date, c.t)   ? 'occupe'
        : 'ajoute';
      detail.push({ jour: c.jour, date, t: c.t, n: c.n, statut });
      if (statut === 'ajoute' && !simuler) {
        ids.push(ins.run(date, c.n, c.t, c.portions, c.e || '🍽️', '', c.rid ? null : c.photo, c.rid).lastInsertRowid);
      }
    });
  })();
  res.json({ ajoutes: ids, detail });
});

// ══════════════════════════════════════════════════════════════════════════════
// COURSES
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/courses', (_req, res) => {
  const items = db.prepare(`
    SELECT ci.*, COALESCE(i.nom, ci.nom) AS resolved_nom,
           -- ci.icone est une COPIE prise a l'ajout : elle masquait la photo
           -- actuelle du produit quand on la changeait ensuite (BL-184). Elle
           -- passe en dernier, pour les articles libres sans lien.
           COALESCE(i.icone, p.icone, ci.icone) AS resolved_icone,
           COALESCE(rv.nom, ci.rayon) AS resolved_rayon
    FROM courses_items ci
    LEFT JOIN ingredients i ON i.id = ci.ingredient_id
    LEFT JOIN produits    p ON p.id = ci.produit_id
    LEFT JOIN rayons rv ON rv.id = i.rayon_id
    ORDER BY ci.id DESC
  `).all().map(r => ({
    id: r.id, n: r.resolved_nom, icone: r.resolved_icone||null, m: r.marchand, r: r.resolved_rayon||'Autre',
    qty: r.qty, unit: r.unite||'', done: !!r.done, origin: r.origin||'manuel',
    recipeId: r.recipe_id||null, ingredientId: r.ingredient_id||null, produitId: r.produit_id||null,
    introuvable: !!r.introuvable, introuvableChez: r.introuvable_chez||null, introuvableLe: r.introuvable_le||null
  }));
  const recipes = db.prepare(`
    SELECT cr.recipe_id, cr.nom, COALESCE(r.photo, cr.photo) AS photo, cr.portions
    FROM courses_recipes cr
    LEFT JOIN recettes r ON CAST(r.id AS TEXT) = cr.recipe_id
  `).all().map(r => ({
    id: r.recipe_id, nom: r.nom, photo: r.photo||null, portions: r.portions
  }));
  res.json({ items, recipes });
});

app.post('/api/courses/items', (req, res) => {
  const { n, icone=null, m='drive', r='Autre', qty=1, unit='', done=false, origin='manuel', recipeId=null, produitId=null } = req.body;
  let { ingredientId=null } = req.body;
  if (!n) return res.status(400).json({ error: 'nom requis' });
  // Saisie libre non sélectionnée dans les suggestions : on tente quand même de
  // retrouver l'ingrédient officiel par nom, nom_pluriel ou alias (ex: "mais" → "Maïs")
  if (!ingredientId) {
    const found = findIngByNameOrAlias(n);
    if (found) ingredientId = found.id;
  }
  let resolved = { nom: n, icone, rayon: r };
  if (ingredientId) {
    const ing = db.prepare(`
      SELECT i.nom AS nom, i.icone AS icone, rv.nom AS rayon
      FROM ingredients i LEFT JOIN rayons rv ON rv.id = i.rayon_id
      WHERE i.id = ?
    `).get(ingredientId);
    if (ing) resolved = { nom: ing.nom || n, icone: ing.icone || icone, rayon: ing.rayon || r };
  }

  // BL-143 : le meme article ajoute deux fois incremente la ligne existante au
  // lieu d'en creer une seconde. Une ligne de recette est liee a sa recette et
  // disparait avec elle : on n'y fusionne rien, et un ajout venant d'une recette
  // garde sa propre ligne. Une ligne deja cochee non plus : elle appartient aux
  // courses en cours de validation. L'unite doit correspondre, sinon on
  // additionnerait 1 kg avec 2 pieces.
  const nomFusion = resolved.nom || n;
  if (origin !== 'recette' && !recipeId && !done) {
    const exist = db.prepare(`
      SELECT * FROM courses_items
      WHERE done = 0 AND origin <> 'recette' AND recipe_id IS NULL
        AND marchand = ?
        AND NORM(COALESCE(unite,'')) = NORM(?)
        AND ( (? IS NOT NULL AND produit_id    = ?)
           OR (? IS NOT NULL AND ingredient_id = ?)
           OR NORM(nom) = NORM(?) )
      ORDER BY id DESC LIMIT 1
    `).get(String(m), unit || '', produitId, produitId, ingredientId, ingredientId, nomFusion);
    if (exist) {
      const cumul = Math.round(((Number(exist.qty) || 1) + (Number(qty) || 1)) * 1e6) / 1e6;
      // On rajoute un article marque introuvable : c'est qu'on le veut. La
      // fusion efface donc l'etat, sinon la ligne resterait rangee dans le
      // groupe replie « Introuvables » (BL-236).
      db.prepare('UPDATE courses_items SET qty=?, introuvable=0, introuvable_chez=NULL, introuvable_le=NULL WHERE id=?')
        .run(cumul, exist.id);
      return res.json({
        id: exist.id, merged: true, qty: cumul,
        ingredientId: exist.ingredient_id, produitId: exist.produit_id,
        nom: exist.nom, icone: exist.icone, rayon: exist.rayon,
      });
    }
  }

  const result = db.prepare('INSERT INTO courses_items (nom,icone,marchand,rayon,qty,unite,done,origin,recipe_id,ingredient_id,produit_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(n, icone, m, r, qty, unit, done?1:0, origin, recipeId, ingredientId, produitId);
  res.json({ id: result.lastInsertRowid, merged: false, qty, ingredientId, produitId, nom: resolved.nom, icone: resolved.icone, rayon: resolved.rayon });
});

app.put('/api/courses/items/:id', (req, res) => {
  const { n, icone, m, r, qty, unit, done, origin, recipeId, ingredientId, produitId,
          introuvable, introuvableChez, introuvableLe } = req.body;
  const fields = [], vals = [];
  if (n            !== undefined) { fields.push('nom=?');          vals.push(n); }
  if (icone        !== undefined) { fields.push('icone=?');        vals.push(icone); }
  if (m            !== undefined) { fields.push('marchand=?');     vals.push(m); }
  if (r            !== undefined) { fields.push('rayon=?');        vals.push(r); }
  if (qty          !== undefined) { fields.push('qty=?');          vals.push(qty); }
  if (unit         !== undefined) { fields.push('unite=?');        vals.push(unit); }
  if (done         !== undefined) { fields.push('done=?');         vals.push(done?1:0); }
  if (origin       !== undefined) { fields.push('origin=?');       vals.push(origin); }
  if (recipeId     !== undefined) { fields.push('recipe_id=?');    vals.push(recipeId); }
  if (ingredientId !== undefined) { fields.push('ingredient_id=?');vals.push(ingredientId); }
  if (produitId    !== undefined) { fields.push('produit_id=?');   vals.push(produitId); }
  if (introuvable     !== undefined) { fields.push('introuvable=?');      vals.push(introuvable?1:0); }
  if (introuvableChez !== undefined) { fields.push('introuvable_chez=?'); vals.push(introuvableChez); }
  if (introuvableLe   !== undefined) { fields.push('introuvable_le=?');   vals.push(introuvableLe); }
  if (!fields.length) return res.json({ ok: true });
  vals.push(req.params.id);
  db.prepare(`UPDATE courses_items SET ${fields.join(',')} WHERE id=?`).run(...vals);
  res.json({ ok: true });
});

app.delete('/api/courses/items/:id', (req, res) => {
  db.prepare('DELETE FROM courses_items WHERE id=?').run(req.params.id);
  res.status(204).end();
});

app.post('/api/courses/recipes', (req, res) => {
  const { id, nom, photo=null, portions=2 } = req.body;
  if (!id || !nom) return res.status(400).json({ error: 'id et nom requis' });
  db.prepare('INSERT OR REPLACE INTO courses_recipes (recipe_id,nom,photo,portions) VALUES (?,?,?,?)').run(id, nom, photo, portions);
  res.json({ ok: true });
});

app.put('/api/courses/recipes/:id', (req, res) => {
  const { portions, qty_ratio } = req.body;
  db.transaction(() => {
    if (qty_ratio)             db.prepare('UPDATE courses_items SET qty=ROUND(qty*?,6) WHERE recipe_id=?').run(qty_ratio, req.params.id);
    if (portions !== undefined) db.prepare('UPDATE courses_recipes SET portions=? WHERE recipe_id=?').run(portions, req.params.id);
  })();
  res.json({ ok: true });
});

app.delete('/api/courses/recipes/:id', (req, res) => {
  db.transaction(() => {
    db.prepare('DELETE FROM courses_items WHERE recipe_id=?').run(req.params.id);
    db.prepare('DELETE FROM courses_recipes WHERE recipe_id=?').run(req.params.id);
  })();
  res.status(204).end();
});

// ══════════════════════════════════════════════════════════════════════════════
// RAYONS (référentiel global)
// ══════════════════════════════════════════════════════════════════════════════

app.get('/api/rayons', (_req, res) => {
  res.json(db.prepare('SELECT * FROM rayons ORDER BY id').all());
});

app.post('/api/rayons', (req, res) => {
  const { nom, emoji='📦', parent_id=null } = req.body;
  if (!nom?.trim()) return res.status(400).json({ error: 'nom requis' });
  try {
    const r = db.prepare('INSERT INTO rayons(nom,emoji,parent_id) VALUES(?,?,?)').run(nom.trim(), emoji, parent_id || null);
    res.status(201).json(db.prepare('SELECT * FROM rayons WHERE id=?').get(r.lastInsertRowid));
  } catch(e) {
    res.status(e.message.includes('UNIQUE') ? 409 : 500).json({ error: e.message.includes('UNIQUE') ? 'ce nom existe déjà' : e.message });
  }
});

app.post('/api/rayons/bulk-import', (req, res) => {
  const { rayons } = req.body;
  if (!Array.isArray(rayons)) return res.status(400).json({ error: 'rayons[] requis' });
  try {
    const ins = db.prepare('INSERT OR IGNORE INTO rayons(nom,emoji,parent_id,position) VALUES(?,?,?,?)');
    let imported = 0;   // rayons réellement créés, pas ceux qui existaient déjà
    db.transaction(() => {
      rayons.forEach((r, pi) => {
        imported += ins.run(r.nom.trim(), r.emoji || '📦', null, pi).changes;
        const parent = db.prepare('SELECT id FROM rayons WHERE nom=?').get(r.nom.trim());
        if (!parent) return;
        (r.children || []).forEach((c, ci) => {
          imported += ins.run(c.nom.trim(), c.emoji || '📦', parent.id, ci).changes;
          const child = db.prepare('SELECT id FROM rayons WHERE nom=?').get(c.nom.trim());
          if (!child) return;
          (c.children || []).forEach((g, gi) => {
            imported += ins.run(g.nom.trim(), g.emoji || '📦', child.id, gi).changes;
          });
        });
      });
    })();
    res.json({ ok: true, imported });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/rayons/:id/photo', (req, res) => {
  const { base64, mime } = req.body;
  if (!base64 || !mime) return res.status(400).json({ error: 'base64 et mime requis' });
  const ext = (mime.split('/')[1] || 'jpg').replace(/[^a-z0-9]/gi, '');
  const filename = `rayon_${req.params.id}_${Date.now()}.${ext}`;
  const filepath = path.join(PHOTOS_DIR, filename);
  try {
    fs.writeFileSync(filepath, Buffer.from(base64, 'base64'));
    const url = `/photos/${filename}`;
    db.prepare('UPDATE rayons SET icone=? WHERE id=?').run(url, req.params.id);
    res.json({ url });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.patch('/api/rayons/:id', (req, res) => {
  const f=[], v=[];
  ['nom','emoji','icone','parent_id','position'].forEach(k => { if (req.body[k] !== undefined) { f.push(k+'=?'); v.push(req.body[k]); } });
  // anti-cycle : parent_id ne peut pas créer de boucle
  if (req.body.parent_id && req.body.parent_id == req.params.id)
    return res.status(400).json({ error: 'Un rayon ne peut pas être son propre parent' });
  if (req.body.parent_id) {
    let cur = req.body.parent_id;
    for (let i = 0; i < 5; i++) {
      const p = db.prepare('SELECT parent_id FROM rayons WHERE id=?').get(cur);
      if (!p) break;
      if (p.parent_id == req.params.id) return res.status(400).json({ error: 'Cycle détecté dans la hiérarchie' });
      if (!p.parent_id) break;
      cur = p.parent_id;
    }
  }
  if (!f.length) return res.status(400).json({ error: 'Rien à modifier' });
  v.push(req.params.id);
  try {
    db.prepare(`UPDATE rayons SET ${f.join(',')} WHERE id=?`).run(...v);
    res.json(db.prepare('SELECT * FROM rayons WHERE id=?').get(req.params.id));
  } catch(e) {
    const pris = e.message.includes('UNIQUE');
    res.status(pris ? 409 : 500).json({ error: pris ? 'ce nom existe déjà' : e.message });
  }
});

app.put('/api/rayons/order', (req, res) => {
  const { order } = req.body;
  if (!Array.isArray(order)) return res.status(400).json({ error: 'order requis' });
  const upd = db.prepare('UPDATE rayons SET position=? WHERE id=?');
  db.transaction(() => { order.forEach(({ id, position }) => upd.run(position, id)); })();
  res.json({ ok: true });
});

app.delete('/api/rayons/:id', (req, res) => {
  const n_ing = db.prepare('SELECT COUNT(*) as n FROM ingredients WHERE rayon_id=?').get(req.params.id).n;
  if (n_ing > 0)
    return res.status(409).json({ error: `Rayon utilisé par ${n_ing} ingrédient(s)` });
  try {
    db.transaction(() => {
      // Les liens marchand_rayons ne sont qu'une association (le marchand n'est pas supprimé) :
      // on les retire au lieu de bloquer la suppression du rayon.
      db.prepare('DELETE FROM marchand_rayons WHERE rayon_id=?').run(req.params.id);
      // Les sous-rayons remontent au niveau racine plutôt que de bloquer la suppression.
      db.prepare('UPDATE rayons SET parent_id=NULL WHERE parent_id=?').run(req.params.id);
      // Un produit rangé dans ce rayon perd juste cette info de classement, pas le produit lui-même.
      db.prepare('UPDATE produits SET rayon_id=NULL WHERE rayon_id=?').run(req.params.id);
      db.prepare('DELETE FROM rayons WHERE id=?').run(req.params.id);
    })();
    res.status(204).end();
  } catch (e) {
    console.error('[DELETE /api/rayons/:id]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// MARCHANDS
// ══════════════════════════════════════════════════════════════════════════════

// Retourne tous les rayons globaux avec leur position dans ce marchand (9999 si non définie)
function getMarchandRayons(marchandId) {
  return db.prepare(`
    SELECT r.id, r.nom, r.emoji, r.icone, r.parent_id,
           COALESCE(mr.position, 9999) AS position
    FROM rayons r
    LEFT JOIN marchand_rayons mr ON mr.rayon_id=r.id AND mr.marchand_id=?
    ORDER BY COALESCE(mr.position, 9999), r.parent_id IS NOT NULL, r.id
  `).all(marchandId);
}

function getMarchand(id) {
  const m = db.prepare('SELECT * FROM marchands WHERE id=?').get(id);
  if (!m) return null;
  m.rayons = getMarchandRayons(id);
  return m;
}

app.get('/api/marchands', (_req, res) => {
  const marchands = db.prepare('SELECT * FROM marchands ORDER BY position, id').all();
  marchands.forEach(m => { m.rayons = getMarchandRayons(m.id); });
  res.json(marchands);
});

app.post('/api/marchands', (req, res) => {
  const { nom, emoji='🏪', image=null, search_url='' } = req.body;
  if (!nom?.trim()) return res.status(400).json({ error: 'nom requis' });
  const pos = db.prepare('SELECT COALESCE(MAX(position)+1,0) AS p FROM marchands').get().p;
  const r = db.prepare('INSERT INTO marchands(nom,emoji,image,position,search_url) VALUES(?,?,?,?,?)').run(nom.trim(), emoji, image, pos, String(search_url || '').trim());
  res.status(201).json(getMarchand(r.lastInsertRowid));
});

app.patch('/api/marchands/:id', (req, res) => {
  const f=[], v=[];
  ['nom','emoji','image','search_url'].forEach(k => { if (req.body[k] !== undefined) { f.push(k+'=?'); v.push(req.body[k]); } });
  if (!f.length) return res.status(400).json({ error: 'Rien à modifier' });
  v.push(req.params.id);
  db.prepare(`UPDATE marchands SET ${f.join(',')} WHERE id=?`).run(...v);
  res.json(getMarchand(req.params.id));
});

app.delete('/api/marchands/:id', (req, res) => {
  db.prepare('DELETE FROM marchands WHERE id=?').run(req.params.id);
  res.status(204).end();
});

// POST /api/marchands/:id/rayons  — lie un rayon global au marchand (crée le rayon s'il n'existe pas)
app.post('/api/marchands/:id/rayons', (req, res) => {
  const { rayon_id, nom, emoji='📦' } = req.body;
  let rId = rayon_id ? parseInt(rayon_id) : null;
  if (!rId && nom?.trim()) {
    const existing = db.prepare('SELECT id FROM rayons WHERE LOWER(TRIM(nom))=LOWER(TRIM(?))').get(nom.trim());
    if (existing) { rId = existing.id; }
    else {
      try {
        const r = db.prepare('INSERT INTO rayons(nom,emoji) VALUES(?,?)').run(nom.trim(), emoji);
        rId = r.lastInsertRowid;
      } catch(e) { return res.status(500).json({ error: e.message }); }
    }
  }
  if (!rId) return res.status(400).json({ error: 'rayon_id ou nom requis' });
  const pos = db.prepare('SELECT COALESCE(MAX(position)+1,0) AS p FROM marchand_rayons WHERE marchand_id=?').get(req.params.id).p;
  try {
    db.prepare('INSERT INTO marchand_rayons(marchand_id,rayon_id,position) VALUES(?,?,?)').run(req.params.id, rId, pos);
    res.status(201).json(db.prepare('SELECT r.id,r.nom,r.emoji,mr.position FROM marchand_rayons mr JOIN rayons r ON r.id=mr.rayon_id WHERE mr.marchand_id=? AND mr.rayon_id=?').get(req.params.id, rId));
  } catch(e) {
    res.status(409).json({ error: 'Rayon déjà présent chez ce marchand' });
  }
});

// DELETE /api/marchands/:id/rayons/:rayon_id — supprime le lien (le rayon global reste)
app.delete('/api/marchands/:id/rayons/:rid', (req, res) => {
  db.prepare('DELETE FROM marchand_rayons WHERE marchand_id=? AND rayon_id=?').run(req.params.id, req.params.rid);
  res.status(204).end();
});

// PUT /api/marchands/:id/rayons/order — upsert positions de tous les rayons pour ce marchand
app.put('/api/marchands/:id/rayons/order', (req, res) => {
  const { order } = req.body;
  if (!Array.isArray(order)) return res.status(400).json({ error: 'order requis' });
  const upsert = db.prepare(`
    INSERT INTO marchand_rayons(marchand_id, rayon_id, position)
    VALUES(?,?,?)
    ON CONFLICT(marchand_id, rayon_id) DO UPDATE SET position=excluded.position
  `);
  db.transaction(() => { order.forEach(({ rayon_id, position }) => upsert.run(req.params.id, rayon_id, position)); })();
  res.json({ ok: true });
});

// ══════════════════════════════════════════════════════════════════════════════
// TAGS
// ══════════════════════════════════════════════════════════════════════════════
app.get('/api/tags', (_req, res) => {
  const tags = db.prepare('SELECT * FROM tags ORDER BY nom').all();
  const recipes = db.prepare("SELECT tags FROM recettes WHERE tags IS NOT NULL AND tags != '[]'").all();
  const counts = {};
  recipes.forEach(r => {
    try { JSON.parse(r.tags || '[]').forEach(t => { if (t) counts[t] = (counts[t] || 0) + 1; }); } catch(_) {}
  });
  tags.forEach(t => { t.count = counts[t.nom] || 0; });
  res.json(tags);
});

app.post('/api/tags', (req, res) => {
  const nom = (req.body.nom || '').trim().toLowerCase();
  if (!nom) return res.status(400).json({ error: 'nom requis' });
  try {
    const r = db.prepare('INSERT INTO tags(nom) VALUES(?)').run(nom);
    res.status(201).json(db.prepare('SELECT * FROM tags WHERE id=?').get(r.lastInsertRowid));
  } catch(e) {
    const existing = db.prepare('SELECT * FROM tags WHERE nom=?').get(nom);
    if (existing) return res.json(existing);
    res.status(500).json({ error: e.message });
  }
});

app.patch('/api/tags/:id', (req, res) => {
  const tag = db.prepare('SELECT * FROM tags WHERE id=?').get(req.params.id);
  if (!tag) return res.status(404).json({ error: 'Tag introuvable' });
  const nom = (req.body.nom || '').trim().toLowerCase();
  if (!nom) return res.status(400).json({ error: 'nom requis' });
  if (nom === tag.nom) return res.json(tag);
  const conflict = db.prepare('SELECT * FROM tags WHERE nom=? AND id!=?').get(nom, tag.id);
  if (conflict) return res.status(409).json({ error: 'Ce tag existe déjà' });
  const tagNomLow = tag.nom.trim().toLowerCase();
  db.transaction(() => {
    db.prepare("SELECT id, tags FROM recettes WHERE tags IS NOT NULL AND tags != '[]'").all()
      .forEach(r => {
        try {
          const arr = JSON.parse(r.tags || '[]');
          const updated = arr.map(t => t.trim().toLowerCase() === tagNomLow ? nom : t);
          if (JSON.stringify(updated) !== JSON.stringify(arr))
            db.prepare('UPDATE recettes SET tags=? WHERE id=?').run(JSON.stringify(updated), r.id);
        } catch(_) {}
      });
    db.prepare('UPDATE tags SET nom=? WHERE id=?').run(nom, tag.id);
  })();
  res.json(db.prepare('SELECT * FROM tags WHERE id=?').get(tag.id));
});

app.post('/api/tags/merge', (req, res) => {
  const { ids, targetId } = req.body;
  if (!Array.isArray(ids) || !targetId) return res.status(400).json({ error: 'ids et targetId requis' });
  const target = db.prepare('SELECT * FROM tags WHERE id=?').get(targetId);
  if (!target) return res.status(404).json({ error: 'Tag cible introuvable' });
  const sourceIds = ids.filter(id => String(id) !== String(targetId));
  const sources = sourceIds.map(id => db.prepare('SELECT * FROM tags WHERE id=?').get(id)).filter(Boolean);
  db.transaction(() => {
    db.prepare("SELECT id, tags FROM recettes WHERE tags IS NOT NULL AND tags != '[]'").all().forEach(r => {
      try {
        const arr = JSON.parse(r.tags || '[]');
        let changed = false;
        const updated = arr.map(t => {
          if (sources.some(s => s.nom.trim().toLowerCase() === t.trim().toLowerCase())) { changed = true; return target.nom; }
          return t;
        });
        if (changed) db.prepare('UPDATE recettes SET tags=? WHERE id=?').run(JSON.stringify([...new Set(updated)]), r.id);
      } catch(_) {}
    });
    sources.forEach(s => db.prepare('DELETE FROM tags WHERE id=?').run(s.id));
  })();
  res.json({ ok: true, merged: sources.length });
});

app.delete('/api/tags/:id', (req, res) => {
  const tag = db.prepare('SELECT * FROM tags WHERE id=?').get(req.params.id);
  if (!tag) return res.status(404).json({ error: 'Tag introuvable' });
  const tagNomLow = tag.nom.trim().toLowerCase();
  db.transaction(() => {
    db.prepare("SELECT id, tags FROM recettes WHERE tags IS NOT NULL AND tags != '[]'").all()
      .forEach(r => {
        try {
          const arr = JSON.parse(r.tags || '[]');
          const filtered = arr.filter(t => t.trim().toLowerCase() !== tagNomLow);
          if (filtered.length !== arr.length)
            db.prepare('UPDATE recettes SET tags=? WHERE id=?').run(JSON.stringify(filtered), r.id);
        } catch(_) {}
      });
    db.prepare('DELETE FROM tags WHERE id=?').run(req.params.id);
  })();
  res.status(204).end();
});

// ══════════════════════════════════════════════════════════════════════════════
// SUGGESTION RULES
// ══════════════════════════════════════════════════════════════════════════════

app.get('/api/suggestion-rules', (_req, res) => {
  const rows = db.prepare('SELECT * FROM suggestion_rules ORDER BY position, id').all();
  rows.forEach(r => {
    r.days       = JSON.parse(r.days       || '[]');
    r.meals      = JSON.parse(r.meals      || '[]');
    r.conditions = JSON.parse(r.conditions || '[]');
    r.active     = !!r.active;
  });
  res.json(rows);
});

app.put('/api/suggestion-rules', (req, res) => {
  const rules = req.body;
  if (!Array.isArray(rules)) return res.status(400).json({ error: 'Array expected' });
  db.transaction(() => {
    db.prepare('DELETE FROM suggestion_rules').run();
    const ins = db.prepare('INSERT INTO suggestion_rules(id,name,active,days,meals,conditions,position) VALUES(?,?,?,?,?,?,?)');
    rules.forEach((r, i) => {
      ins.run(r.id || null, r.name || 'Règle', r.active ? 1 : 0,
        JSON.stringify(r.days  || []),
        JSON.stringify(r.meals || []),
        JSON.stringify(r.conditions || []), i);
    });
  })();
  res.json({ ok: true });
});

// GET /api/suggestion?day=0-6&meal=p|d|n|g|a
// day : 0=Lun … 6=Dim  (JS: (getDay()+6)%7)
app.get('/api/suggestion', (req, res) => {
  const dayParam  = parseInt(req.query.day);
  const mealParam = req.query.meal || '';

  // Saison courante
  const month  = new Date().getMonth() + 1;
  const season = month >= 3 && month <= 5 ? 'printemps'
               : month >= 6 && month <= 8 ? 'été'
               : month >= 9 && month <= 11 ? 'automne' : 'hiver';

  // Règles actives applicables au jour + repas
  const rules = db.prepare('SELECT * FROM suggestion_rules WHERE active=1').all().map(r => ({
    days:       JSON.parse(r.days       || '[]'),
    meals:      JSON.parse(r.meals      || '[]'),
    conditions: JSON.parse(r.conditions || '[]'),
  }));

  const conds = [];
  for (const rule of rules) {
    if (rule.days.includes(dayParam) && rule.meals.includes(mealParam)) {
      conds.push(...rule.conditions);
    }
  }

  // Agréger les conditions
  const tagNeqs = [], tagEqs = [];
  let requireSeasonal = false, notRecentDays = null;
  for (const c of conds) {
    if (c.type === 'tag_neq')    tagNeqs.push(c.val);
    else if (c.type === 'tag_eq')     tagEqs.push(c.val);
    else if (c.type === 'seasonal')   requireSeasonal = true;
    else if (c.type === 'not_recent') {
      const d = parseInt(c.val) || 7;
      notRecentDays = notRecentDays === null ? d : Math.max(notRecentDays, d);
    }
  }

  let recipes = db.prepare('SELECT * FROM recettes').all();
  recipes.forEach(r => { r.tags = JSON.parse(r.tags || '[]'); });

  // tag_neq
  if (tagNeqs.length) recipes = recipes.filter(r => !tagNeqs.some(t => r.tags.includes(t)));
  // tag_eq
  if (tagEqs.length)  recipes = recipes.filter(r => tagEqs.every(t => r.tags.includes(t)));

  // not_recent : exclure les recettes servies dans les X derniers jours
  if (notRecentDays !== null) {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - notRecentDays);
    const cutoffStr = cutoff.toISOString().slice(0, 10);
    const recentNames = new Set(
      db.prepare('SELECT DISTINCT nom FROM menu WHERE date >= ?').all(cutoffStr).map(r => r.nom.toLowerCase())
    );
    recipes = recipes.filter(r => !recentNames.has(r.nom.toLowerCase()));
  }

  // seasonal : tous les ingrédients liés doivent être de saison
  if (requireSeasonal) {
    recipes = recipes.filter(r => {
      const ings = db.prepare(`
        SELECT i.saison FROM recette_ingredients ri
        JOIN ingredients i ON LOWER(TRIM(i.nom)) = LOWER(TRIM(ri.nom))
        WHERE ri.recette_id = ?
      `).all(r.id);
      if (!ings.length) return true;
      return ings.every(ing => {
        const saisons = JSON.parse(ing.saison || '[]');
        return !saisons.length || saisons.includes(season);
      });
    });
  }

  if (!recipes.length) return res.json(null);
  res.json(recipes[Math.floor(Math.random() * recipes.length)]);
});

// ══════════════════════════════════════════════════════════════════════════════
// SAUVEGARDE (export / import)
// ══════════════════════════════════════════════════════════════════════════════
const BACKUP_TABLES = [
  'rayons', 'zones_stock', 'unites', 'marchands', 'marchand_rayons', 'tags',
  'ingredients', 'ingredient_aliases', 'conversions', 'produits', 'stocks', 'mouvements',
  'recettes', 'recette_ingredients', 'recette_etapes', 'menu',
  'courses_recipes', 'courses_items', 'suggestion_rules',
  'semaines_types', 'semaine_type_repas',
];
const BACKUP_PHOTO_COLS = [
  ['recettes', 'photo'], ['ingredients', 'icone'], ['produits', 'icone'],
  ['rayons', 'icone'], ['marchands', 'image'], ['menu', 'photo'],
  ['courses_items', 'icone'], ['courses_recipes', 'photo'],
];

app.get('/api/backup/export', (_req, res) => {
  const tables = {};
  BACKUP_TABLES.forEach(t => { tables[t] = db.prepare(`SELECT * FROM ${t}`).all(); });

  const photos = {};
  BACKUP_PHOTO_COLS.forEach(([table, col]) => {
    (tables[table] || []).forEach(row => {
      const val = row[col];
      if (val && typeof val === 'string' && val.startsWith('/photos/')) {
        const filename = val.slice('/photos/'.length);
        if (!photos[filename]) {
          const filePath = path.join(PHOTOS_DIR, filename);
          if (fs.existsSync(filePath)) {
            try { photos[filename] = fs.readFileSync(filePath).toString('base64'); } catch(_) {}
          }
        }
      }
    });
  });

  let version = '';
  try { version = fs.readFileSync(path.join(__dirname, 'config.yaml'), 'utf8').match(/version:\s*"([^"]+)"/)[1]; } catch(_) {}

  const counts = {};
  BACKUP_TABLES.forEach(t => { counts[t] = tables[t].length; });

  res.set('Content-Disposition', `attachment; filename="kitchencore-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json({
    meta: { app: 'kitchencore', version, exported_at: new Date().toISOString(), counts, photos_count: Object.keys(photos).length },
    tables,
    photos,
  });
});

// Fusion sans effacer : dédoublonne par clé naturelle (nom/label/code-barres) et
// remappe les FK internes vers les nouveaux id insérés (ou vers l'id existant réutilisé).
function importMerge(tables) {
  const counts = {};
  const idMap = {};
  BACKUP_TABLES.forEach(t => { idMap[t] = {}; counts[t] = 0; });
  const rowsOf = t => tables[t] || [];

  rowsOf('rayons').forEach(r => {
    const existing = db.prepare('SELECT id FROM rayons WHERE LOWER(TRIM(nom))=LOWER(TRIM(?))').get(r.nom);
    if (existing) { idMap.rayons[r.id] = existing.id; return; }
    const info = db.prepare('INSERT INTO rayons(nom,emoji,icone,parent_id,position) VALUES(?,?,?,NULL,?)')
      .run(r.nom, r.emoji, r.icone, r.position || 0);
    idMap.rayons[r.id] = info.lastInsertRowid;
    counts.rayons++;
  });
  rowsOf('rayons').forEach(r => {
    if (r.parent_id != null && idMap.rayons[r.parent_id] != null) {
      db.prepare('UPDATE rayons SET parent_id=? WHERE id=? AND parent_id IS NULL')
        .run(idMap.rayons[r.parent_id], idMap.rayons[r.id]);
    }
  });

  rowsOf('zones_stock').forEach(z => {
    const existing = db.prepare('SELECT id FROM zones_stock WHERE LOWER(TRIM(nom))=LOWER(TRIM(?))').get(z.nom);
    if (existing) { idMap.zones_stock[z.id] = existing.id; return; }
    const info = db.prepare('INSERT INTO zones_stock(nom,emoji,ordre) VALUES(?,?,?)').run(z.nom, z.emoji, z.ordre || 0);
    idMap.zones_stock[z.id] = info.lastInsertRowid;
    counts.zones_stock++;
  });

  rowsOf('unites').forEach(u => {
    const existing = db.prepare('SELECT id FROM unites WHERE LOWER(TRIM(label))=LOWER(TRIM(?))').get(u.label);
    if (existing) { idMap.unites[u.id] = existing.id; return; }
    const info = db.prepare('INSERT INTO unites(label) VALUES(?)').run(u.label);
    idMap.unites[u.id] = info.lastInsertRowid;
    counts.unites++;
  });

  rowsOf('marchands').forEach(m => {
    const existing = db.prepare('SELECT id FROM marchands WHERE LOWER(TRIM(nom))=LOWER(TRIM(?))').get(m.nom);
    if (existing) { idMap.marchands[m.id] = existing.id; return; }
    const info = db.prepare('INSERT INTO marchands(nom,emoji,image,position,search_url) VALUES(?,?,?,?,?)')
      .run(m.nom, m.emoji, m.image, m.position || 0, m.search_url || '');
    idMap.marchands[m.id] = info.lastInsertRowid;
    counts.marchands++;
  });

  rowsOf('marchand_rayons').forEach(mr => {
    const marchandId = idMap.marchands[mr.marchand_id];
    const rayonId = idMap.rayons[mr.rayon_id];
    if (!marchandId || !rayonId) return;
    const info = db.prepare('INSERT OR IGNORE INTO marchand_rayons(marchand_id,rayon_id,position) VALUES(?,?,?)')
      .run(marchandId, rayonId, mr.position || 0);
    if (info.changes) counts.marchand_rayons++;
  });

  rowsOf('tags').forEach(t => {
    const existing = db.prepare('SELECT id FROM tags WHERE nom=?').get(t.nom);
    if (existing) { idMap.tags[t.id] = existing.id; return; }
    const info = db.prepare('INSERT INTO tags(nom) VALUES(?)').run(t.nom);
    idMap.tags[t.id] = info.lastInsertRowid;
    counts.tags++;
  });

  rowsOf('ingredients').forEach(i => {
    const existing = db.prepare('SELECT id FROM ingredients WHERE LOWER(TRIM(nom))=LOWER(TRIM(?))').get(i.nom);
    if (existing) { idMap.ingredients[i.id] = existing.id; return; }
    const rayonId = i.rayon_id != null ? (idMap.rayons[i.rayon_id] || null) : null;
    const info = db.prepare(`INSERT INTO ingredients
      (nom,categorie,seuil_alerte,icone,created_at,rayon_id,saison,nom_pluriel,parent_id,duree_conservation_jours,toujours_dispo)
      VALUES(?,?,?,?,?,?,?,?,NULL,?,?)`)
      .run(i.nom, i.categorie, i.seuil_alerte, i.icone, i.created_at, rayonId, i.saison, i.nom_pluriel, i.duree_conservation_jours, i.toujours_dispo ? 1 : 0);
    idMap.ingredients[i.id] = info.lastInsertRowid;
    counts.ingredients++;
  });
  rowsOf('ingredients').forEach(i => {
    if (i.parent_id != null && idMap.ingredients[i.parent_id] != null) {
      db.prepare('UPDATE ingredients SET parent_id=? WHERE id=? AND parent_id IS NULL')
        .run(idMap.ingredients[i.parent_id], idMap.ingredients[i.id]);
    }
  });

  rowsOf('ingredient_aliases').forEach(a => {
    const ingredientId = idMap.ingredients[a.ingredient_id];
    if (!ingredientId) return;
    const info = db.prepare('INSERT OR IGNORE INTO ingredient_aliases(ingredient_id,alias,created_at) VALUES(?,?,?)')
      .run(ingredientId, a.alias, a.created_at);
    if (info.changes) counts.ingredient_aliases++;
  });

  rowsOf('conversions').forEach(c => {
    const ingredientId = idMap.ingredients[c.ingredient_id];
    if (!ingredientId) return;
    const info = db.prepare('INSERT OR IGNORE INTO conversions(ingredient_id,unite,grammes) VALUES(?,?,?)')
      .run(ingredientId, c.unite, c.grammes);
    if (info.changes) counts.conversions++;
  });

  rowsOf('produits').forEach(p => {
    if (p.code_barres) {
      const existant = findProduitIdByCode(p.code_barres);
      if (existant) { idMap.produits[p.id] = existant; return; }
    }
    const ingredientId = p.ingredient_id != null ? (idMap.ingredients[p.ingredient_id] || null) : null;
    const rayonId = p.rayon_id != null ? (idMap.rayons[p.rayon_id] || null) : null;
    const info = db.prepare(`INSERT INTO produits
      (ingredient_id,nom,marque,code_barres,contenance,unite,created_at,icone,pourcentage,rayon_id)
      VALUES(?,?,?,?,?,?,?,?,?,?)`)
      .run(ingredientId, p.nom, p.marque, p.code_barres, p.contenance, p.unite, p.created_at, p.icone, p.pourcentage, rayonId);
    idMap.produits[p.id] = info.lastInsertRowid;
    counts.produits++;
  });

  rowsOf('stocks').forEach(s => {
    const produitId = idMap.produits[s.produit_id];
    if (!produitId) return;
    const existing = db.prepare('SELECT id FROM stocks WHERE produit_id=?').get(produitId);
    if (existing) return;
    db.prepare('INSERT INTO stocks(produit_id,packs_pleins,unites_ouvert,zone,updated_at,dlc) VALUES(?,?,?,?,?,?)')
      .run(produitId, s.packs_pleins, s.unites_ouvert, s.zone, s.updated_at, s.dlc);
    counts.stocks++;
  });

  rowsOf('mouvements').forEach(m => {
    const produitId = idMap.produits[m.produit_id];
    if (!produitId) return;
    db.prepare('INSERT INTO mouvements(produit_id,type,delta,source,created_at) VALUES(?,?,?,?,?)')
      .run(produitId, m.type, m.delta, m.source, m.created_at);
    counts.mouvements++;
  });

  rowsOf('recettes').forEach(r => {
    const info = db.prepare(`INSERT INTO recettes
      (nom,emoji,photo,description,portions,temps_prep,temps_cuisson,tags,favori,note,source,created_at,updated_at,remarque)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(r.nom, r.emoji, r.photo, r.description, r.portions, r.temps_prep, r.temps_cuisson, r.tags, r.favori, r.note, r.source, r.created_at, r.updated_at, r.remarque);
    idMap.recettes[r.id] = info.lastInsertRowid;
    counts.recettes++;
  });

  rowsOf('recette_ingredients').forEach(ri => {
    const recetteId = idMap.recettes[ri.recette_id];
    if (!recetteId) return;
    const sousRecetteId = ri.sous_recette_id != null ? (idMap.recettes[ri.sous_recette_id] || null) : null;
    const ingredientId = ri.ingredient_id != null ? (idMap.ingredients[ri.ingredient_id] || null) : null;
    db.prepare(`INSERT INTO recette_ingredients
      (recette_id,position,type,nom,qty,unite,sous_recette_id,note,ingredient_id)
      VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(recetteId, ri.position, ri.type, ri.nom, ri.qty, ri.unite, sousRecetteId, ri.note, ingredientId);
    counts.recette_ingredients++;
  });

  rowsOf('recette_etapes').forEach(re => {
    const recetteId = idMap.recettes[re.recette_id];
    if (!recetteId) return;
    db.prepare('INSERT INTO recette_etapes(recette_id,position,titre,texte,timer) VALUES(?,?,?,?,?)')
      .run(recetteId, re.position, re.titre, re.texte, re.timer);
    counts.recette_etapes++;
  });

  rowsOf('menu').forEach(m => {
    const recetteId = m.recette_id ? (idMap.recettes[m.recette_id] || null) : null;
    db.prepare('INSERT INTO menu(date,nom,type,portions,emoji,note,photo,position,recette_id) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(m.date, m.nom, m.type, m.portions, m.emoji, m.note, m.photo, m.position || 0, recetteId);
    counts.menu++;
  });

  // Une semaine type deja presente sous le meme nom est gardee telle quelle :
  // y verser les cases de l'autre melangerait deux semaines differentes.
  rowsOf('semaines_types').forEach(s => {
    if (db.prepare('SELECT 1 FROM semaines_types WHERE NORM(nom)=NORM(?)').get(s.nom)) return;
    idMap.semaines_types[s.id] = db.prepare('INSERT INTO semaines_types(nom,cree_le) VALUES(?,?)').run(s.nom, s.cree_le).lastInsertRowid;
    counts.semaines_types++;
  });
  rowsOf('semaine_type_repas').forEach(c => {
    const semaineId = idMap.semaines_types[c.semaine_type_id];
    if (!semaineId) return;
    db.prepare(`INSERT INTO semaine_type_repas
      (semaine_type_id,jour,type,nature,recette_id,nom,emoji,portions,regle) VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(semaineId, c.jour, c.type, c.nature, c.recette_id ? (idMap.recettes[c.recette_id] || null) : null, c.nom, c.emoji, c.portions, c.regle);
    counts.semaine_type_repas++;
  });

  rowsOf('courses_recipes').forEach(cr => {
    const info = db.prepare('INSERT OR IGNORE INTO courses_recipes(recipe_id,nom,photo,portions) VALUES(?,?,?,?)')
      .run(cr.recipe_id, cr.nom, cr.photo, cr.portions);
    if (info.changes) counts.courses_recipes++;
  });

  rowsOf('courses_items').forEach(ci => {
    const ingredientId = ci.ingredient_id != null ? (idMap.ingredients[ci.ingredient_id] || null) : null;
    const produitId    = ci.produit_id    != null ? (idMap.produits[ci.produit_id]       || null) : null;
    db.prepare(`INSERT INTO courses_items
      (nom,icone,marchand,rayon,qty,unite,done,origin,recipe_id,ingredient_id,produit_id,
       introuvable,introuvable_chez,introuvable_le)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(ci.nom, ci.icone, ci.marchand, ci.rayon, ci.qty, ci.unite, ci.done, ci.origin, ci.recipe_id, ingredientId, produitId,
           ci.introuvable || 0, ci.introuvable_chez || null, ci.introuvable_le || null);
    counts.courses_items++;
  });

  rowsOf('suggestion_rules').forEach(sr => {
    db.prepare('INSERT INTO suggestion_rules(name,active,days,meals,conditions,position) VALUES(?,?,?,?,?,?)')
      .run(sr.name, sr.active, sr.days, sr.meals, sr.conditions, sr.position || 0);
    counts.suggestion_rules++;
  });

  return counts;
}

// L'ingress Home Assistant limite les requêtes entrantes à 16 Mo (non contournable depuis
// l'add-on) : les photos sont donc envoyées à part, par petits lots, via cette route.
app.post('/api/backup/import-photos', (req, res) => {
  const { photos } = req.body || {};
  if (!photos || typeof photos !== 'object') return res.status(400).json({ error: 'photos requis' });
  let restored = 0;
  Object.entries(photos).forEach(([filename, b64]) => {
    try {
      const filePath = path.join(PHOTOS_DIR, path.basename(filename));
      if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, Buffer.from(b64, 'base64'));
      restored++;
    } catch(_) {}
  });
  res.json({ ok: true, restored });
});

app.post('/api/backup/import', (req, res) => {
  const { mode, tables, photos } = req.body || {};
  if (!tables || typeof tables !== 'object') return res.status(400).json({ error: 'Fichier de sauvegarde invalide' });
  if (mode !== 'replace' && mode !== 'merge') return res.status(400).json({ error: 'mode doit être "replace" ou "merge"' });

  // Compat : si des photos sont malgré tout envoyées avec la requête principale
  // (petit fichier de sauvegarde), on les restaure aussi ici.
  let photosRestored = 0;
  if (photos && typeof photos === 'object') {
    Object.entries(photos).forEach(([filename, b64]) => {
      try {
        const filePath = path.join(PHOTOS_DIR, path.basename(filename));
        if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, Buffer.from(b64, 'base64'));
        photosRestored++;
      } catch(_) {}
    });
  }

  const counts = {};
  try {
    if (mode === 'replace') {
      db.pragma('foreign_keys = OFF');
      db.transaction(() => {
        [...BACKUP_TABLES].reverse().forEach(t => db.prepare(`DELETE FROM ${t}`).run());
        BACKUP_TABLES.forEach(t => {
          const rows = tables[t] || [];
          counts[t] = 0;
          if (!rows.length) return;
          // Ne garde que les colonnes qui existent réellement dans la table cible :
          // une base source plus ancienne (ou legacy, ex. produits.aliment_id) peut
          // exporter des colonnes que le schéma actuel n'a plus.
          const validCols = new Set(db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name));
          const cols = Object.keys(rows[0]).filter(c => validCols.has(c));
          const stmt = db.prepare(`INSERT INTO ${t} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
          rows.forEach(row => { stmt.run(cols.map(c => row[c])); counts[t]++; });
        });
      })();
      db.pragma('foreign_keys = ON');
    } else {
      db.transaction(() => { Object.assign(counts, importMerge(tables)); })();
    }
  } catch(e) {
    try { db.pragma('foreign_keys = ON'); } catch(_) {}
    return res.status(500).json({ error: e.message });
  }

  try { nettoyerLiensRecettes(); } catch (e) { console.error('[liens recettes]', e.message); }
  res.json({ ok: true, mode, counts, photosRestored });
});

// ══════════════════════════════════════════════════════════════════════════════
// START
// ══════════════════════════════════════════════════════════════════════════════
// Serveur HTTP (ingress HA)
app.listen(PORT, '0.0.0.0', () => console.log(`[KitchenCore] v0.10.37 démarré sur http://0.0.0.0:${PORT}`));

// Serveur HTTPS direct (caméra Android sans auth HA)
const HTTPS_PORT = 8443;
const CERT_PATH  = '/ssl/fullchain.pem';
const KEY_PATH   = '/ssl/privkey.pem';
// Date d'expiration du certificat, pour les logs. X509Certificate existe depuis
// Node 15 ; si jamais il manque, on s'en passe plutot que de faire echouer le
// rechargement pour une ligne de log.
function certExpireLe(pem) {
  try { return new (require('crypto').X509Certificate)(pem).validTo; }
  catch(_) { return 'date inconnue'; }
}

if (fs.existsSync(CERT_PATH) && fs.existsSync(KEY_PATH)) {
  try {
    const https = require('https');
    const lireCert = () => ({ cert: fs.readFileSync(CERT_PATH), key: fs.readFileSync(KEY_PATH) });

    let certCourant = lireCert();
    const serveurHttps = https.createServer(certCourant, app);
    serveurHttps.listen(HTTPS_PORT, '0.0.0.0', () =>
      console.log(`[KitchenCore] HTTPS démarré sur https://0.0.0.0:${HTTPS_PORT} — certificat valide jusqu'au ${certExpireLe(certCourant.cert)}`));

    // L'add-on DuckDNS renouvelle le certificat sur le disque ; sans ce
    // rechargement, on continuait de servir celui garde en memoire au demarrage.
    // setSecureContext() remplace le certificat a chaud, sans couper le serveur
    // ni les connexions en cours.
    function rechargerCert(raison) {
      try {
        const nouveau = lireCert();
        // Rien n'a change : on ne log pas et on ne touche a rien.
        if (nouveau.cert.equals(certCourant.cert) && nouveau.key.equals(certCourant.key)) return;
        serveurHttps.setSecureContext(nouveau);
        certCourant = nouveau;
        console.log(`[KitchenCore] Certificat HTTPS rechargé (${raison}) — valide jusqu'au ${certExpireLe(nouveau.cert)}`);
      } catch(e) {
        // Lecture impossible (fichier en cours d'ecriture, droits…) : on garde
        // le certificat actuel, le serveur continue de repondre.
        console.warn('[KitchenCore] Rechargement du certificat impossible, l\'actuel est conservé :', e.message);
      }
    }

    // Deux declencheurs : la surveillance reagit en quelques minutes au
    // renouvellement, le minuteur sert de filet si la surveillance ne voit rien
    // (fichier remplace par un lien, montage reseau…).
    fs.watchFile(CERT_PATH, { interval: 5 * 60 * 1000 }, () => rechargerCert('fichier modifié'));
    setInterval(() => rechargerCert('vérification périodique'), 12 * 60 * 60 * 1000);
  } catch(e) { console.warn('[KitchenCore] HTTPS non disponible:', e.message); }
} else {
  console.log('[KitchenCore] Pas de certificat SSL — HTTPS désactivé');
}
