# Changelog — ERA Intelligence

Versions publiées. Chaque version a passé la suite complète de tests sur un faux Vinted local, jamais sur le compte
réel. Détail des tests : `docs/TEST-REPORT.md`.

## 4.5.0 — 2026-11-30

**Nouveau dans Flux : « Et si… », le jumeau numérique de votre stock**
- Écrivez une décision, comme « baisser de 10 % ce qui dort », « liquider ce qui dort », « acheter pour 300 € », ou
  plusieurs à la fois. ERA rejoue vos 90 prochains jours des centaines de fois, avec et sans elle, à partir de votre
  historique :
  - l'écart médian de profit (coût connu), de ventes, de trésorerie et de capital immobilisé, avec la fourchette de
    8 tirages sur 10 ;
  - trois hypothèses d'effet prix côte à côte, car cet effet n'est pas mesuré dans vos données ;
  - la courbe de trésorerie, le modèle retenu, son contrôle sur votre passé, et toutes les hypothèses.
- **Un bandeau prévient quand le modèle s'est trompé sur votre passé.** Sur le compte de démonstration : 12 ventes
  prévues, 2 réelles.
- **« Que faire de mon stock ? »** : ERA essaie six baisses de prix et ne recommande que celle qui gagne dans les
  trois hypothèses, capital compté (0,1 % par jour). Sur la démonstration, les six font perdre du profit, et ERA
  conseille de garder les prix.
- Tout est étiqueté « Simulation ». Rien n'est appliqué, rien n'est acheté.
- **Mesuré** à 12 000 articles : 145–156 ms pour une baisse de prix, 77–83 ms pour un achat.

**Flux devient le seul écran à regarder**
- La file reprend tout ce que montrait « Aujourd'hui », classé avec le reste (urgence, puis argent en jeu). Chaque
  élément a son action en un clic :

  | Élément | Urgence | Action |
  |---|---|---|
  | Colis à retirer en point relais (il repart après quelques jours) | maintenant | carte des colis |
  | Colis bloqué en route | aujourd'hui | dossier d'envoi |
  | Réservation | aujourd'hui | formulaire de vente, sur place |
  | Étapes du plan de baisse prévues aujourd'hui | aujourd'hui | **une seule décision** (« Appliquer les 24 prix » sur la démonstration), prix mis dans ERA, pas sur Vinted ; le détail est dans « Pourquoi » |
  | Sauvegarde en retard | aujourd'hui | sauvegarde |
  | Fiches prêtes à mettre en ligne | semaine | atelier |
  | Ventes de l'année proches des seuils DAC7 (dès 80 %) | semaine | comptabilité |

- S ou X met de côté, pour la session, une ligne qui n'est pas un conseil.
- La mise en route s'affiche après la file, tant qu'elle n'est pas finie.
- « Aujourd'hui » quitte le menu. Il reste accessible par la palette (G A) ou par son adresse. Le compteur d'urgences
  passe sur Flux.

**Amélioré**
- **10 000 articles, mesuré dans Chrome** (`tests/perf-ui/scale-10k.ui.ts` ; conteneur 4 cœurs sans carte graphique,
  partagé, donc des temps bruités ; médianes de deux séries alternées ancien / nouveau) :

  | Mesure | Avant | Après |
  |---|---|---|
  | Ouverture à froid jusqu'à Flux affiché | 3,5–4,6 s | 2,1–2,5 s |
  | Aujourd'hui → Flux | 330 ms | 30 ms |
  | Mémoire | 236 Mo | 156 Mo |

  - Le tableau de bord lit ses tables sans la copie profonde que la bibliothèque de base de données faisait de chaque
    ligne.
  - Flux dessine sa file par 100 lignes (« Afficher les suivantes »).
  - Ce qui reste (environ 2 s) : lire environ 140 Mo depuis IndexedDB, puis les calculs.
- **Onglet Vinted prêt plus vite** : ERA continue dès que sa page répond, au lieu d'attendre la fin du chargement.
  - Une page en erreur est rechargée 3 s après ; un chargement bloqué, après 12 s au lieu de 40 s.
  - Toujours une seule fois, et jamais pendant un blocage de Vinted (403, 429, contrôle anti-robot).
  - Mesuré sur le faux Vinted des tests : diagnostic « déconnecté » 18,7 s → 7,3 s ; « recherche déplacée »
    31 s → 19–21 s.
- Les textes de Flux se chargent avec l'écran. Le premier chargement reste sous son budget : 897 Ko.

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
