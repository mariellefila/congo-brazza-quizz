# Contrat RPC multijoueur v1

Toutes les fonctions renvoient un objet JSON. Utiliser les catégories du catalogue existant. Les identifiants de manche commencent à 1. Les paramètres ci-dessous sont les clés de l'objet passé à `supabase.rpc`.

| RPC | Paramètres | Appelant |
| --- | --- | --- |
| `mp_create` | `p_mode` (`network` / `room`), `p_category_id`, `p_max_players` | Compte connecté |
| `mp_invitation` | `p_code` (10 caractères hexadécimaux) | Compte connecté |
| `mp_share_host_name` | `p_game_id`, `p_visible` | Animateur au salon |
| `mp_join` | `p_code`, `p_name`, `p_avatar` (texte optionnel) | Compte connecté |
| `mp_state` | `p_game_id` | Animateur ou joueur membre |
| `mp_projection` | `p_game_id`, `p_token` | Lecteur du lien salle |
| `mp_projection_link` | `p_game_id` | Animateur salle |
| `mp_start` | `p_game_id` | Animateur |
| `mp_next` | `p_game_id`, `p_round` (manche affichée) | Animateur |
| `mp_answer` | `p_game_id`, `p_round`, `p_choice` (`A`–`D`) | Joueur membre |
| `mp_close` | `p_game_id` | Animateur |

Les nouvelles parties utilisent 10 questions et 20 secondes par manche. L’ancienne signature à cinq paramètres reste disponible et ignore `p_question_count` et `p_seconds`. Les parties existantes conservent leurs réglages.

Création et adhésion renvoient `game_id` et `code`. Le front encode dans le QR son URL de participation avec le code et préserve ce code au retour de connexion. Conserver `game_id` localement pour reprendre via `mp_state` avec le même compte. Une nouvelle adhésion du même membre récupère la partie même après démarrage. Le pseudo et l’avatar initiaux sont conservés. Les nouvelles adhésions acceptent un avatar nul ou l’un des caractères ⭐, 🦁, 🦋, 🌴, 🎵. L'animateur pilote sans participer au score.

`mp_projection_link` renvoie `game_id` et `token`. Chaque appel remplace le lien précédent. Placer le token dans le fragment de l'URL de projection et le passer uniquement à `mp_projection`. Le token a une durée de vie limitée par celle de la partie. Il ne donne aucun droit de mutation.

`mp_state` et `mp_projection` renvoient `game_id`, `mode`, `phase` (`lobby`, `question`, `results`, `finished`), `round` (0 au salon), `question_count`, `server_now` et `deadline` (horodatages ISO, échéance nulle au salon). Sondage recommandé chaque seconde. Le front recale le compte à rebours sur l'horloge serveur à chaque lecture. L’animateur reçoit `code` et `players`. Pendant `lobby`, les joueurs membres des deux modes reçoivent aussi `players`. Ce tableau contient uniquement des objets `{name: string, avatar: string | null}`, est vide en l’absence de joueurs et est réservé aux appels `mp_state` autorisés pour la partie. Le joueur reçoit `answered` et `choice_ids` pour la manche courante. L'animateur, la projection et le joueur réseau reçoivent `question` (objet `text`, `image`, `choices` associant A–D aux libellés) en cours de manche et pendant les résultats. Le pad salle conserve uniquement l'état et les identifiants nécessaires.

Dans le frontend, `mp_invitation` renvoie seulement `mode`, `category` et `host_name`. Le nom provient de `players.display_name` et reste masqué par défaut. L’animateur peut rendre ce nom visible par partie au salon. Une partie terminée, fermée ou expirée renvoie `MP_NOT_FOUND`.

À l'échéance, le dashboard reçoit `result` avec `correct_choice`, `distribution` (A–D), `unanswered` et `ranking` (objets `name`, `avatar`, `score`, `rank`, `total_time_ms`). Après le dernier `mp_next`, en phase `finished`, `result.ranking` contient le classement final et `result.question_stats` contient un tableau trié par numéro de manche (à partir de 1). Chaque élément a la forme `{round: number, correct_choice: 'A' | 'B' | 'C' | 'D', distribution: {A: number, B: number, C: number, D: number}, unanswered: number}`. Seuls l’animateur, les joueurs membres en mode réseau et la projection salle munie d’un jeton valide reçoivent ce récapitulatif. Les statistiques contiennent des compteurs agrégés par manche. Une bonne réponse rapporte un point. Le serveur fixe le début de manche et mesure les réponses acceptées après verrouillage de la session. Le rang suit le score décroissant, puis le cumul de temps croissant. Chaque absence ou réponse tardive compte pour 20 000 ms dans une nouvelle partie. Un score et un cumul identiques donnent un rang de compétition partagé (1, 1, 3). Les parties antérieures à la migration gardent le rang au score avec `total_time_ms: null`. Les joueurs réseau reçoivent `player_rank` et `personal_choice`. Le résultat contient `explanation_source` si le catalogue en fournit une. Les téléphones salle suivent la phase et la projection porte le dashboard.

Les mutations simples renvoient `ok: true`, la réponse renvoie `accepted: true`. Une réponse enregistrée est immuable et un doublon renvoie `MP_ALREADY_ANSWERED`. Après une perte réseau, relire `answered`. Les autres erreurs métier portent un message `MP_AUTH_REQUIRED`, `MP_FORBIDDEN`, `MP_NOT_FOUND`, `MP_INVALID_INPUT`, `MP_NOT_ENOUGH_QUESTIONS`, `MP_NOT_ENOUGH_PLAYERS`, `MP_FULL`, `MP_INVALID_PHASE`, `MP_STALE_ROUND`, `MP_DEADLINE` ou `MP_NO_PUBLIC_NAME`.

Bornes de départ à valider en charge: 2–10 joueurs réseau, 4–200 en salle. Une partie expire après 24 h. L'animateur peut fermer sa partie via `mp_close`; l'exploitation peut purger les parties expirées via la fonction réservée au rôle de service.

Le catalogue solo existant accorde aux rôles clients la lecture directe de `questions.answer`. Le contrat multijoueur filtre son propre résultat jusqu'à l'échéance. Le catalogue reste une source indépendante de corrigés et empêche de garantir une étanchéité globale.

## Publication d’un aperçu

L’animateur dispose immédiatement du lien direct et de son QR. Le bouton « Publier le lien avec aperçu » vaut consentement à publier le code, la catégorie et le mode de la partie. Une case décochée par défaut permet d’inclure le nom public issu du profil. Ce consentement à la publication est distinct du choix de visibilité dans le salon.

Le frontend utilise son client Supabase existant pour lire l’état de la partie. Il envoie uniquement ces champs publics et le consentement à `POST /i`, sur l’origine HTTPS configurée dans `CBQ_SHARE_ORIGIN`. Le partageur valide le format et enregistre l’aperçu dans SQLite. Le lien opaque `/i/{token}` sert le HTML Open Graph et Twitter et contient un lien vers le frontend avec le code. Le partageur fonctionne sans accès réseau sortant. Supabase vérifie le code, l’état de la partie et les droits à l’adhésion via `mp_join`.

L’aperçu expire une heure après sa publication et renvoie ensuite 404. Le service purge les entrées expirées au démarrage puis toutes les minutes. Le lien direct conserve les règles de validité de la partie. Les champs reçus par le partageur sont déclaratifs. Un aperçu peut présenter des données inexactes ou subsister jusqu’à son expiration après la fermeture d’une partie. Les liens ne sont pas indexables, mais un destinataire ou une plateforme sociale peut conserver une copie. Le réglage du nom dans le salon ne modifie pas les aperçus déjà publiés.

## Livraison DEV et retour arrière

Après accord du board, appliquer la migration additive `20261213120000_multiplayer_fixed_rules.sql` au projet DEV `xbsequfhjqdcarsidxxa`. Déployer ensuite le serveur de partage DEV avec les routes Ingress `POST /i` (création limitée par IP) et `GET/HEAD /i/{token}`, l’image officielle incluse dans le conteneur, le PVC SQLite existant et la politique de blocage des connexions sortantes. Publier enfin le frontend DEV et vérifier une invitation de test via GET et HEAD, le lien de retour vers le frontend et le partage solo `/r/`.

Pour revenir en arrière, restaurer les versions précédentes du frontend et du serveur de partage DEV. Garder la base additive en place pour conserver les temps déjà mesurés. L'ancienne signature de création reste utilisable avec les règles fixes. Pour rétablir aussi les règles de création précédentes, préparer et valider une migration corrective en base jetable avant toute intervention approuvée sur DEV.

## Reproduire les validations

- PostgreSQL isolé. Initialiser un cluster jetable accessible uniquement par socket local sous `/tmp`. Avec `pg` disponible pour Node, lancer `MP_TEST_SOCKET=/tmp/<socket> node supabase/tests/multiplayer-postgres.cjs`. La suite charge les migrations dans le cluster jetable.
- Navigateur local avec données simulées. Lancer `npx playwright test tests/multiplayer-correction.spec.js` pour la correction réseau mobile, la projection desktop, le pad salle et la publication depuis le salon.
- Partage local. Lancer `npx playwright test -c playwright.share-dev.config.js`. Le serveur local rend réellement les réponses HTML et PNG, avec une base SQLite temporaire et un processus serveur qui s’arrête en cas de tentative de connexion sortante.
- Intégration DEV. Après autorisation, fournir les comptes de test dédiés `CON6_TEST_EMAIL_0` à `CON6_TEST_EMAIL_4` et leurs mots de passe via le mécanisme de secrets du runner, la catégorie dédiée `CON6_TEST_CATEGORY_ID`, puis lancer `CON12_ALLOW_DEV_FIXTURES=1 npx playwright test -c playwright.multiplayer-dev.config.js`. Activer `CON12_VERIFY_PUBLIC_INVITATION=1` lorsque le service DEV expose la nouvelle route. Vérifier également le retour OAuth et l'aperçu par un crawler social réel. Les rapports d'intégration et les captures sont sous `artifacts/dev-integration/multiplayer/`.

Pour tester le site publié, ajouter `CON12_PUBLISHED_DEV=1` à la commande d’intégration. Cette option cible exclusivement `https://dev.congobrazza-quiz.com`. Le serveur local reste le choix par défaut. La publication réelle d’une invitation nécessite l’origine HTTPS DEV autorisée. La suite avec comptes dédiés utilise le fournisseur e-mail de Supabase et ne valide pas le parcours OAuth.

## Repérage du joueur dans le classement

La migration `20261213164040_multiplayer_ranking_self.sql` complète la fonction interne `multiplayer.snapshot`. Dans `mp_state`, seul le joueur réseau reçoit `is_self: true` sur sa propre entrée de `result.ranking`. Le champ est absent sur les autres lignes et dans les vues animateur et projection. Le rang, le score, le cumul et l’ordre des entrées sont inchangés. Aucun identifiant de compte ni photo de profil supplémentaire ne circule.

Le frontend utilise le rang seul s’il est unique sur une version antérieure du serveur. Si plusieurs joueurs partagent ce rang et que le marqueur est absent, il affiche la position sans désigner de ligne. Pour couvrir ces égalités, appliquer la migration après validation sur DEV. Les anciens clients ignorent le champ facultatif.
