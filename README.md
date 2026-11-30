# ERA Intelligence

Cockpit de décision pour revendeurs Vinted. **Redrip exécute, ERA décide.**
Extension Chrome MV3 · WXT · React · TypeScript strict · Dexie (IndexedDB) · local-first, aucune télémétrie.

## Installer (Chrome) — sans rien compiler

Le plus simple : l'archive de la version, `ERA-Intelligence-vX.Y.Z.zip`. La décompresser ; le dossier obtenu contient
directement `manifest.json`. Puis `chrome://extensions` → **Mode développeur** → **Charger l'extension non empaquetée**
→ ce dossier. Sinon, depuis le dépôt :

1. Télécharger le dépôt (ZIP) et le décompresser.
2. Ouvrir `chrome://extensions` → activer **Mode développeur** (en haut à droite).
3. **Charger l'extension non empaquetée** → choisir le dossier **`extension/`** (celui qui contient `manifest.json`),
   pas la racine du dépôt.

## Mise à jour automatique (Mac) — plus aucun ZIP

**Une seule fois**, dans le Terminal (Applications → Utilitaires → Terminal) :

```bash
curl -fsSL https://raw.githubusercontent.com/s22pp/Vinted-claude-extension-/refs/heads/claude/adoring-keller-jahd0y/scripts/mac/install-auto-update.sh | bash
```

puis, **une seule fois** dans Chrome : `chrome://extensions` → Mode développeur → **Charger l'extension non empaquetée**
→ le dossier **`ERA-extension`** de votre dossier personnel. L'identifiant d'ERA est fixé (clé publique dans le
manifest) : vos données restent, quel que soit le dossier chargé. Par prudence, faites d'abord une sauvegarde
(Réglages → Sauvegarde).

Ensuite, plus rien à faire :

- toutes les heures (et au démarrage du Mac), un petit script lancé par macOS (`launchd`) lit la version publiée sur
  GitHub ; quand elle change, il télécharge la nouvelle et remplace le dossier `~/ERA-extension` d'un coup (dépôt
  public : aucun mot de passe ; journal dans `~/Library/Application Support/ERA/update.log`) ;
- ERA voit la nouvelle version dans son dossier (toutes les 5 minutes) : une notification « Nouvelle version d'ERA
  prête » et un bandeau dans le tableau de bord avec **Mettre à jour ERA** — **un clic**, ERA se recharge et rouvre le
  tableau de bord (jamais au milieu d'une opération Vinted ou d'une tournée) ;
- au choix (Réglages → Mettre à jour ERA → **Mettre à jour tout seul**, désactivé par défaut) : ERA se recharge seul
  dès que rien ne tourne et qu'aucune page d'ERA n'est ouverte (un rechargement les fermerait). Désactivé par défaut
  tant que le rechargement n'a pas été vu marcher sur votre Mac : dans le navigateur de test, Chrome ne relance pas
  une extension chargée en ligne de commande après un rechargement, donc cette étape n'y est pas prouvée ;
- les fichiers sont **copiés dans** le dossier, jamais remplacés d'un coup, et le manifeste en dernier : une page
  d'ERA ouverte sur l'ancienne version retrouve toujours ses fichiers (gardés 30 jours) ;
- une notification dit « ERA mis à jour : 0.37.0 → 0.38.0 ».

Retirer la mise à jour automatique (le dossier et ERA restent tels quels) :

```bash
curl -fsSL https://raw.githubusercontent.com/s22pp/Vinted-claude-extension-/refs/heads/claude/adoring-keller-jahd0y/scripts/mac/uninstall-auto-update.sh | bash
```

Seules les versions publiées (« Release ») arrivent : chacune a passé toute la suite de tests sur le faux Vinted
(jamais une validation sur votre compte réel).

Sans le script (ou sur Windows) : `git clone -b claude/adoring-keller-jahd0y https://github.com/s22pp/Vinted-claude-extension-.git ~/ERA`,
charger `~/ERA/extension`, puis à chaque version `~/ERA/scripts/update.sh` (= git pull) : ERA se recharge seul de la même façon.

Pour développer : `npm install && npm run build` (sortie `.output/chrome-mv3`) ; `npm run release` régénère `extension/` et le ZIP.

Premier lancement : onboarding. Importer depuis Vinted (onglet vinted.fr connecté, lecture seule, 10 requêtes au plus avec les achats), CSV, saisie, ou démo clairement étiquetée.

## Développer / tester

```bash
npm run dev            # WXT + rechargement à chaud
npm test               # Vitest — moteurs (argent, comparables, pricing, stagnation, capital, deal score, offres, apprentissage)
npm run e2e            # build + Playwright sur l'extension chargée (3 navigateurs en parallèle ; PW_WORKERS=1 pour déboguer)
npm run compile        # tsc strict (variables et paramètres inutilisés refusés)
npm run lint           # ESLint : règles des hooks React et erreurs courantes
npm run qa:screens     # build + captures pleine page des écrans clés (démo) → .output/screens
npm run icons          # régénère les PNG depuis assets/era-mark.svg
npm run perf           # temps de calcul des moteurs sur un gros compte synthétique (700 articles, 26 500 observations)
npm run analyze        # build avec source maps : octets par module dans chaque fichier livré
```

Le calcul du tableau de bord est découpé en trois couches pures (`src/app/era-data.ts`), recalculées chacune seulement quand ses données changent : enregistrer une fiche d'atelier ou écarter un conseil ne refait que la dernière (≈ 1 ms sur un gros compte, contre 134 ms en v0.24).

## Architecture

```
src/domain         entités (types TypeScript + validation à l'écriture), argent en centimes (UNKNOWN ≠ 0), provenance
src/data           Dexie, repository, adapters (démo / Vinted lecture seule + budget d'appels), import CSV/Vinted
src/intelligence   moteurs purs : comparables, pricing, stagnation, capital, seller model, buy/deal score,
                   offres, annonce + bouclier, apprentissage, décision
src/app/screens    un fichier par écran, chargé à la demande (Today, Stock, Atelier, Capital, Item, Market, Buy,
                   Sales, Colis, Comptabilité, Insights, Outils, Réglages)
src/app/components les morceaux partagés ou volumineux (fiche d'atelier, tableau du stock, analyse de prix,
                   cartes des réglages, onglets de section…)
src/ui             design system : tokens, composants, graphiques SVG, illustrations, logo
```

Un écran n'importe jamais un autre écran : ce qu'ils partagent vit dans `src/app/components`, pour qu'ouvrir un écran ne charge que son code.

## Quand un écran plante

Chaque écran est isolé : une erreur d'affichage montre ce qui s'est passé avec « Réessayer », « Aller à Aujourd'hui » et « Recharger », le menu et les autres écrans restent utilisables, et vos données ne sont pas touchées. L'erreur est gardée dans ce navigateur (les 20 dernières), jamais envoyée : Réglages → Diagnostic → « Copier le rapport » l'inclut, pour me la transmettre.

## Garde-fous Vinted

- Lecture : endpoints vérifiés, `GET`, via la session de l'onglet ouvert. Écriture : seulement les automatisations activées (ci-dessous).
- Budget : 60 appels / session · 12 / min · 1,2 s d'espacement · 2 pages max. **403/429 = arrêt total 6 h.**
- « Analyser le stock » (jusqu'à 4 recherches par article) s'arrête avant d'entamer la même réserve et dit combien d'articles restent pour plus tard.
- Réserve pour vos clics : ce qui tourne tout seul (actualisation, alertes d'achat, automatisations) ne démarre plus sous 20 appels restants ; un passage sauté est écrit une fois dans le journal, comme une limite d'ERA. À côté de chaque programmation, ERA affiche ce qu'elle lit au minimum par heure et en combien d'heures elle atteint la réserve, navigateur ouvert.
- ERA ne publie jamais une annonce, ne suit personne et ne change jamais un prix automatiquement. Il ne supprime qu'une **ancienne annonce republiée**, sans favoris, une fois la copie en ligne, après votre confirmation.
- Modifier le prix d'une annonce depuis la fiche article : **EXPERIMENTAL**, un article à la fois, après confirmation explicite.
- **Automatisations (EXPERIMENTAL, désactivées par défaut)** — Outils → Automatisations :
  - *Favoris → message et offre* : à un nouveau favori, un message et (si le coût d'achat est connu) une offre, jamais sous coût + marge. **Messages au choix** : une dizaine de messages naturels (tutoiement ou vouvoiement) qui parlent de « la veste Ralph Lauren » plutôt que du titre complet (taille, référence ERA) ; aperçu sur une de vos annonces ; vos propres messages en plus. Plusieurs cochés = chaque membre en reçoit un (toujours le même pour un favori donné) ;
  - *Offre groupée* : un membre met **plusieurs** de vos articles en favori → **un seul** message pour le lot (« la veste Ralph Lauren et le pull Lacoste »), avec un prix de lot (remise réglable, 15 % par défaut) jamais sous la somme de vos planchers ; un coût inconnu → aucun prix promis ;
  - *Offres reçues* : acceptée au-dessus d'un seuil, une contre-offre entre deux, refusée en dessous — jamais sous le plancher.
  - *Colis livré → message à l'acheteur* : à chaque passage, ERA lit vos 20 dernières ventes (1 lecture) ; une commande que Vinted dit **livrée** reçoit **un seul** message dans sa conversation (par défaut : valider la commande si l'article plaît, laisser une évaluation, s'abonner à votre compte ; « Bonne journée » avant 18 h, « Bonne soirée » après ; modifiable). Jamais pour une commande en route, annulée, déjà validée ou de plus de 21 jours ; jamais deux fois. Le message est relu dans la conversation : « relu » seulement s'il y apparaît, sinon « non confirmé ». « Dès que » = au passage suivant la livraison, avec un onglet vinted.fr ouvert. Le mot « livré » du statut et la conversation de la commande sont **NON VÉRIFIÉS** sur votre compte : simulez d'abord.
  - Écritures limitées à une **liste blanche** de routes (conversation, message, offre, réponse à une offre ; plus, sur votre clic seulement : brouillon, bordereau, masquer, suppression d'une ancienne annonce republiée, envoi d'une photo pour une copie) ; 12 s minimum entre deux envois, 40 par jour, 5 par passage ; tout reste dans le budget de lecture ; 403/429, déconnexion ou budget épuisé = arrêt immédiat.
  - « Simuler » ne fait que lire ; chaque action (ou simulation) est écrite dans un **journal**. La planification ne tourne qu'avec un onglet vinted.fr déjà ouvert.
  - Routes et champs relevés dans des extensions du marché (faits d'interopérabilité, aucun code repris) : **NON VÉRIFIÉS** sur votre compte tant que le journal ne les montre pas fonctionner.
- **Brouillon Vinted pré-rempli (EXPERIMENTAL)** — Atelier → « Créer le brouillon sur Vinted » : titre, description, prix, état, et les identifiants que Vinted lui-même propose (catégorie suggérée pour le titre, marque au nom exact, taille exacte de la catégorie, format de colis). Ce qui ne correspond pas reste vide. **Jamais publié** : vous ajoutez les photos et publiez sur Vinted. Relu sur Vinted avant d'être annoncé.

## Code tiers

Des extensions commerciales ont été examinées uniquement pour relever des **faits d'interopérabilité** (noms de routes et de champs de l'API Vinted). **Aucune ligne de leur code n'est reprise** : leur code est protégé par le droit d'auteur. Les fonctionnalités d'ERA sont écrites de zéro.

## Ce qui est vérifié — et ce qui ne l'est pas

Les tests automatiques utilisent des données fictives : **ils prouvent la logique d'ERA, pas le fonctionnement réel de Vinted.**
Réglages → *Intégrations Vinted* affiche, pour cet appareil et route par route, ce qui a réellement fonctionné (d'après l'import, les recherches, le diagnostic et le journal des écritures) : **Vérifié ici**, **Partiel** (certaines routes seulement), **Échec** (le dernier essai a échoué, avec la réponse de Vinted) ou **NON VÉRIFIÉ / EXPERIMENTAL** (jamais vu fonctionner ici). Un arrêt dû à une limite d'ERA (budget d'appels, espacement) est dit comme tel, jamais comme une erreur Vinted. « Vérifier maintenant » relance toutes les lectures (GET uniquement).

| Intégration | Statut |
| --- | --- |
| Import garde-robe, ventes | utilisé en réel, champs non garantis |
| Statut « réservé » (`is_reserved`) | NON VÉRIFIÉ |
| Recherche de comparables : `catalog/items` répond **HTTP 404** sur le compte réel (observé le 29/09/2026) ; repli : lecture des cartes de la page de recherche Vinted (titre, marque, état, taille, prix de l'article — jamais celui « protection incluse » ; total inconnu), API réessayée tous les 7 jours | EXPERIMENTAL · NON VÉRIFIÉ |
| Achats (`my_orders?type=purchased`, repli : apprentissage depuis la page Mes commandes) | NON VÉRIFIÉ |
| Commandes « à traiter » (`transaction_user_status: needs_action` dans `my_orders`) | NON VÉRIFIÉ |
| Modification de prix | EXPERIMENTAL |
| Automatisations : notifications de favoris, conversations, messages, offres (`/web/api/notifications/notifications`, `/api/v2/conversations`, `/api/v2/transactions/{id}/offers`, `offer_requests/{id}/accept\|reject`, `/api/v2/inbox`) | EXPERIMENTAL · NON VÉRIFIÉ |
| Brouillon pré-rempli (`item_upload/suggestions/categories`, `item_upload/brands`, `item_upload/size_groups`, `catalogs/{id}/package_sizes`, `item_upload/drafts`) | EXPERIMENTAL · NON VÉRIFIÉ |
| Bordereau (`conversations/{id}`, `shipments/{id}/label_url`, `transactions/{id}/shipment/order`), masquer (`items/{id}/is_hidden`) | EXPERIMENTAL · NON VÉRIFIÉ |
| Republication sans perte (`item_upload/items/{id}`, `POST /api/v2/photos`, `item_upload/drafts`, `POST items/{id}/delete`) | EXPERIMENTAL · NON VÉRIFIÉ |
| Repères sur les pages vinted.fr, bouton « Réponses ERA » dans la messagerie (lecture de la page, aucun appel) | EXPERIMENTAL · NON VÉRIFIÉ |
| Colis : lieux et code de suivi lus dans la conversation de la commande (`conversations/{id}`, champs à coordonnées) | EXPERIMENTAL · NON VÉRIFIÉ |
| Compléter une description : champ description de la page de modification, puis relecture `item_upload/items/{id}` | EXPERIMENTAL · NON VÉRIFIÉ |

Pour les écritures, seul compte ce que Vinted a **accepté et montré à la relecture sur cet appareil** (journal) : un envoi non confirmé reste « envoyé, non confirmé », une simulation ne compte jamais. C'est la seule preuve qu'une route fonctionne sur votre compte ; à côté de l'action, le drapeau EXPERIMENTAL devient alors « Vérifié ici ».

Réglages → Vinted indique aussi à quoi sont passées les requêtes de la session (import, recherche, automatisations…), pour qu'un « budget épuisé » dise ce qui l'a consommé.

## Republications : un article, une mémoire

Republier (supprimer puis remettre en ligne, à la main ou avec n'importe quel outil) donne à l'annonce un nouvel identifiant Vinted, 0 vue et 0 favori. ERA ne crée pas pour autant un nouvel article :

- **Rapprochement à l'import** : une annonce qui disparaît de la garde-robe (lue en entier) et une nouvelle annonce avec la **référence ERA** dans le titre (certain) ou le **même titre, même marque, même taille** (déduit) sont le même article. Coût, date d'achat, historique des prix et prédictions sont conservés. Fenêtre : 30 jours après la disparition.
- **Âges** : la 1re mise en ligne compte pour le capital immobilisé, la stagnation et vos délais de vente ; vues et favoris viennent de l'annonce actuelle.
- **Historique** : « Annonce retirée » puis « Republié », avec les vues et favoris que Vinted a remis à zéro. Rapprochement faux (deux exemplaires, un titre) ? « Séparer » dans l'historique de l'article.
- **Décisions** : aucune autre action proposée pendant 7 jours après une republication (son effet sur les vues est mesuré) ; une republication sans effet n'est pas reproposée.
- **Disparition sans republication** : l'annonce passe « retirée » et l'article sort du stock (déduit) ; si une commande la nomme, c'est une vente.
- Garde-robe de plus de 192 annonces (2 pages lues) : ERA ne conclut rien d'une absence.

## Republier sans rien perdre (EXPERIMENTAL)

Fiche article → **« Republier sans rien perdre »** (annonce en ligne, ni réservée ni masquée) :

1. ERA lit l'annonce sur Vinted et **refuse s'il y a un seul favori** (une republication les ferait perdre ; favoris non confirmés = refus aussi).
2. Il la copie dans un **brouillon** : mêmes titre, description, prix, catégorie, marque, taille, état, couleurs, format de colis, et **les mêmes photos**, téléchargées depuis les serveurs d'images de Vinted puis renvoyées (tout ou rien : si une photo échoue, aucun brouillon ; le budget d'appels doit couvrir la copie entière avant de commencer). Le brouillon est relu. **Rien n'est publié, rien n'est supprimé.**
   **Prix de la copie** : le prix actuel par défaut ; vous pouvez en choisir un autre (la baisse prévue par votre plan est proposée, jamais appliquée d'office). Le brouillon est relu avec ce prix ; un autre prix relu est signalé et la copie reste en attente, jamais annoncée comme faite. L'ancienne annonce garde son prix.
3. **Publier la copie sur Vinted** (depuis ERA, un clic) : la page du brouillon est ouverte en arrière-plan, son unique bouton de publication cliqué, puis la copie relue (publiée seulement quand Vinted ne la donne plus comme brouillon) ; « Ouvrir la copie sur Vinted » reste là pour la vérifier ou la publier vous-même. À l'import suivant, la copie rejoint **le même article** (jamais un doublon) : coût, date d'achat, 1re mise en ligne et historique restent.
4. « Supprimer l'ancienne annonce » : ERA revérifie sur Vinted que la copie est publiée et que l'ancienne n'a toujours aucun favori, demande confirmation, supprime, puis relit. Non confirmé par la relecture → rien ne bouge dans ERA, le prochain import tranche.

Nouvelle autorisation : `https://*.vinted.net/*` (serveurs d'images de Vinted), lue seulement pour copier les photos de **vos** annonces.

## À envoyer, bordereaux, masquer

- **Ventes → À envoyer** : chaque commande que Vinted dit en attente du vendeur, avec un **contrôle avant envoi** (conformité, photo avant emballage, format du colis, ancien code-barre masqué) complété par ce qui aurait évité vos remboursements passés (défauts en photo, mesures, étiquettes, emballage protégé).
- **Obtenir le bordereau (EXPERIMENTAL)** : comme le bouton de Vinted — un bordereau déjà prêt est récupéré ; sinon il est commandé en imprimable avec le dépôt proposé par Vinted et votre adresse par défaut, puis attendu ~25 s. Ouvert pour impression **et enregistré en PDF** dans `Téléchargements/ERA-bordereaux/` (date de vente + article, ex. `2026-09-20_sweat-nike-vintage-l.pdf`) ; journalisé avec l'hôte qui sert le PDF.
- **Tous les bordereaux** (dès 2 commandes à envoyer) : après confirmation, une commande après l'autre, chaque PDF enregistré ; au premier blocage (403/429, déconnexion, budget), ERA s'arrête et dit combien restent. Un PDF que le navigateur n'a pas pu enregistrer est signalé « non enregistré », jamais comme enregistré.
- ERA **ne fabrique jamais** de bordereau : seul celui émis par Vinted porte un numéro de suivi et un envoi payé valables.
- **Masquer / réafficher (EXPERIMENTAL)** depuis la fiche article, relu sur Vinted : le statut dans ERA suit ce que Vinted confirme.

## Remettre en vente un similaire

Fiche article → **« Remettre en vente un similaire »** : vous avez racheté le même genre d'article ? Indiquez combien, la taille, l'état et le coût : ERA crée les fiches dans l'Atelier, prêtes à compléter.

- **Repris** : marque, modèle, catégorie, format du colis ; le **prix réellement encaissé** sur l'article modèle sert de référence de prix ; sur Vinted, le brouillon réutilise les **identifiants de l'ancienne annonce** (catégorie, marque, et la taille si c'est la même) au lieu de les redemander.
- **Jamais repris** : mesures, défauts, couleurs, composition, photos, référence produit — c'est un autre article, ils se lisent sur lui.

## Ajouter un lot

Stock (ou Atelier) → **« Ajouter un lot »** : une ligne par article, comme vous le diriez (« Chemise Pierre Cardin L très bon état »). ERA lit la marque, le type d'article, la taille et l'état dans la ligne (ce qui n'y est pas reste à compléter, une marque non lue reste « Inconnue ») et crée une fiche par ligne dans l'Atelier. Le prix payé est réparti **au centime près** : selon ce que ce genre d'article vous rapporte (vos ventes), ou à parts égales. Chaque part est marquée « déduite ».

## Outils du vendeur (2.0)

**Outils** réunit quatre outils dans une même grille :

- **Générateur d'annonces** : un article du stock (ou une saisie libre), son accroche, son style ou son époque, sa coupe.
  - Il donne d'un coup le titre « [emoji] [accroche] [marque] [modèle] – [style] ([taille] [coupe]) », tenu à 60 caractères (la coupe saute d'abord).
  - Il donne aussi une description structurée : état, coupe, bloc de mesures à remplir (« Longueur : __ cm | Aisselle à aisselle : __ cm ») et expédition sous 24 h.
  - Puis 10 à 15 hashtags, et le prix conseillé (médiane du marché + 10 %, seulement après une analyse).
  - **Copier tout**, ou **Injecter sur Vinted** : une annonce en ligne voit son titre et sa description remplacés puis relus ; un article pas encore en ligne part dans sa fiche de l'Atelier, où se crée le brouillon.
- **Calculateur sourcing** : prix d'achat, frais, prix de revente (ou la médiane d'une analyse).
  - Profit net après 10 % de négociation, ROI, multiple de mise.
  - Le verdict : **ACHETER** (ROI ≥ 80 % et profit ≥ 20 €), **NÉGOCIER** avec le prix maximum à proposer, **PASSER** (profit < 12 € ou ROI < 40 %).
  - Une case « acheté sur Vinted » ajoute la protection acheteur.
- **Studio photo**, chargé à la demande :
  - recadrage 3:4 (le cadre se déplace à la souris ou au clavier) ;
  - réduction à 1 600 px, JPEG ou WebP ;
  - fichiers nommés d'après l'article, téléchargés dans « ERA Studio ».
  - **Aucune retouche** de lumière, de contraste, de netteté ou de couleur : Vinted veut l'article tel qu'il est, et ERA dit plutôt quelle photo refaire.
- **Messagerie & négociation** :
  - les réponses types, modifiables, avec `{marque}`, `{prix}`, `{prix_cible}`, `{prix_plancher}` ;
  - la **relance déblocage trésorerie** : pour un colis livré depuis plus de 24 h et une commande pas encore validée, un message courtois, copié ou envoyé dans la conversation (une fois par vente, relu sur Vinted). Elle est aussi dans Ventes → Colis.

Ailleurs :

- **Marché → Radar de sourcing** : des recherches sauvegardées (marque, catégorie, taille, prix max, état minimum), scannées sur votre clic, une recherche Vinted chacune.
  - Les imitations (« façon »), les lots, les pièces enfant, les articles abîmés et les autres marques sont écartés.
  - Chaque annonce porte sa marge estimée face à la médiane locale : vos ventes, sinon les prix du scan, dit comme tel.
  - **Ouvrir sur Vinted** ou **Ajouter aux achats** (coût protection comprise).
- **Stock** :
  - le filtre **Articles stagnants** (30 jours en ligne ou plus) ;
  - **Créer un lot** de 2 à 5 articles : votre remise (−15 % par défaut), le profit net du lot, le capital libéré, puis l'annonce du lot avec ses hashtags.
- **Comptabilité** :
  - les dépenses récurrentes **en 1 clic** (cartons, scotch, trajet de sourcing, pressing, boost) : le dernier montant saisi revient, et la première fois rien n'est inventé ;
  - **Export CSV comptable** (UTF-8 avec BOM, pour Excel et Numbers) : date, référence archive #001, article, marque, coût d'achat, frais annexes, prix de vente, profit net, cumul annuel et seuil DAC7, puis les dépenses et les totaux.

## Coûts manquants en un clic

Dans le Stock, un article sans coût d'achat n'affiche pas un conseil à lire : **« + Saisir le coût d'achat »** ouvre le champ dans la ligne même, Entrée enregistre, la marge suit aussitôt.

Aujourd'hui → **« coûts d'achat manquent »** ouvre la saisie rapide : les articles vendus d'abord (leur bénéfice est inconnu), puis les plus chers. Si un **achat Vinted** correspond à l'article, il est proposé (prix + protection acheteur, port à ajouter) : **« Utiliser »**. Sinon, tapez le montant, Entrée : le suivant est prêt. Un coût inconnu n'est jamais compté comme zéro.

## Dossier d'envoi (litige)

Ventes → À envoyer (ou la fiche d'un article vendu) → **« Dossier d'envoi »** : une page imprimable (PDF) avec l'article tel que décrit (état, défauts, mesures), l'annonce, la vente, la conversation Vinted, le **contrôle avant envoi avec l'heure de chaque coche** (« non coché » sinon) et l'historique de l'annonce. Seulement ce qu'ERA a enregistré ; les photos restent sur Vinted et votre téléphone.

## Repères ERA sur les pages Vinted (EXPERIMENTAL)

Sur une recherche, un profil ou une annonce vinted.fr, chaque article d'une de **vos niches** (liste de courses : 3 ventes et plus d'une même marque et d'un même type) porte un repère : **« ERA ✓ marge ~X € »** sous votre prix max, **« votre max X € »** au-dessus, **« ⚠ niche à éviter »** si elle se vend mal chez vous. Sur la page d'une annonce, la barre ERA dit **« Cote ERA : 24–35 € · Marge est. +X € »** : la fourchette est celle de **vos propres ventes** dans la niche (la moitié centrale de ce que vous avez encaissé), la marge estimée est votre prix médian moins ce que l'article vous coûterait (protection acheteur comprise, port en plus). ERA lit seulement ce que la page affiche (titre et prix du lien, données produit de l'annonce) : **aucune requête**, rien de cliqué ni de modifié sur Vinted. Vos propres annonces n'ont pas de repère. Réglages → désactivable. Dépend de la construction des pages Vinted : peut cesser de fonctionner si Vinted la change.

## Alertes d'achat

Buy → Scanner → **Alertes d'achat** : après chaque actualisation automatique, vos 3 meilleures niches sont cherchées une fois chacune sur Vinted (lecture seule, dans le budget). Une annonce **sous votre prix max** qu'ERA ne vous a pas encore montrée est gardée et annoncée par une notification (si activée) ; jamais vos propres annonces, chaque annonce une seule fois. « Vérifier maintenant » lance la même recherche à la main.

## Compléter les descriptions de vos annonces

Stock → **Qualité** → « Lire N descriptions sur Vinted » (lecture budgétée), puis **« Compléter la description »** sur une annonce trop courte ou sans mesures :

- **votre texte est gardé tel quel** ; ERA ajoute dessous seulement ce qui manque, d'après ce qu'il sait de l'article : taille, état, défauts et composition notés dans la fiche, mesures à plat ;
- une mesure qu'ERA ne connaît pas reste **« __ cm »** : vous la lisez sur le vêtement et la tapez — **ERA n'invente aucune mesure ni composition** ; rien ne part sur Vinted tant qu'il reste un « __ » ;
- **Copier** pour coller vous-même sur Vinted, ou **« Remplacer sur Vinted »** (EXPERIMENTAL) : après confirmation, une annonce à la fois, ERA ouvre la page de modification en arrière-plan, écrit **le champ description seul** (jamais la catégorie, le prix ou les photos ; au moindre doute sur la page, rien n'est enregistré), enregistre, puis **relit Vinted** : « fait » seulement si le nouveau texte y apparaît. Chaque envoi compte dans le budget d'appels et s'écrit dans le journal.

## Pilote automatique : vos tournées, à vos heures (EXPERIMENTAL)

Outils → Automatisations → **Pilote automatique** (désactivé par défaut, vraies données seulement) : à vos heures (**9 h, 13 h et 21 h** par défaut ; de 1 à 4 tournées, « Ajouter une tournée » / ✕), ERA fait une tournée **dans votre Chrome**. Chaque tâche est un agent spécialisé, sans IA sauf les réponses Gemini (votre clé) : **zéro jeton Claude** par tournée, et les agents partagent leurs lectures (votre identifiant Vinted, la messagerie) pour envoyer le moins de requêtes possible :

1. lit votre stock et vos ventes ;
2. fait les automatisations que vous avez activées et enregistrées : offres reçues, favoris (message et offre), remerciement « colis livré » (merci, évaluation si l'article a plu, abonnement au compte) ;
3. si vous l'avez coché, **prépare les bordereaux** des colis à envoyer : récupérés, ou commandés comme le bouton de Vinted, puis enregistrés en PDF dans `Téléchargements/ERA-bordereaux/` (il ne reste qu'à imprimer et déposer) ;
4. lance les alertes d'achat et la sauvegarde si elles sont activées ;
5. relève **ce qui a suivi** les messages et offres (réponses, ventes) dans la base des contacts (voir plus bas) ;
6. termine par **une notification calme** : ce qui a été fait, la suite de vos messages, ce qui reste pour vous (colis à déposer d'abord), et le nombre de requêtes Vinted de toute la tournée. Un arrêt est expliqué simplement (« Vinted a demandé une pause… vos données sont intactes »). Un clic l'ouvre dans ERA.

- **Chrome doit être ouvert** à l'heure de la tournée (une extension ne tourne pas navigateur fermé). Chrome fermé à l'heure : la tournée est faite à l'ouverture si elle date de moins de 3 h et que la suivante n'est pas dans moins d'1 h, sinon la suivante vient.
- **Onglet vinted.fr** : ERA utilise le vôtre s'il répond ; sinon il en ouvre un **en arrière-plan** (il recharge une fois une première ouverture ratée) et le **referme** après. Il ne recharge ni ne navigue jamais vos onglets.
- **Session** : 60 requêtes par session, 12 par minute, inchangé. Une session finit avec Chrome **ou après 3 h sans aucune requête à Vinted** : chaque tournée de la journée repart avec son budget, même Chrome resté ouvert des jours (avant, les tournées s'arrêtaient dès le 2ᵉ jour). Après un blocage (403/429), rien ne repart seul : il faut redémarrer Chrome.
- **Budget visible dans Pilote** : une jauge montre les requêtes restantes sur 60, la réserve de 20 que les tournées automatiques ne touchent jamais, les 5 dernières gardées pour un clic urgent, et l'heure à laquelle le budget redevient plein. Une tournée **lancée à la main** (« Lancer » ou « Simuler ») peut descendre jusqu'à 5 ; une tournée programmée s'arrête à 20. Une tournée arrêtée faute de budget dit à quelle heure elle pourra reprendre, et si elle avait déjà envoyé quelque chose, ERA l'annonce clairement (« Arrêté après 1 envoi(s) : ceux-là sont partis, rien d'autre »).
- Mêmes garde-fous que tout le reste : budget de la session et sa réserve pour vos clics, 12 s entre deux envois, 40 par jour, **arrêt immédiat** sur un blocage (403/429) ou une déconnexion, journal de chaque action.
- **Jamais seul** : déposer les colis, prendre les photos, choisir les photos d'une nouveauté (le physique). Baisser un prix ou republier ne se font seuls que si vous l'avez activé (cases du Pilote) ou choisi (liste « À republier ») ; publier une nouveauté reste un clic dans l'Atelier. La notification de fin de tournée vous rappelle ce qui reste.
- Aucune tâche dans le cloud ne touche votre compte : tout se passe dans votre navigateur, avec votre session. Une tâche Claude dans le cloud ne peut pas se connecter à votre Vinted sans votre mot de passe, depuis un serveur : exactement l'activité automatisée qui a fait bloquer le compte.

### Tâche de la semaine

Dans la carte Pilote automatique, **Tâche de la semaine** (cochée par défaut, jour : lundi, modifiable). Au premier passage du jour choisi, après la tournée, et sans aucune requête à Vinted :

1. **bilan de la semaine** : ventes et chiffre, mises en ligne (face à votre objectif s'il est réglé), articles en attente dans l'Atelier, remboursements ;
2. **ce qui marche** : le message qui obtient le plus de réponses, l'offre qui fait le plus acheter, le meilleur délai après un favori, le meilleur moment pour republier (seulement quand assez d'envois sont mesurés) ;
3. **ce que la semaine vous demande** : baisses de prix prévues, annonces à republier (en ligne depuis 30 jours ou plus sans favori ; jamais une annonce avec des favoris), articles à mettre en ligne ;
4. **données relevées** : tous les contacts et ce qui les a suivis, en CSV (Excel français) dans `Téléchargements/ERA-bilans/semaine-AAAA-MM-JJ.csv`.

Une notification séparée « Bilan de la semaine » (un clic ouvre Automatisations), une ligne au journal. « Faire la tâche de la semaine maintenant » la lance tout de suite. Chrome fermé tout le jour choisi : elle est faite au premier passage après 8 jours. Le bilan du lundi (Analyses) ne part plus en double quand la tâche de la semaine est active.

## Messages des acheteurs (EXPERIMENTAL)

Automatisations → **Messages des acheteurs** (et dans chaque tournée du pilote). But : ne plus ouvrir Vinted pour
répondre.

- Une **question simple** sur une annonce (taille, état, mesures, matière, prix affiché) reçoit une réponse rédigée par
  Gemini (votre clé, Réglages) **à partir des seuls faits d'ERA** (fiche, Atelier, description), vérifiée (un chiffre,
  une matière, une affirmation absents des faits = pas d'envoi), et envoyée seule seulement quand rien n'y est
  incertain. Une réponse du type « je vérifie et je reviens vers vous » n'est jamais envoyée seule.
- **Jamais de réponse automatique** à un problème de commande (remboursement, retour, colis abîmé ou perdu, litige), à
  une demande de contact hors Vinted, à un prix ou un lot, à une commande en cours.
- Tout ce qu'ERA n'envoie pas seul attend dans **Messages à voir** (Automatisations) : le message de l'acheteur, la
  réponse proposée quand c'est possible, modifiable, **Envoyer** — depuis ERA, sans ouvrir Vinted. « Mettre de côté »
  le retire. Un message auquel vous avez répondu ailleurs disparaît seul.
- Lit la messagerie (déjà lue par l'agent des offres quand il tourne), puis jusqu'à 4 conversations où l'acheteur a
  écrit en dernier dans les 3 derniers jours ; 3 réponses au plus par passage ; 12 s entre deux envois, 40 envois
  automatiques par jour, arrêt sur un blocage. Chaque envoi au journal et dans la base des contacts.
- Champs de la messagerie Vinted **non vérifiés** sur votre compte : le premier passage réel le dira (journal).

## Le tapis des colis (écran Colis)

En haut de **Colis** : chaque colis en cours est une boîte à son étape — deux lignes (mes ventes, mes achats), cinq
étapes (à envoyer, déposé, en transit, au point relais, livré), d'après les statuts lus au dernier import ; en corail,
ceux en retard. Quand un colis change d'étape, sa boîte glisse jusqu'à la suivante (sans saut ; saut direct en
mouvements réduits). Un clic sur une boîte mène à sa ligne détaillée.

## Flux : ce qui vous attend (premier écran)

ERA s'ouvre sur **Flux**.

**Ce qui s'affiche**
- Une phrase dit où en est l'activité : profit de 30 jours, capital immobilisé et ce qui dort, colis, décisions.
  Chaque chiffre filtre la file.
- La carte de l'argent montre le capital du stock par ancienneté ; un clic sur une bande filtre.
- La file réunit tout ce qui vous attend, classé par urgence puis par argent en jeu.

**Agir sur une décision**
- **Appliquer** : en un clic. Un prix est mis dans ERA, pas sur Vinted.
- **Pourquoi** : les raisons et, pour un prix, le curseur des conséquences (marge, rendement, place parmi les
  comparables, délai attendu).
- Au clavier : J/K, Entrée, E, S, X, `/`, Échap.

**Demander** (barre du haut, compris localement)
- « libérer 300 € » propose les articles à vendre vite. C'est une estimation, jamais sous un coût connu.
- « objectif 1 000 € par mois » chiffre les ventes, annonces et achats nécessaires, selon votre rythme.
- Une marque filtre la file.

## La journée d'ERA (écran Aujourd'hui)

En haut d'**Aujourd'hui** (vraies données) : votre journée sur une ligne. Les tournées du pilote à leurs heures — faite
(✓), interrompue (!), en retard (Chrome fermé ?, elle peut encore passer dans les 3 h), manquée, prochaine avec son
compte à rebours — et une tournée lancée à la main là où elle a eu lieu. Chaque action réelle d'ERA (messages, offres,
prix, bordereaux, publications) est un point à son heure ; survol : l'heure, le type, l'article ; une simulation n'y
figure jamais. Clic sur une tournée : ce qu'elle a fait, ligne par ligne comme sa notification. Dessous, **ce qui
reste pour vous**, en grand : colis à emballer et déposer, articles à photographier et mettre en ligne, messages à voir
— un clic mène au bon écran. Tout vient du journal et des données d'ERA.

## La boutique en 3D

Stock → **Boutique 3D** : votre stock comme une boutique. Un portant par catégorie (10 vêtements au plus, sinon
plusieurs portants), chaque article pendu à son cintre **avec sa photo Vinted** (lue par l'extension, telle quelle ;
sans photo : une silhouette neutre avec le titre, jamais une image inventée), ce qui demande une action en tête de
rail ; au fond, un portant **À envoyer** et un portant **Vendus ce mois**. Une étiquette sur chaque cintre dit l'état
(à envoyer, baisse à faire, stagne, en ligne, réservé, masqué, vendu). Les filtres (À envoyer, Baisse à faire, À
republier, Qui stagnent, Vendus) allument leurs étiquettes en orange et éteignent le reste. Survol : titre, prix, état.
Clic (ou flèches + Entrée) : le vêtement sort du portant, la caméra s'avance jusqu'à lui sans coupure, et sa carte
montre la photo, les vues, favoris, jours en ligne et **la prochaine action**, avec « Ouvrir la fiche ». Mouvements
réduits : saut direct. three.js n'est chargé que sur cette vue ; WebGL indisponible → la liste reste là. Méthode :
`.claude/skills/era-visuel/SKILL.md` (celle du blueprint « Stadium » d'Omnya Lab, **adaptée** à un stock de vêtements,
pas recopiée ; jamais de photo d'article générée ou retouchée par IA).

## Ouvrir ERA, changer de page : une boutique en 3D

- **À l'ouverture**, la caméra descend dans la boutique : un sol quadrillé et, pour chaque page, une porte de lumière à la couleur de son icône dans le menu. La page s'assemble en profondeur, bloc après bloc (moins d'une seconde).
- **En changeant de page**, la caméra marche jusqu'à la pièce de la page en un seul mouvement : vers l'avant en descendant le menu, vers l'arrière en le remontant, en profondeur en entrant dans un article ou un colis. La nouvelle page avance depuis la profondeur dans le même sens. Un clic en plein mouvement repart vers la nouvelle pièce sans coupure.
- **Optimisé** : WebGL 2 brut, quelques Ko, aucune librairie à charger. La scène ne dessine que pendant le mouvement : arrivée, plus une seule image calculée. Elle s'éclaire en marchant et s'estompe à l'arrêt : une page au repos reste nette. La page est animée directement (transformation et opacité, composées par le navigateur) : **cliquable dès le premier instant**, jamais une image figée pendant le changement — un clic juste après avoir changé de page n'est jamais perdu.
- **Propre et accessible** : décor seulement, invisible aux lecteurs d'écran et jamais sur le chemin d'un clic. Avec « mouvements réduits » (système ou Réglages → Animations), la scène est dessinée une fois, sans vol ni marche. Sans WebGL 2, le fond habituel reste.
- Aucune donnée inventée : la scène ne montre que la structure d'ERA (les pages et leurs couleurs), pas de chiffres.

## Envois comptés justement

- **Messages comptés justement** : un message parti chez un membre reste compté comme envoyé, même si l'offre qui le suit est arrêtée (budget, 429). Une offre acceptée reste comptée même si le remerciement qui suit est arrêté. Le favori est noté « traité » dès l'envoi : jamais un second message.

## L'icône ERA, en télécommande

- Un clic sur l'icône (ou le panneau latéral) montre d'abord le **Pilote** : la prochaine tournée (« à 13 h, dans 2 h 10 »), la tournée en cours en direct, ou « Désactivé » avec de quoi l'activer.
- Puis **Pour vous** : seulement ce qui vous reste — le physique (colis à emballer et déposer, colis à récupérer, articles à photographier et mettre en ligne) et les messages d'acheteurs qu'ERA vous a laissés. Chaque ligne ouvre l'écran où c'est fait. Compté depuis les données d'ERA : aucune requête à Vinted.

## La tournée en direct (Pilote)

- Pendant une tournée (lancée, simulée ou programmée, le panneau Pilote ouvert), chaque étape s'allume quand ERA la fait : Actualiser, Offres, Favoris, Colis livrés, Messages, Baisse, Republier, Bordereaux, Alertes, Mesures, Sauvegarde. Ce qu'elle a fait apparaît dès qu'elle est finie, les requêtes Vinted utilisées montent en direct ; les étapes coupées ou sans objet s'estompent, un arrêt est dit avec sa raison.
- Rien n'est deviné : une étape n'est « faite » qu'une fois revenue. L'état est gardé dans la session du navigateur seulement ; une tournée finie reste affichée un quart d'heure.

## Ce qui a déjà marché sur votre compte (Pilote)

- Chaque agent du Pilote dit, d'après le journal d'ERA seulement, ce qu'il a déjà fait **pour de vrai sur votre compte** : « Vu marcher sur votre compte · 3 » (accepté par Vinted), « Envoyé sur votre compte, pas encore relu sur Vinted », « Marché 1 fois ici, dernier essai refusé par Vinted » (la raison de Vinted au survol), ou « Pas encore essayé sur votre compte ».
- Une simulation ne compte jamais, et les tests sur un faux Vinted non plus : ils prouvent la logique d'ERA, pas votre compte. Les limites d'ERA elles-mêmes (budget, espacement, plafond du jour) ne sont pas des refus de Vinted.
- La carte Intégrations (Réglages) compte aussi les réponses aux acheteurs et les brouillons publiés.

## Le Pilote, dans le menu

**Pilote** est dans le menu de gauche, juste sous Today, avec le nombre de messages qui vous attendent. Son panneau :
un grand interrupteur (activé / désactivé) avec la prochaine tournée et son compte à rebours, les heures des tournées
et le jour de la tâche de la semaine, puis **une tuile par agent** (offres, favoris, colis livrés, messages, baisses de
prix, republications, bordereaux, tâche de la semaine) : allumée en vert quand l'agent travaille, son interrupteur, une
ligne qui dit ce qu'il fait, « Détails » et « Régler » (la carte de l'agent plus bas). « Tout confier à ERA » disparaît
quand tout est allumé. Dessous : Lancer une tournée, Simuler, Tâche de la semaine.

## Simuler une tournée (avant de tout confier)

Carte Pilote → **Simuler une tournée (rien n'est envoyé)** : la tournée entière sur votre vrai compte, en lecture seule —
stock et ventes relus, puis chaque agent dit ce qu'il **ferait** (offres, favoris, remerciements colis livré, réponses
aux messages avec le brouillon Gemini, la baisse de prix due), même ceux que vous n'avez pas activés. Aucun envoi,
aucune écriture : ni message, ni offre, ni prix, ni bordereau ; pas de sauvegarde ni de tâche de la semaine. Le résultat
s'affiche à l'écran et au journal (« ERA ferait : … »). Le bon premier essai sur votre compte.

## Tout confier à ERA

Carte Pilote automatique → **Tout confier à ERA** : en un clic, offres, favoris, remerciement colis livré, réponses aux
messages, **baisses de prix prévues**, tournées à 9 h · 13 h · 21 h, bordereaux et tâche de la semaine. Pour vous, le
physique : photos, emballage, dépôt, impression des bordereaux. Publier une nouveauté se fait depuis l'Atelier (vos photos
choisies dans ERA, puis « Publier sur Vinted »). Republications : votre liste « À republier », puis les annonces qui stagnent sans favori (une par tournée).

### Onglet Vinted lent : une seconde chance, jamais un double envoi

- Si l'onglet vinted.fr ne répond pas au moment où ERA lui parle (page en train de se recharger, ordinateur chargé), une **lecture** est renvoyée une fois, 1,5 s plus tard. Une **écriture** n'est renvoyée que si Chrome confirme qu'elle n'est jamais arrivée sur la page ; sinon elle a pu être prise, et ERA ne l'envoie jamais deux fois.
- Un bordereau non obtenu garde sa raison sur la carte « À envoyer » (le message d'erreur disparaît au bout de quelques secondes, la raison reste).

### Votre liste « À republier » (EXPERIMENTAL)

- **N'importe quel article, à votre choix** : cochez-en autant que vous voulez dans Stock → « Republier (n) », ou depuis la fiche d'un article. ERA dit ce qui sera perdu, en chiffres (« À perdre : 12 favori(s) sur 2 annonce(s), et 230 vues ») ; s'il y a des favoris, rien n'est ajouté tant que vous ne l'avez pas accepté.
- Le Pilote republie votre liste **une annonce par tournée**, dans votre ordre, avant ses propres choix — même si « Republier les annonces qui stagnent » est désactivé. Une republication enchaîne copie, photos, publication et suppression : jamais deux d'affilée (c'est l'enchaînement qui a fait bloquer le compte). Ajoutez des tournées dans le Pilote pour aller plus vite.
- Votre accord vaut pour ce nombre de favoris : s'il en arrive d'autres d'ici la republication, l'article reste dans la liste, « à reconfirmer », et rien n'est fait. Vendu ou retiré : il sort de la liste. Réservé ou masqué : il attend.
- Depuis la fiche d'un article, la republication immédiate (copie en brouillon) est aussi possible avec des favoris, après la même acceptation.

### Republications automatiques (EXPERIMENTAL)

Case « Republier les annonces qui stagnent » (carte Pilote, désactivée par défaut, cochée par « Tout confier à ERA ») :
à chaque tournée, **une** republication au plus — l'annonce en ligne depuis 30 jours ou plus, **sans aucun favori**,
ni réservée ni masquée, date de publication connue, la plus ancienne d'abord. Les mêmes étapes que vos clics, chacune
vérifiée sur Vinted : copie en brouillon avec les mêmes photos (au prix de la baisse prévue par votre plan si elle est
due), publication de la copie puis relecture, et seulement alors suppression de l'ancienne annonce — revérifiée juste
avant : la copie en ligne, l'ancienne toujours sans favori. Un doute arrête tout ; une republication à moitié faite
est reprise à la tournée suivante (jamais une deuxième copie). Jamais l'article dont le prix vient d'être baissé dans la
même tournée. Notification : « republié : … à 23 € ». La simulation dit laquelle elle republierait.

### Publier depuis ERA, avec vos photos (EXPERIMENTAL)

Atelier → la fiche prête : **Choisir mes photos** (celles de votre ordinateur, telles quelles, dans votre ordre : la
première est la principale ; jamais retouchées ni générées), puis **Créer le brouillon sur Vinted** : les photos sont
envoyées par l'onglet vinted.fr (la route d'envoi du formulaire de Vinted), le brouillon est créé avec elles et relu.
Puis **Publier sur Vinted** : la page du brouillon est ouverte en arrière-plan et son unique bouton de publication
(« Ajouter ») cliqué — jamais « Enregistrer le brouillon », « Supprimer » ni un bouton payant —, puis l'annonce est
relue : publiée seulement quand Vinted ne la donne plus comme brouillon. Si Vinted garde le brouillon (un champ
obligatoire manque), sa page s'ouvre pour le compléter. Une annonce par clic, jamais enchaînées. Page du brouillon et
bouton **non vérifiés** sur votre compte : la première publication le dira (journal).

### Baisses de prix prévues, faites par ERA (EXPERIMENTAL)

Case « Faire les baisses de prix prévues par votre plan » (carte Pilote, désactivée par défaut, cochée par « Tout
confier à ERA ») : à chaque tournée, **une** baisse — celle de votre plan de baisse (Stock → Plan de baisse) la plus en
retard —, jamais enchaînées (une par tournée, des heures d'écart), **seulement pour un article dont le coût d'achat est
connu**, jamais sous votre prix plancher (coût + marge minimale). Même chemin que le bouton « Modifier le prix sur
Vinted » : page de modification ouverte en arrière-plan (jamais mise au premier plan), seul le prix changé, puis relu
sur Vinted ; « non confirmé » quand la relecture est impossible. Au journal et dans la notification (« prix baissé :
… 59 € → 53 € », « À venir : 2 baisses prévues, une par tournée »).

## Ce qui fait répondre et acheter (base des contacts)

Automatisations → **Ce qui fait répondre et acheter**. Chaque message, offre et réponse **vraiment envoyés** par ERA (jamais une simulation) est gardé dans une base locale (`contacts`, incluse dans les sauvegardes) avec ce qui a suivi :

- **réponse** de l'acheteur : lue dans la messagerie Vinted que l'agent des offres lit déjà, sinon une seule lecture en fin de tournée quand des contacts des 7 derniers jours attendent une réponse (EXPERIMENTAL : champs de la messagerie non vérifiés sur votre compte) ;
- **vente** de l'article dans les 14 jours : d'après vos ventes importées, sans requête.

Quatre tableaux : les **messages** mot pour mot (lequel obtient le plus de réponses), les **offres** par profondeur (95 %, 90 %, 85 %… du prix : lesquelles font acheter), le **délai** entre le favori et votre message, et les **republications** par délai depuis la mise en ligne précédente (vendus en 14 jours, délai médian, d'après vos annonces). Pas de pourcentage sous 5 envois mesurés : un chiffre n'est pas une conclusion. Ce sont des tendances, pas des preuves.

### ERA apprend quels messages font répondre

- Les messages de favori ne tournent plus à l'aveugle : ERA **mesure d'abord** (la formulation la moins essayée part, une formulation que vous ajoutez est essayée en premier), puis, quand chaque formulation a au moins 10 envois mesurés et que l'une fait répondre nettement plus (10 points d'écart), **elle l'envoie 4 fois sur 5** ; la 5ᵉ continue de tester les autres, pour remarquer si le marché change.
- Jamais de conclusion sur une poignée : sous ces seuils, ERA alterne et le dit. La carte « Ce qui fait répondre et acheter » dit où en est l'apprentissage (avec offre, sans offre) ; le journal dit pour chaque envoi « formulation la plus répondue (60 % sur 20) » ou « formulation en test ».
- Des tendances sur vos propres envois, pas des preuves : une réponse peut venir d'autre chose que du message.

## Titres et descriptions en série (EXPERIMENTAL)

Outils → **« Titres et descriptions en série »** : le même changement sur plusieurs annonces en ligne — un texte **ajouté au début**, **ajouté à la fin**, ou **un texte remplacé** (exactement, majuscules comprises ; vide = supprimé).

- **Préparé pour toutes, envoyé une annonce par clic** : jamais enchaîné sans vous (Vinted a bloqué le compte après des validations automatisées enchaînées). 15 modifications au plus par session, 20 s entre deux ; un refus de Vinted (403/429), une déconnexion ou le budget épuisé arrête la série.
- **Appliqué à ce que la page Vinted affiche**, jamais à la copie d'ERA (la garde-robe ne donne pas les descriptions) : déjà présent → rien n'est enregistré, et c'est dit. Plus long que ce que le champ permet → rien n'est enregistré.
- **Le champ visé seul** est écrit (titre ou description ; au moindre doute sur la page, rien n'est enregistré), puis **relu sur Vinted** : « relu sur Vinted » seulement si le nouveau texte y apparaît ; sinon « échec », avec ce que Vinted affiche.
- **Bouclier** : un changement qui mettrait une autre marque, un terme de contrefaçon ou un contact hors Vinted n'est jamais envoyé.
- L'**assistant annonce** (fiche article) peut aussi remplacer le titre par celui qu'il propose, sur confirmation, relu de la même façon.

## Rédaction avec Gemini (votre clé Google)

Réglages → **Rédaction avec Gemini** : collez votre clé API Gemini, « Enregistrer et tester ». ERA la teste en demandant à Google la liste des modèles qu'elle permet d'utiliser, et choisit dans cette liste un modèle rapide (vous pouvez en choisir un autre) — aucun nom de modèle écrit à l'avance.

- **La clé reste dans ce navigateur** (stockage de l'extension) : jamais dans la base d'ERA, donc jamais dans la sauvegarde JSON, les CSV ou le journal ; envoyée à Google dans un en-tête, jamais dans une adresse. « Effacer la clé » la retire.
- **Rien n'est envoyé tout seul** : un appel par clic « Rédiger ». Envoyé : les faits de l'article (titre, marque, taille, état, défauts, composition, mesures, prix), votre description actuelle, et pour une réponse le message de l'acheteur que vous collez. Les appels comptent sur votre compte Google.
- **Descriptions** (Qualité → « Compléter la description » → « Rédiger avec Gemini ») : votre texte est gardé mot pour mot, Gemini écrit seulement ce qui manque dessous.
- **Réponses** (Outils → Réponses types → « Répondre à un message avec Gemini ») : l'offre lue dans le message passe par les **règles d'offre d'ERA** (accepter, contre-proposer à quel prix, refuser) ; Gemini ne fait que formuler cette décision. Le message de l'acheteur est traité comme une donnée, jamais comme une consigne. ERA n'envoie rien : vous copiez et envoyez vous-même.
- **Vérifié après coup** : un chiffre, une matière ou une affirmation (authentique, jamais porté, rare…) absents de vos données, un prix qui ne vient pas d'ERA, ou un mot bloqué par le bouclier est signalé ; le texte ne se copie pas et ne part pas sur Vinted tant que vous n'avez pas coché « J'ai vérifié ces points ».
- Les tests d'ERA utilisent un faux Google : ils prouvent cette logique, pas ce que le vrai modèle écrit. Relisez toujours.

## Records

Ventes → **Records** : meilleure vente, plus gros bénéfice connu, meilleur mois, vente la plus rapide (avec une vraie date de publication), mois d'affilée avec une vente, et les paliers franchis (1re vente, 10, 25, 50… ventes ; 100 €, 500 €, 1 000 €… encaissés) avec leur date. Calculés sur les ventes enregistrées dans ERA ; les remboursées ne comptent pas ; une vente sans date est comptée dans les totaux, jamais placée dans un mois.

## Pilotage : l'activité mois par mois, et l'objectif traduit en achats

Insights s'ouvre sur **Pilotage** :

- **30 derniers jours contre les 30 d'avant** : chiffre d'affaires, bénéfice connu, ventes, mises en ligne, remboursements (et leur taux), délai de vente médian — chaque écart avec une flèche et un mot, jamais la couleur seule. Moins de 5 commandes sur chaque période : ERA le dit, l'écart tient surtout du hasard.
- **Mois par mois** (jusqu'à 12 mois) : ventes, chiffre d'affaires, bénéfice connu, panier médian, remboursements, mises en ligne, achats et dépenses, délai de vente — graphique du chiffre d'affaires et tableau, **exportable en CSV** pour un tableur.
- **Seules les vraies dates comptent** : une vente sans date donnée par Vinted est mise à part (jamais comptée dans le mois de l'import), une annonce sans vraie date de publication n'est pas une « mise en ligne », un bénéfice avec des coûts d'achat inconnus est marqué ◐ comme un minimum.
- **Bilan du lundi** (à activer dans Pilotage, vraies données seulement) : chaque lundi à 9 h, une notification avec la semaine écoulée — ventes et chiffre d'affaires, annonces mises en ligne face au rythme que demande votre objectif, articles qui attendent dans l'atelier. Pilotage montre ce qu'il dirait aujourd'hui ; un clic sur la notification ouvre Pilotage.
- **Plan d'achat** : l'objectif mensuel devient ce qu'il demande à l'achat — articles à acheter par semaine, budget d'achat par semaine et capital en stock nécessaire, au coût médian de vos articles vendus (180 derniers jours, au moins 3 coûts connus), et les niches à acheter en priorité avec le prix maximum à payer sur Vinted. Il suppose que votre rythme de vente et vos coûts restent les mêmes avec plus de stock : une direction, pas une promesse.

### Rapport du mois (imprimer ou PDF)

Pilotage → **Rapport du mois** (ou la palette : « Rapport du mois ») : une page imprimable par mois — à garder en PDF depuis la fenêtre d'impression — avec le mois en chiffres face au mois précédent (ventes, chiffre d'affaires, bénéfice connu, panier médian, remboursements et leur taux, mises en ligne, achats, délai de vente), l'objectif mensuel, les 5 meilleures ventes par bénéfice connu, les remboursements avec leur motif, et le stock quand c'est le mois en cours. Navigation mois par mois ; un mois en cours dit qu'il s'arrête aujourd'hui ; la démo est écrite comme telle sur la page.

## Colis : carte autour de chez vous

Ventes → **Colis** : les colis qui **arrivent chez vous** (vos achats Vinted) et ceux **partis de chez vous** (vos ventes), chacun avec son étape lue dans le statut Vinted (à envoyer, envoyé, en route, au point relais, livré), le nombre de jours à cette étape et une alerte quand ça traîne — un colis qui attend au point relais repart au bout de quelques jours : il apparaît aussi dans la Tournée du jour et, avec l'actualisation automatique et ses notifications activées, une **notification « Colis à retirer »** le signale dès qu'un achat déjà suivi passe au point relais (jamais pour un achat vu pour la première fois). La carte est centrée sur votre domicile, que vous saisissez vous-même (« Déplacer chez moi ») : il reste dans ce navigateur (et dans vos propres sauvegardes), jamais dans le code. **« Localiser »** (EXPERIMENTAL, une lecture budgétée de la commande) place le point relais ou la destination **seulement si Vinted les donne**, avec la distance depuis chez vous et le code de suivi s'il existe. Vinted ne donne pas la position d'un colis en route : ERA ne l'invente pas — le suivi du transporteur reste dans la conversation Vinted (bouton « Suivi dans Vinted »). Fond de carte © OpenStreetMap (bibliothèque Leaflet), chargé depuis internet pour la seule zone affichée.

## Sauvegarde automatique, ventes et articles en CSV

Réglages → Sauvegarde → **« Sauvegarde automatique »** (désactivée tant que vous ne l'activez pas) : chaque jour ou chaque semaine, une copie complète — articles, ventes, coûts, historique, réglages — datée dans `Téléchargements/ERA-sauvegardes/era-sauvegarde-AAAA-MM-JJ.json`, restaurable par « Restaurer… ». Vraies données seulement (jamais la démo), rien ne quitte l'ordinateur ; une deuxième copie le même jour remplace la première. Même carte : **« Mes ventes (CSV) »** (toutes les ventes, remboursements et motifs compris) et **« Mes articles (CSV) »** (chaque article : coût, statut, date d'achat, lien Vinted), pour Excel ou Google Sheets.

## Contrôle des photos de mes annonces

Stock → Qualité des annonces → **« Contrôle des photos »** : chaque photo de vos annonces en ligne est lue depuis les serveurs d'images de Vinted (aucun appel à l'API, une fois par photo) et mesurée dans votre navigateur — netteté, lumière, contraste, fond, résolution. ERA liste les photos **à refaire** et pourquoi. Il ne modifie, ne génère et n'envoie aucune image : Vinted exige des photos réelles, sans retouche, et l'écart entre la photo et l'article est la première cause de remboursement. Pas d'amélioration de photo par IA (ChatGPT ou autre) : c'est un choix délibéré.

## Télécharger toutes mes photos

Réglages → Sauvegarde → **Photos de mes annonces** : toutes les photos de vos annonces (en ligne, ou toutes, vendues comprises), un dossier par annonce dans `Téléchargements/ERA-photos/<article>_<id>/01.jpg`, dans l'ordre de l'annonce, à la plus grande taille que Vinted fournit. Les adresses viennent du dernier import ; une annonce dont la garde-robe ne les donne pas est lue une fois (budget d'appels, arrêt propre s'il s'épuise). Une annonce supprimée n'a plus de photos chez Vinted. Exporter à nouveau **remplace** les fichiers du même article (mêmes noms) au lieu de créer des doublons.

## Plan de baisse

Chaque annonce en ligne suit un calendrier de prix que vous réglez une fois (par défaut **−5 % après 14 jours en ligne, −10 % après 30**, jusqu'à 4 étapes), compté depuis son **prix de départ** (le premier prix vu par ERA ; pas de baisses en cascade) et **jamais sous le plancher** (coût d'achat + marge minimale réglée dans Automatisations). La fiche de l'article montre les étapes et leur date ; une étape due apparaît dans la Tournée du jour et dans Stock → « Baisse à faire ». ERA ne baisse rien seul : « Passer à 42 € sur Vinted » ouvre la confirmation habituelle (une annonce, un clic, relue ensuite). Coût inconnu = plancher inconnu : l'étape est montrée, jamais proposée à appliquer.

## Réponses ERA dans la messagerie Vinted (EXPERIMENTAL)

Sur une conversation vinted.fr (`/inbox/…`), un petit bouton **« Réponses ERA »** flotte au-dessus de la zone de message : vos réponses types (mesures, disponibilité, état, délai, lot, contre-offre, offre trop basse, remerciement), remplies avec ce qu'ERA sait de l'annonce liée par la conversation (fiche de l'atelier, prix, contre-offre de l'échelle d'offres). Un clic **écrit** le texte dans la zone ; ce qu'ERA ne sait pas reste « [à compléter] » (sélectionné, pour le taper). **ERA n'envoie jamais** : aucun appel, aucun clic sur « Envoyer ». Données réelles seulement (jamais la démo). Désactivable dans Réglages. Dépend de la façon dont Vinted construit sa page : non vérifié sur un vrai compte.

## Mes modèles de description

Atelier → étape Description → **« Créer mon modèle de description »** : votre texte, écrit une fois, pour une catégorie et/ou une marque, avec des mots entre accolades (`{marque}`, `{taille}`, `{état}`, `{défauts}`, `{matière}`, `{mesures}`, `{ref}`…). Le modèle le plus précis s'applique tout seul (catégorie + marque, puis catégorie, puis marque, puis « tout ») ; un autre ou la description ERA standard se choisissent par fiche. Ce qui n'est pas encore lu ou mesuré reste « __ ». La référence ERA est ajoutée si le modèle l'oublie (c'est elle qui relie l'annonce à l'article).

## Mots du titre

Atelier (étape Titre) et fiche d'un article en ligne : les mots que les annonces **comparables retenues** par la dernière analyse de marché mettent dans leur titre (au moins 3 annonces et 20 %), absents du vôtre — sans marques, tailles, remplissage ni vos propres mots. Couleurs et mentions (« vintage », « rare »…) sont signalées « seulement si c'est vrai ». C'est ce qu'écrit la concurrence, pas une preuve de vente. Dans l'atelier, un clic ajoute le mot avant la référence ERA ; ERA ne modifie jamais un titre sur Vinted.

## Dépenses et bénéfice net

Ventes → Comptabilité → **Dépenses** : emballages, envois, boosts, trajets, abonnements… saisis à la main, par date et catégorie, retirés de la marge de l'année pour un **bénéfice net** (partiel si des coûts d'achat manquent, inconnu s'ils le sont tous). Export CSV ; inclus dans la sauvegarde.

## Vérification complète du compte

Réglages → Diagnostic → **« Vérification complète (12 lectures) »** (ou « Vérifier maintenant » dans la carte Intégrations) : chaque lecture dont ERA dépend est essayée une fois, en lecture seule — session, garde-robe, recherche, ventes, achats, notifications, messagerie, une annonce en entier, et ce dont les outils d'écriture ont besoin : la conversation d'une vente (bordereaux, colis), l'adresse d'expédition par défaut (jamais son contenu dans le rapport), la recherche de marque et les tailles d'une catégorie (brouillons) ; une erreur n'arrête pas les suivantes, sauf un blocage. Le résultat s'affiche à côté de chaque intégration (« Vérifié le … : lu sur votre compte » ou « échec »).

## Objectif : le plan mensuel

Avec un objectif, Aujourd'hui affiche ce qu'il faut **chaque mois** — ventes, annonces en ligne, mises en ligne par semaine — face à ce que vous faites aujourd'hui, calculé sur votre vente médiane et votre ratio annonces / ventes (en supposant qu'ils restent les mêmes avec plus de stock : une direction, pas une promesse).

## Bénéfice par heure

Insights → Vous : le bénéfice d'une heure de travail, au total et par niche — temps de fiche **mesuré** dans l'Atelier (votre médiane sinon), plus vos estimations d'envoi et de sourcing (modifiables). Seules les ventes au bénéfice connu comptent.

## Sauvegarde, actualisation, notifications, recherche

- **Sauvegarde** (Réglages) : un fichier JSON avec **toutes** vos données (articles, ventes, coûts, historique, fiches, réglages, journal). Restaurer **remplace** les données actuelles, après confirmation, tout ou rien. Vos données ne vivent que dans ce navigateur : un rappel apparaît dans la tournée si vous n'avez pas sauvegardé depuis 14 jours.
- **Actualisation automatique** (Réglages, désactivée par défaut) : un import en lecture seule toutes les 3, 6, 12 ou 24 h, **seulement si un onglet vinted.fr est déjà ouvert** et jamais pendant un blocage. L'**icône d'ERA** affiche le nombre de colis à envoyer ; une **notification Chrome** (au choix) annonce une nouvelle commande à envoyer ou une vente trouvée par une actualisation automatique. Nouvelle autorisation : notifications.
- **Recherche Ctrl+K / ⌘K** : un article (titre, marque, référence ERA), un écran ou une action (ajouter un lot, coûts manquants…), au clavier.

## Tournée du jour

Aujourd'hui → **Tournée du jour** : tout ce qui vous attend, dans une seule file, **une tâche à la fois avec son bouton sur place** — colis à envoyer (bordereau, contrôle, dossier), colis à surveiller, ventes réservées à enregistrer, coûts inconnus (achat Vinted en un clic), conseils d'ERA (prix à appliquer sur Vinted, republication sans perte), fiches à mettre en ligne. « Passer » met une tâche de côté pour la session ; une tâche faite sort de la file toute seule.

## Qualité des annonces

Stock → **Qualité des annonces** : chaque annonce en ligne, classée par ce qui la freine × l'argent qui attend dessus — moins de 5 photos, étiquettes absentes, titre bloquant, description trop courte, aucune mesure pour un vêtement, prix au-dessus de la médiane, peu de vues, favoris sans vente. Le nombre de photos vient de la garde-robe (aucun appel en plus) ; les descriptions que la garde-robe ne renvoie pas se lisent à la demande (10 annonces au plus, dans le budget). Ce qui n'a pas été lu est signalé « non lu », jamais compté comme vide. Les seuils sont les règles de travail d'ERA, pas celles de Vinted.

## Colis à surveiller

Ventes → **Colis à surveiller** : un colis envoyé ou en route depuis 7 jours et plus, en attente au point relais sans que l'acheteur l'ait retiré depuis 5 jours, ou livré depuis 3 jours et pas finalisé, d'après le statut texte de vos commandes Vinted (formulation **NON VÉRIFIÉE**) — la même lecture et les mêmes délais que l'écran Colis (« En cours de livraison » est un colis en route, pas livré). La durée compte depuis le changement de statut vu par ERA, sinon depuis la vente (« au moins »). Lien vers la conversation, le dossier d'envoi et tous les colis.

## Analyse de prix : quand la recherche ne trouve rien

- Une réponse de Vinted **sans liste d'annonces** n'est plus lue comme « 0 annonce » : une adresse de recherche apprise qui se révèle fausse est oubliée et la forme normale est réessayée ; sinon, une erreur claire.
- Moins de 8 annonces trouvées : la recherche est **élargie**, deux fois au plus (une requête chacune, dans le budget) — chaque côté d'une collaboration (« Uniqlo x KAWS » → « KAWS t-shirt », « UNIQLO KAWS »), les mots principaux du titre, la marque seule.
- « Aucun comparable fiable » affiche désormais **les recherches faites et ce que chacune a renvoyé**.

## Liste de courses

Buy → **Liste de courses** : à partir de **vos** ventes (jamais du marché seul), chaque niche vendue au moins 3 fois avec son prix encaissé médian, son délai, son profit par jour (si les coûts sont connus), le stock déjà détenu et le **prix maximal à payer** : prix encaissé médian − max(8 €, 40 %), traduit en prix affiché sur Vinted (protection acheteur 0,70 € + 5 % incluse, port en plus). « À éviter » : profit par vente trop faible, profit par jour très inférieur à l'habitude, ou lenteur quand le profit est inconnu. Une marque inconnue n'est jamais une niche.

## Scanner d'affaires

Buy → **Scanner d'affaires** : en un clic, les 5 meilleures niches de la liste de courses sont cherchées sur Vinted (lecture seule, une recherche chacune, annonces récentes d'abord, dans le budget d'appels). Restent seulement les annonces de la même marque et du même type d'article, hors lots / enfant / copies / vos propres annonces, dont le coût tout compris (prix + 0,70 € + 5 %) est sous votre maximum ; classées par marge attendue (port non compris).

## Approvisionnement hors Vinted

Sur la page produit d'une autre boutique, le popup ERA propose **« Lire ce produit »** : un script ponctuel, lancé par votre clic (`activeTab` + `scripting`), copie la fiche produit que la page publie déjà (JSON-LD schema.org, sinon balises OpenGraph `product:*`) puis ouvre l'analyse d'achat préremplie. Aucune requête réseau, aucune lecture en arrière-plan ; un prix dans une autre devise reste inconnu (jamais converti).
