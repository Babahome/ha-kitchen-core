# DESIGN.md — Charte UI/UX commune des applis Babahome

Version 0.1 — tirée de l'audit de KitchenCore (ui.html v0.10.x). S'applique à toutes les applis perso (KitchenCore, Sudoku, chaîne de cotes, futures add-ons HA).

**Règle d'or pour Claude Code : aucune valeur visuelle codée en dur.** Toute couleur, taille, rayon, ombre ou espacement passe par un token ci-dessous. Si un besoin n'est couvert par aucun token, on s'arrête et on demande avant d'en créer un.

## 1. Tokens

Bloc à copier tel quel en tête du style de chaque appli. Seule la couleur primaire change d'une appli à l'autre (`--c-primary*`).

```css
:root {
  /* Couleur d'identité de l'appli (KitchenCore = orange) */
  --c-primary:        #E8671A;
  --c-primary-strong: #C5560F;
  --c-primary-soft:   #FDF0E8;
  --c-on-primary:     #FFFFFF;

  /* Sémantique — identique dans toutes les applis */
  --c-success: #2E9D57;  --c-success-soft: #E6F4EA;
  --c-warning: #E08A00;  --c-warning-soft: #FEF3DC;
  --c-danger:  #D93A30;  --c-danger-soft:  #FCE8E6;
  --c-info:    #2F7BD8;  --c-info-soft:    #E3EEFB;

  /* Neutres */
  --c-bg:      #F5F5F5;
  --c-surface: #FFFFFF;
  --c-border:  #E0E0E0;
  --c-text:    #1A1A1A;
  --c-text-2:  #525252;
  --c-text-3:  #6B6B6B;
  --c-overlay: rgba(0,0,0,.45);

  /* Typographie */
  --font: 'Nunito', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  --fs-xs: .75rem; --fs-sm: .875rem; --fs-md: 1rem;
  --fs-lg: 1.125rem; --fs-xl: 1.25rem; --fs-2xl: 1.5rem;
  --fw-regular: 600; --fw-bold: 700; --fw-heavy: 800;

  /* Espacements (pas de 4 px) */
  --sp-1: 4px; --sp-2: 8px; --sp-3: 12px; --sp-4: 16px; --sp-5: 24px; --sp-6: 32px;

  /* Rayons */
  --r-sm: 8px; --r-md: 12px; --r-lg: 20px; --r-pill: 999px;

  /* Ombres */
  --shadow-0: 0 1px 4px rgba(0,0,0,.20);
  --shadow-primary:    0 4px 20px rgba(232,103,26,.5);
  --shadow-primary-sm: 0 2px 10px rgba(232,103,26,.4);
  --shadow-1: 0 2px 12px rgba(0,0,0,.10);
  --shadow-2: 0 8px 32px rgba(0,0,0,.15);

  /* Voiles clairs posés SUR une photo (badges, cases à cocher d'une vignette) */
  --c-scrim-light:      rgba(255,255,255,.90);
  --c-scrim-light-soft: rgba(255,255,255,.30);
  /* Fond d'une infobulle sombre */
  --c-scrim-dark:       rgba(30,30,30,.82);

  /* Types de repas (spécifique KitchenCore) */
  --c-meal-breakfast: #66BB6A;
  --c-meal-lunch:     #42A5F5;
  --c-meal-snack:     #AB47BC;

  /* Gabarits */
  --header-h: 60px; --bottom-h: 68px; --tap: 44px;
  --icon-sm: 18px; --icon-md: 22px; --icon-lg: 28px;
}

@media (prefers-color-scheme: dark) {
  :root {
    --c-primary-soft: #3A2414;
    --c-bg: #121212; --c-surface: #1E1E1E; --c-border: #333333;
    --c-text: #EDEDED; --c-text-2: #A8A8A8; --c-text-3: #707070;
    --c-success-soft: #16301F; --c-warning-soft: #33280F;
    --c-danger-soft: #3A1715;  --c-info-soft: #14253A;
    --shadow-1: 0 2px 12px rgba(0,0,0,.40);
    --shadow-2: 0 8px 32px rgba(0,0,0,.55);
  }
}
```

Limites : 6 tailles de texte, 3 graisses, 4 rayons (+ cercle 50 %), 3 ombres. Pas d'exception.

Journal des ajouts : les trois `--c-meal-*` ont été ajoutés pendant l'étape 2/6 (page Menu). Vert, bleu et violet distinguent petit-déjeuner, déjeuner et goûter dans la timeline : ici **la couleur est l'information**, les fondre sur `--c-success` / `--c-info` ferait perdre la lecture d'un coup d'œil. Spécifique à KitchenCore, comme le jeu d'icônes de la section 2.

`--shadow-primary` / `--shadow-primary-sm` et `--c-scrim-dark` ont été ajoutés pendant l'étape 2/6 (page Recettes). La lueur orange du FAB est une ombre **colorée**, signature de l'app sur toutes les pages : la replier sur `--shadow-1` (gris neutre) la ferait disparaître partout, ce n'est pas une « différence mineure ». `--c-scrim-dark` sert au fond d'une infobulle : `--c-overlay` (45 %) laisserait transparaître le formulaire dessous et le texte blanc deviendrait illisible.

`--shadow-0` et les deux `--c-scrim-light*` ont été ajoutés à la v0.1 pendant l'étape 2/6 (page Stock). `--shadow-1` et ses 12 px de flou faisaient un halo sur les pastilles de 22 px et sur le curseur de niveau ; et un badge posé sur une photo doit rester blanc quelle que soit l'image dessous, donc il ne peut pas suivre `--c-surface`.

## 2. Icônes

- Aucun emoji dans l'interface : ni boutons, ni titres, ni onglets, ni états vides.
- Jeu unique : Material Design Icons (mdi), le même que Home Assistant.
- Intégration : sprite SVG en haut du body (`symbol id="i-delete"`…), utilisé via `svg class="icon"` + `use href="#i-delete"`. Pas de CDN : l'appli doit marcher hors ligne.
- **Un seul jeu, vraiment** : aucune icône n'est tracée à la main à côté du sprite. Un SVG écrit directement dans le balisage est un second jeu d'icônes qui dérive — c'est ainsi que le scan s'est retrouvé avec trois dessins différents.
- **Identifiants par le sens, pas par le nom de l'icône** : `i-delete` et non `i-delete-outline`, pour pouvoir changer d'icône sans toucher aux appels. Le sprite est généré depuis le paquet `@mdi/svg` et n'embarque **que** les icônes utilisées.
- **Ce qui n'est pas une icône** : un emoji choisi par l'utilisateur (icône d'un ingrédient, emoji d'un repas, d'un rayon, d'un marchand, d'une zone de stockage créée à la main) est une **donnée** et reste tel quel. Seules les valeurs par défaut livrées avec l'app peuvent devenir des icônes.
- **Limites où l'emoji reste**, et ce ne sont pas des oublis : une `<option>` de `<select>` n'accepte pas de SVG ; un `confirm()` natif et un texte copié dans le presse-papier non plus. Dans ces trois cas, on écrit du texte, pas du balisage.
- **Un emoji à l'intérieur d'une chaîne de libellé ne se remplace pas : il se supprime.** Le texte à côté porte déjà l'information, et faire transiter du HTML dans une variable texte est fragile.
- **Le HTML statique ne suffit pas** quand du JS redessine l'élément : `textContent` effacerait l'icône. Chercher les écritures à l'exécution (`textContent`, `innerText`) sur chaque page.
- **`${ico(...)}` exige un gabarit** (backticks). Dans une chaîne à apostrophes, il s'affiche tel quel — ou casse la syntaxe.
- Style : `.icon { width: var(--icon-md); height: var(--icon-md); fill: currentColor; flex-shrink: 0; }`. La couleur vient du texte parent.
- Une action = une icône, partout.
- **L'icône d'un bouton montre l'action qu'il déclenche, jamais l'état où l'on se trouve.** Un bouton qui ouvre l'édition porte le crayon ; celui qui enregistre porte la disquette.
- **`check` ne veut dire ni « modifier » ni « enregistrer ».** Il est réservé à cocher une sélection ou à confirmer un choix (appliquer un filtre, valider une sélection multiple). C'est l'échange de ces trois icônes qui a produit le défaut BL-210.

| Sens | Icône mdi |
| --- | --- |
| Ajouter | plus |
| Modifier | pencil |
| Supprimer | delete-outline |
| Fermer / annuler | close |
| Valider | check |
| Rechercher | magnify |
| Trier | sort |
| Filtrer | filter-variant |
| Plus d'options | dots-vertical |
| Favori off / on | heart-outline / heart |
| Toujours en cuisine | home-heart |
| Scanner | barcode-scan |
| Photo | camera-outline |
| Avertissement | alert-outline |
| Menu | menu |
| Retour | arrow-left |
| Enregistrer | content-save |
| Réinitialiser | restore |
| Retirer / moins | minus |
| Lier à un élément | link-variant |
| Pastille d'état | circle |
| Image | image-outline |
| Indéterminé | help-circle-outline |
| Lampe du scanner | flashlight |
| Changer de caméra | camera-flip-outline |
| Zones de stockage | archive-outline |

Spécifique KitchenCore : `home-outline` (**stock / Cuisine** : c'est le chez-soi, pas un carton), `package-variant` (catalogue produits), `cart-outline` (courses), `silverware-fork-knife` (recettes), `calendar-month-outline` (menu), `fridge-outline`, `snowflake` (congélateur), `cupboard-outline`.

## 3. Composants

On ne crée pas de nouvelle classe de bouton, de modale ou de carte par page. On réutilise ceux-ci, avec des modificateurs.

**Boutons** — une seule classe `.btn` + une variante :

- `.btn--primary` : un seul par écran ou par sheet, l'action principale.
- `.btn--secondary` (contour) : action alternative.
- `.btn--ghost` (texte seul) : annuler, actions tertiaires.
- `.btn--danger` : suppression définitive, toujours après confirmation.
- `.btn-icon` : bouton 44 × 44 avec icône seule et `aria-label`. La variante `--sm` garde une taille **visible** plus petite tout en conservant une **zone tactile** de 44 px, posée par un calque transparent centré.
- **Limite de la règle des 44 px** : dans une rangée serrée, trois zones de 44 px ne tiennent pas (une carte Stock fait 109 px de large) et se voleraient les appuis. Les commandes groupées `+ / −` font donc 28 px (v0.10.342), avec un calque d'appui qui déborde seulement sur les côtés et vers le bas. Au-dessus d'elles se trouve la barre de niveau : agrandir leur zone vers le haut ramènerait le bug de suppression accidentelle corrigé en v0.10.278.
- Mise en page : `--block`, `--grow`, `--grow2` disent la place prise dans une rangée. C'est de la mise en page, pas de l'apparence.
- Hauteur 44 px, rayon `--r-md`, texte `--fs-md` / `--fw-bold`.
- Dans une sheet de confirmation : annuler à gauche (ghost), action à droite (primary ou danger).

**Supprimer** — une seule apparence, sur toutes les pages :

- **Dans une liste ou une carte** : `.btn-del`, posé sur `.btn-icon--round`. Au repos, **rigoureusement le même bouton que le « + » de sa ligne** — rond, même diamètre, fond `--c-surface`, bordure 1 px `--c-border`, icône `delete-outline` en `--c-text-2`, `aria-label` « Supprimer ». **À l'appui seulement**, bordure et icône passent à `--c-danger` ; le fond ne se remplit pas, alors que le « + » et le « − » se remplissent en `--c-primary`. **Pas de rouge permanent** : sur un écran dense, une action qui crie en rouge alors qu'elle n'est pas plus fréquente que les autres fatigue la lecture.
- **Une rangée d'actions = un seul composant.** `.btn-icon--round` porte toute l'apparence ; chaque rangée ne fixe que son diamètre via `--btn-round-size` (tuile Stock 28 px, carte Menu 24 px, ligne Courses 26 px, scanner 28 px), parce qu'une tuile serrée et une ligne de liste n'ont pas la même place. Aucun style propre à la poubelle en dehors de l'état appuyé.
- Le bouton « … » fait exception et garde son fond plein `--c-primary-soft` sans bordure : il n'agit pas sur la ligne, il ouvre un menu.
- **Dans une sheet ou un détail** : `.btn .btn--danger` avec un libellé explicite. Exception (choix de Baptiste, v0.10.341) : l'édition d'un produit porte le bouton rond des listes, en 44 px ; la confirmation dit ce qui est supprimé.
- **Place** : à droite de la ligne, **sauf** quand la poubelle remplace une autre commande (dans un sélecteur de quantité, elle prend la place du « moins » dès qu'on ne peut plus descendre). Là, c'est la même commande qui change de sens : la déplacer casserait le geste.
- **La croix ne supprime jamais.** `close` ferme ou annule ; supprimer, c'est `delete-outline`.

**Modifier et supprimer** (v0.10.345) — sur une ligne ou une carte, toujours `.btn-icon--round` : rond, fond blanc, bord gris. 34 px dans les listes de réglages.

**Enregistrer** (v0.10.345) — formulaire plein écran : bouton rond flottant avec la disquette. Feuille : `.btn--primary` « Enregistrer », jamais « Valider ». « Annuler » est toujours `.btn--ghost`.

**Contrôles posés sur une photo** — `.hero-bar`, barre absolue en haut de l'image (le conteneur est en `position: relative`). Elle **ne prend aucune hauteur** : c'est tout son intérêt.
- Lisibilité : dégradé `--c-scrim-dark` vers transparent. Il **fonce ce qu'il y a dessous**, donc le blanc reste lisible sur une photo claire comme sur le fond pâle d'un objet sans photo. Un dégradé trop léger ne suffit pas : mesuré à l'écran, à 45 % d'opacité les étoiles vides devenaient invisibles sur l'orange pâle.
- `pointer-events: none` sur la barre et `auto` sur ses enfants : la photo dessous reste cliquable partout sauf sur les contrôles.
- **`stopPropagation` obligatoire** quand la photo porte elle-même un `onclick` (ouvrir le sélecteur de fichier, zoomer…) : régler une note ne doit pas le déclencher.
- Le `z-index` passe **au-dessus** des voiles de survol de la photo, sinon un appui recouvre les contrôles.

**Vignette** — `.thumb`, le carré qui représente un objet ayant une photo : `--thumb-size` (40 px en liste, 64 px en carte avec `.thumb--lg`), rayon `--r-sm`, `object-fit: cover`, `loading="lazy"`.
- Sans photo, **le même carré** en `--c-primary-soft` porte les **initiales** du nom, ou l'icône `silverware-fork-knife` quand il n'y a pas de nom. L'alignement des lignes est conservé dans les deux cas, et les initiales distinguent deux objets là où une icône générique ne distinguerait rien.
- **Jamais d'emoji pour représenter un objet.** Un emoji nomme une catégorie (« un plat ») ; il ne dit pas *quelle* recette. Un emoji que l'utilisateur a lui-même choisi pour un rayon, un magasin ou une note libre reste une donnée et n'est pas concerné.

**Bouton de recherche flottant** — `.search-fab`, un seul pour toute l'appli : au repos un **rond de `--fab-size`** en bas à gauche, au-dessus de la bottom-nav, fond `--c-surface`, bordure 1 px `--c-border`, ombre `--shadow-2`, icône `magnify` en `--icon-md` / `--c-text-2`, **aucun libellé visible**, `aria-label` « Rechercher ». Le FAB d'action reste en bas à droite, même diamètre.
- À l'ouverture, **le même bouton s'allonge** en pilule pour loger le champ ; ce n'est jamais un second élément qui apparaît. `--r-pill` donne le cercle à 56 px et les bouts arrondis une fois allongé, sans bascule de style.
- **Aucun `gap` tant qu'il est fermé** : l'écart entre la loupe et le champ se porte sur le champ lui-même. Un `gap` de flex compte aussi pour un enfant de largeur nulle et suffit à transformer le rond en ovale.

**Bottom sheet** — deux classes : `.sheet-overlay` (le voile, `--c-overlay`) et `.sheet` (la feuille : `--c-surface`, coins hauts `--r-lg`, poignée dessinée par le composant, safe-area réservée en bas). Fermée par **tap sur le voile**, **glissement vers le bas** et **Échap**. Pas de modale centrée sauf exception validée.
- **Le voile accepte `.on` comme `.open`** : les modales existantes utilisaient l'un ou l'autre, et les recabler n'apporterait rien.
- **Échap et le glissement simulent un clic sur le voile**, ce qui déclenche le gestionnaire que chaque modale porte déjà (`onclick="if(event.target===this)fermer()"`). Une nouvelle feuille hérite donc des trois gestes rien qu'en portant les deux classes et ce `onclick`.
- **Le glissement ne démarre jamais quand le doigt se pose dans une zone qui défile**, où qu'on en soit dans la liste. Remonter dans une liste est un défilement, pas une fermeture. Le geste reste disponible sur l'en-tête, la poignée et le pied. Les zones qui défilent portent `overscroll-behavior: contain`.
- **Une seule exception centrée, validée** : la **confirmation de suppression**. Une confirmation est faite pour arrêter net ; la coller en bas avec les formulaires la banaliserait. Elle n'est pas une feuille, donc elle porte `data-voile` pour garder tout de même le tap sur le voile et Échap. Tout formulaire, lui, est une feuille.
- La question « Modifications non enregistrées » (v0.10.339) suit la même forme centrée, pour la même raison : arrêter net. Trois boutons empilés : Enregistrer, Abandonner, Continuer. Le voile vaut « Continuer ».
- **Un voile sans `onclick` ne réagit à rien**, pas même à Échap : les deux gestes globaux simulent un clic dessus. Une nouvelle feuille porte donc toujours `onclick="if(event.target===this)fermer()"`.
- **Quand le voile est un frère et non un parent** (feuille qui s'anime par `transform` au lieu d'apparaître), la feuille porte `data-feuille="<id du voile>"` et le voile `data-voile`. Les trois gestes marchent alors sans changer sa structure ni son animation.
- **Poignée** : `.sheet` la dessine lui-même en `::before`. Les feuilles qui ne passent pas par le composant utilisent la classe `.sheet-handle`, et il n'y en a qu'une.

**Coche** (v0.10.341) — une seule, pour une sélection multiple comme pour un article pris : ronde, 22 px, bordure 2 px `--c-border` ; cochée, fond `--c-primary` et icône `check` en `--c-on-primary`. Une page ne fixe que sa position. Jamais de coche carrée, jamais « ✓ » écrit en texte.

**Écran vide** (v0.10.341) — `_vide()` dessine l'icône, le titre, la phrase et le bouton. Une recherche ou un filtre sans résultat a **son** message et un bouton « Tout afficher », jamais celui d'une liste vide.

**Carte** — `.card` : fond `--c-surface`, rayon `--r-md`, ombre `--shadow-1`, padding `--sp-4`.

**Chip / badge** — `.chip` : rayon `--r-pill`, `--fs-xs`, fond `*-soft`, texte de la couleur forte associée. Une pastille ne se coupe jamais : sans la place, elle ne garde que son icône, et son texte passe en `aria-label`.

**Icône à côté d'un texte** (v0.10.348) — son centre est au milieu des lettres, c'est `.icon` qui s'en charge. Une taille particulière se donne par `--ico`, jamais par `width`.

**Champ** — `.ing-panel-input` : fond `--c-surface`, bordure 1,5 px `--c-border`, rayon `--r-md`, focus `--c-primary`, partout pareil (v0.10.345). Exceptions : les lignes sans bord de l'éditeur de recette et le scanner. Toujours un label visible ; le placeholder n'est pas un label.

**FAB** — un seul par écran, en bas à droite au-dessus de la bottom-nav.

## 4. Structure d'écran

- Header `--c-primary`, hauteur `--header-h`, titre `--fs-xl` / `--fw-heavy`.
- **Actions du header** : burger à gauche, tri / recherche / trois points à droite. Toutes sont le même bouton `.header-icon` — 44 × 44 px (`--tap`), rond, fond transparent, **icône du sprite en `--icon-md`**, couleur `--c-on-primary`, `aria-label` explicite. **Rien n'est dessiné à la main et rien n'est un caractère typographique** : un burger en trois `<span>` et un « ⋮ » rendu par la police n'ont aucune taille commune, c'est exactement ce qui les faisait paraître différents.
- **« Plus d'options », c'est `dots-vertical`, partout** — header, panneau, ligne de liste, carte. Jamais « ⋮ » ni « ••• » écrits en texte, ni la version horizontale de l'icône.
- Bottom-nav (hauteur `--bottom-h`), 3 à 5 entrées, icône + libellé court.
- **Couleurs de la bottom-nav** : onglet inactif = icône **et** libellé en `--c-text-3` ; onglet actif = icône `--c-on-primary` sur une pastille **pleine** `--c-primary`, libellé `--c-text` en `--fw-heavy` (BL-316 : la sélection doit se voir même en noir et blanc) (rayon `--r-pill`, environ 56 × 32 px) derrière l'icône. **Aucune icône de la bottom-nav n'hérite de `--c-text`** : une barre d'icônes noires se lit comme une barre d'outils, pas comme une navigation.
- **Titres** (v0.10.345) : aucune icône dans un titre de page, de feuille ou de bloc. Le même nom dans le menu et en haut de la page.
- **Tablette** (≥ 768 px) : les listes de cartes passent sur deux colonnes.
- Seul le contenu défile.
- **Un conteneur qui défile sous un bouton flottant réserve `--fab-clear` en bas** (hauteur du bouton + sa marge + une respiration). Sans cette marge, la dernière ligne de la liste reste sous le bouton et on ne peut jamais l'atteindre.
- Respect des safe-areas (`env(safe-area-inset-*)`).

## 5. Règles UX

1. État vide : icône `--icon-lg` en `--c-text-3`, une phrase, et le bouton pour en sortir.
2. Suppression : confirmation en sheet, ou suppression immédiate + toast « Annuler » de 5 s. Jamais silencieuse.
3. Retour d'action : toast court au-dessus de la nav quand l'écran ne change pas visiblement. Un toast **passif** ne capte pas le doigt (`pointer-events: none`) ; un toast **qui porte un bouton** le capte (`pointer-events: auto` sur le toast et sur le bouton), sinon l'appui traverse et déclenche ce qu'il y a dessous. Son bouton fait 44 px de haut, et le compte à rebours **s'arrête tant que le doigt est posé**.
4. Chargement : squelette ou indicateur local, jamais d'écran bloqué sans signe de vie.
4 bis. Serveur injoignable : « Connexion impossible » et un bouton « Réessayer » à la place du contenu, **jamais** le message d'une liste vide. Des données déjà chargées restent affichées. Un seul toast par panne.
5. Erreurs : langage clair, en `--c-danger`, à côté du champ, avec quoi faire.
6. **Champs de saisie** : aucun champ ne doit déclencher le bandeau de mots de passe du téléphone. Les signaux (`autocomplete`, `autocapitalize`, `autocorrect`, `spellcheck`, `data-lpignore`, `data-1p-ignore`, `data-bwignore`, `data-form-type`, et un `name` neutre) sont posés **par le code, en un seul endroit**, jamais balise par balise : un champ créé en JS doit les recevoir aussi. Un champ qui cherche vraiment est en `type="search"`, le signal le plus fort.
6. Cibles tactiles : 44 × 44 px minimum, 8 px entre deux cibles. Quand le dessin doit rester petit, un calque `::after` transparent agrandit la zone d'appui et **s'arrête à mi-chemin du voisin** (v0.10.342).
6 bis. **Sur l'orange, le texte et les icônes sont blancs** (`--c-on-primary`), jamais noirs (choix de Baptiste, v0.10.341) ; un petit texte y est en `--fs-sm` / `--fw-heavy` pour rester lisible. **Contraste** (BL-316) : 4,5 minimum pour un texte, 3 pour un gros texte gras (≥ 18,6 px) ou une icône. **Un seul orange**, `#E8671A` (choix de Baptiste : pas de version foncée à côté) ; il vaut 3,3 sur blanc, donc **jamais de petit texte orange, ni de petit texte blanc sur orange**. Orange = fonds, contours, icônes, étoiles. Un texte à mettre en avant est en `--c-text` gras, un lien est souligné. Exception acceptée : le libellé blanc des boutons pleins, en 16 px gras. Les libellés de repas ont leur propre teinte `--c-meal-*-text`.
7 bis. L'app dit **« tu »**, jamais « vous ». Les nombres s'écrivent avec une virgule (`_nbFr`). Le bleu ne sert qu'au déjeuner et aux messages d'information.
7. Libellés : verbes d'action (« Ajouter au stock »), pas « OK ».
8. Couleur jamais seule : un statut a aussi une icône ou un texte.
9. **Pastille de filtre** : son contenu est son texte, et rien d'autre. **Pas de coche, et surtout pas de place réservée pour une coche** — un creux vide sur chaque pastille se voit plus que la coche elle-même. L'état choisi = fond `--c-primary-soft`, contour orange épaissi par un `box-shadow` intérieur, texte `--c-text` en `--fw-heavy` ; la pastille **ne change pas de taille** en passant de l'un à l'autre, donc rien ne se décale. Exception à la règle 8 assumée : ici la couleur est seule, parce que la pastille garde son libellé et que le choix vient d'être fait par l'utilisateur lui-même.

## 6. Règles de code

- Pas d'attribut `style` sauf valeur réellement dynamique.
- Préfixe de classe par page (`.stk-`, `.crs-`, `.rcp-`, `.mnu-`) seulement pour la mise en page propre, jamais pour redéfinir un composant de la section 3.
- Police : Nunito embarquée (ou repli `system-ui`), pas d'appel à Google Fonts.
- Avant de livrer : aucune couleur hex hors `:root`, aucun emoji, aucune nouvelle classe `*-btn`, rendu correct en mode sombre.
