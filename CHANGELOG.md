# Changelog — ERA Intelligence

Versions publiées. Chaque version a passé la suite complète de tests sur un faux Vinted local, jamais sur le compte
réel. Détail des tests : `docs/TEST-REPORT.md`.

## 4.4.0 — 2026-11-30

**Nouveau : Flux, la porte d'entrée d'ERA** (premier écran, fin de l'accueil, premier du menu)
- En une phrase : le profit de 30 jours (coûts inconnus comptés à part, jamais 0), le capital en stock et ce qui dort
  depuis plus de 60 jours, les colis qui attendent, le nombre de décisions. Chaque chiffre est un filtre.
- La carte de l'argent : le capital du stock par ancienneté (moins de 30 j, 30–60, 60–90, plus de 90 j) et
  l'encaissé de 30 jours. Un clic sur une bande filtre la file.
- **Une seule file de décisions** : colis à expédier, prix, coûts manquants, republications…
  - classée par urgence (un acheteur attend, puis les risques, puis le reste), puis par argent en jeu ;
  - l'argent en jeu est nommé pour ce qu'il est : à encaisser, capital, en vitrine, de plus. Ce n'est jamais un gain
    promis.
- Chaque décision s'applique en **un clic** :
  - un prix est mis dans ERA, pas sur Vinted ;
  - un coût se saisit sur place ;
  - « Pourquoi » montre les raisons et l'alternative.
- **Conséquences d'un prix avant de décider** : un curseur montre la marge, le rendement, la place parmi les
  comparables et le délai attendu ; un coût inconnu reste « coût inconnu ».
- **Au clavier** : J/K pour naviguer, Entrée pour appliquer, E pour le pourquoi, S pour reporter, X pour écarter,
  / pour demander, Échap pour tout voir.
- **Dites ce que vous voulez**, compris localement (sans modèle ni réseau) :
  - « libérer 300 € » : les articles à vendre vite, en cédant le moins de marge possible par euro libéré, jamais
    sous un coût connu ;
  - « objectif 1 000 € par mois » : les ventes, annonces et achats que cela demande, selon votre propre rythme ;
  - une marque, « colis », « articles qui dorment ».
- **Mesuré contre Aujourd'hui** (même compte de démonstration, Chrome) :
  - appliquer une décision de prix : 1 interaction au lieu de 4 ;
  - décisions à un clic visibles sans défiler : 8 au lieu de 0.

**Corrigé**
- Une action retenue par ERA Shield n'est plus affichée « refusée par Vinted ». Elle l'est désormais comme
  « retenue par ERA Shield : rien n'est parti vers Vinted ».
- **Ordinateur sans carte graphique** : la boutique 3D coûtait dix fois le travail d'une page à chaque changement
  d'écran (mesuré). Elle y est désormais dessinée une fois, sans marche. Le réglage Réglages → Animations →
  « Complètes » la rétablit.

## 4.3.0 — 2026-11-29

**Ajouté**
- **Import d'inventaire JSON** (Stock → « Importer CSV / JSON ») :
  - le fichier entier est contrôlé avant toute écriture ; le premier élément invalide est nommé ;
  - limites : 10 Mo, 10 000 articles.
- **Fusion des imports, sans doublon** (JSON et CSV) :
  - une seule transaction : tout ou rien ;
  - un article déjà dans ERA est complété, jamais recopié ;
  - un coût déjà connu n'est jamais remplacé ; un coût différent est signalé, et la valeur d'ERA est gardée ;
  - réimporter le même fichier ne change rien (« Inchangés : N ») ;
  - nouvelle colonne CSV facultative « Référence », pour rapprocher par la référence ERA.
- **Restauration** :
  - les lignes impossibles à enregistrer sont refusées **avant** d'effacer quoi que ce soit ;
  - un échec affiche « Restauration impossible · Rien n'a été modifié ».

**Amélioré**
- Calculs du tableau de bord à 10 000 articles environ deux fois plus rapides : 238 ms → 102–144 ms en Node,
  résultats identiques prouvés.

**Corrigé**
- Une vente en attente (`PENDING`) n'est plus comptée comme encaissée dans la comptabilité.
- Réimporter un tableau CSV doublait le stock.

**Vérifié**
- La restauration ne laisse jamais une base à moitié restaurée :
  - écriture refusée au milieu de chacune des 17 tables ;
  - page fermée pendant l'écriture, dans Chrome.

**Inchangé (sécurité)** : ERA Shield, l'interrupteur de toute écriture vers Vinted, reste **désactivé** à
l'installation.

## 4.2.0 — 2026-11-29
- ERA Shield : un seul interrupteur devant toute écriture vers Vinted, désactivé à l'installation.
- Sauvegardes scellées (SHA-256), contrôlées avant restauration ; les anciens fichiers restent restaurables.
- CI GitHub : types, lint, tests unitaires, build MV3, tests navigateur.

## 4.1.0 — 2026-11-26
- Conformité « Bible v3.0 » : rayons ≤ 2 px, audit de chaque écran, corrections de contraste en thème clair.

## 4.0.0 — 2026-11-26
- Direction « Locomotive Monolith » :
  - Aujourd'hui en bento ;
  - vitrine du stock avec HUD ;
  - fiche article 40/60 ;
  - réglages en grille ;
  - courbes et barres segmentées.

## Versions antérieures (0.41.0 → 2.2.0, 2026-11-17 → 2026-11-26)
Historique complet dans Git : commits « Release X.Y.Z » sur `claude/integration-core`.
