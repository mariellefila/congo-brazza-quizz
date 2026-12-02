# Recette d’intégration DEV

Cette suite est indépendante des 45 tests historiques de `tests/`. Elle sert le frontend de la branche testée sur la boucle locale du runner SSH DEV et utilise Chromium. Le navigateur démarre sans session. Les vérifications invité n’écrivent aucune donnée.

## Exécution

Vérifier sur CON-2 la référence du projet Supabase DEV depuis une source indépendante de `supabase-config.js`. Injecter cette référence publique dans `CBQ_DEV_PROJECT_REF`. La suite compare l’origine attendue à celle réellement servie avant de charger le frontend. Les requêtes applicatives sortantes sont limitées au CDN de la bibliothèque et à la lecture des réglages Auth sur le projet confirmé. Le contrôle Auth est une requête réelle depuis le navigateur, avec la clé publique du frontend.

```bash
npm ci
npx playwright install chromium
CBQ_DEV_PROJECT_REF='<référence DEV confirmée par CON-2>' npx playwright test -c playwright.dev.config.js
```

Chromium doit disposer de ses bibliothèques système et de polices. Sur une image Debian minimale, installer les dépendances de Playwright et vérifier que Fontconfig trouve une police sans empattement avant la recette.

Les rapports JSON et HTML, ainsi que les traces des six parcours, sont écrits dans `artifacts/dev-integration/`. Les traces enregistrent les actions, le DOM et le réseau. Les captures vidéo image par image sont désactivées pour limiter la charge liée à la vidéo d’accueil. Avec `--list`, la découverte de six cas vérifie uniquement leur enregistrement.

La suite historique utilise sa propre configuration. Pour générer ses rapports et ses traces dans un répertoire indépendant du rapport DEV :

```bash
PLAYWRIGHT_JSON_OUTPUT_FILE=test-results/historique.json \
PLAYWRIGHT_HTML_OUTPUT_DIR=test-results/historique-html \
PLAYWRIGHT_HTML_OPEN=never \
npx playwright test --reporter=list,json,html --trace on
```

## Périmètre

| Cas | Vérification |
| --- | --- |
| Réglages Auth | L’origine correspond au projet confirmé et l’API publique de réglages répond |
| Quiz invité | Parcours Jouer, choix du mode et de la catégorie, dix questions, résultat et retour aux catégories sur ordinateur et deux tailles mobiles |
| Proposition de question | Navigation depuis l’accueil, accès au formulaire conditionné à la connexion, retour à l’accueil |
| Proposition publicitaire | Ouverture de la page et retour à l’accueil |

Le quiz invité exerce le moteur et la banque de questions livrés avec le frontend. Le lien du classement est vérifié depuis le résultat. Lire des scores ou profils réels est hors périmètre.

OAuth et retour sur le frontend, profil connecté, historique de jeu et classement sur fixtures, dépôt et consultation d’une proposition, et éventuelle modération restent à recetter avec les comptes et données dédiés validés par CON-2. Le protocole devra préciser les opérations autorisées et le nettoyage limité aux fixtures du run. Aucun parcours authentifié n’est compté dans cette suite publique.
