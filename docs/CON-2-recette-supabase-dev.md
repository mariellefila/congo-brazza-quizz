# Recette Supabase DEV pour CON-2

## Rapport du 1er décembre 2026

- La [PR #2](https://github.com/mariellefila/congobrazzaquiz-dev/pull/2) rassemble CON-1, CON-2 et CON-3 sur la branche `fix/con-3-dev-integration` vers `main`. Le contrôle a utilisé la configuration frontend de la tête `1803e327fde5bd2e973c883e8ef688d98ea492f0`.
- Michel a confirmé le projet DEV `xbsequfhjqdcarsidxxa`. L’URL `https://xbsequfhjqdcarsidxxa.supabase.co` correspond à celle de `supabase-config.js`. Le contrôle a utilisé la clé publiable de ce fichier sans l’afficher.
- La syntaxe Node est valide. Le script quitte avec le code 1 avant tout appel à `fetch` si la configuration est absente, si l’URL diffère de celle de la référence approuvée ou si la clé est mal formée.
- Depuis le runner SSH isolé, le vrai `GET /auth/v1/settings` a répondu HTTP 200. Auth annonce Google et Facebook comme activés.
- Playwright recense 45 tests historiques et six scénarios publics. Cette reprise ciblée a vérifié leur présence. Les essais OAuth attendent les comptes et données dédiés et la confirmation de l’origine de retour autorisée. Aucune fixture créée.

## Vérification depuis le runner SSH isolé

1. Vérifier que l’URL du frontend du commit à recetter correspond au projet DEV approuvé. Renseigner `CON2_APPROVED_DEV_REF` avec `xbsequfhjqdcarsidxxa`, `CON2_DEV_URL` avec `https://xbsequfhjqdcarsidxxa.supabase.co` et `CON2_DEV_PUBLIC_KEY` avec la clé publiable correspondante de la configuration frontend. Garder la clé hors des journaux.
2. Exécuter `node scripts/check-dev-auth.mjs` depuis le dépôt. Consigner le statut HTTP et les fournisseurs annoncés par Auth. Un HTTP 200 indique que le runner atteint l’API de configuration Auth du projet confirmé. Chaque fournisseur activé doit ensuite passer le parcours navigateur complet.
3. Après confirmation des comptes, des données dédiées et de l’origine de retour OAuth autorisée, servir le frontend du commit à recetter avec sa configuration publique DEV et utiliser l’origine déjà autorisée. Sur un profil navigateur neuf, ouvrir la vraie page d’accueil, choisir le parcours de connexion, puis suivre le bouton Google ou Facebook autorisé. Utiliser uniquement le compte dédié au fournisseur, déjà autorisé pour cet environnement. Vérifier le retour sur la page DEV attendue, l’ouverture d’une session pour le compte attendu et l’accès au parcours quiz. Quitter la session et vérifier le retour à l’état déconnecté. Refaire le parcours dans un profil neuf pour chaque fournisseur autorisé. Si une redirection, un consentement, un compte ou une politique bloque le parcours, enregistrer l’étape et le code d’erreur expurgé puis faire traiter le prérequis par l’administrateur.
4. Si le premier login risque de créer un profil automatiquement, confirmer avant le test que ce compte est bien réservé à la recette et que ce profil fait partie des données autorisées. Conserver les comptes et profils dédiés préexistants.

## Fixtures et nettoyage

- Choisir une fixture synthétique par scénario et lui attribuer un identifiant unique de session de recette. Créer uniquement les objets nécessaires via l’interface ou l’API normale sous le compte dédié. Consigner immédiatement les identifiants retournés, la table ou le type d’objet, le propriétaire dédié et l’ordre de dépendance dans un inventaire de recette sans secret.
- Avant toute écriture, confirmer que le scénario peut être nettoyé via les permissions existantes ou par un opérateur DEV déjà habilité. Éviter les scripts globaux de seed, les modifications de données partagées et les actions qui écrasent un profil préexistant.
- À la fin du scénario, même en cas d’échec, supprimer seulement les identifiants inventoriés en ordre inverse des dépendances. Vérifier l’absence des objets par leur identifiant. Si la suppression est refusée, transmettre l’inventaire ciblé à l’opérateur DEV habilité et signaler les objets encore présents. Conserver les comptes et données antérieurs à la recette.

## Rapport d’intégration et transmission

Consigner séparément de la suite Playwright de non-régression la date, le SHA recetté, la référence DEV confirmée, l’origine frontend, le statut de l’API Auth, le résultat de chaque parcours avec un alias de compte, les identifiants de fixtures et l’état du nettoyage. Expurger les URL de retour, captures et journaux de leurs codes OAuth, jetons et données de compte.

Transmettre à l’agent frontend le rapport et les noms des paramètres par Paperclip. L’administrateur fournit les accès aux comptes de test via le canal de secrets approuvé, réservé aux destinataires autorisés. Quand la saisie ou le MFA doit rester sous contrôle humain, faire réaliser cette étape par le détenteur autorisé dans le parcours réel. Le dépôt, la PR et Paperclip ne reçoivent aucun identifiant de connexion, jeton, cookie ou secret.
