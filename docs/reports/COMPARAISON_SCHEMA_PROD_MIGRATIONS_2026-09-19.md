# Comparaison du schéma de production avec les migrations locales

Date : 2026-09-19.
Source : `/tmp/cbq-prod-schema.sql` (1 872 lignes).
SHA-256 : `93230213203a6597a191d33cd07735d4350dcbde3f288f9683b16e97cfc601f9`.
Périmètre : les neuf fichiers de `supabase/migrations/`, dans leur état local au moment de l’analyse.

## Conclusion

Deux migrations sont matérialisées : le schéma initial et son correctif de permissions/RPC du 11 août.
Les sept suivantes ne sont pas matérialisées dans le schéma fourni.
Pour Storage, les politiques et révocations sont absentes ; l’existence du bucket lui-même reste indéterminable sans ses données.
« Matérialisée » décrit les effets observables, pas la preuve que le fichier a été exécuté ou enregistré dans un historique.
Aucune connexion à la production ni application de migration n’a été effectuée.

## Résultat par fichier

| Migration | État dans le dump | Preuve |
| --- | --- | --- |
| `20260811_init_schema.sql` | Matérialisée, RPC remplacée par le correctif suivant | Sept tables, colonnes/types/défauts, sept PK, quatre contraintes UNIQUE, neuf FK avec CASCADE, dix index explicites, sept activations RLS, 25 politiques, vue `questions_public` et droit SELECT anon présents. |
| `20260811000001_fix_permissions_and_validate_answer.sql` | Matérialisée | Corps de `validate_answer` strictement identique au fichier local ; paramètres `p_*`, signature, retour, SECURITY DEFINER et search_path conformes ; tous les droits demandés sont présents. |
| `20260820_player_profile.sql` | Non matérialisée | `players.current_streak` et `players.best_streak` absents ; tables `solo_games`, `badges`, `player_badges`, `question_submissions` absentes ; RPC `get_player_rank`, `refresh_player_badges`, `record_solo_game` absentes. |
| `20260826_solo_game_answers.sql` | Non matérialisée | Table `solo_game_answers`, ses deux index, ses politiques et RPC `record_solo_game` à cinq paramètres absents. |
| `20260827_badges_truth.sql` | Non matérialisée | Fonctions `evaluate_player_badges`, `refresh_player_badges`, `question_submissions_refresh_badges` et trigger `question_submissions_badges` absents ; tables nécessaires absentes. |
| `20260906_back_office_admin_read.sql` | Non matérialisée | Table `admin_users`, fonction `is_admin` et nouvelles politiques admin absentes ; `questions_admin_update` conserve `USING (false)`. |
| `20260913000001_question_submission_moderation.sql` | Non matérialisée | `questions.explanation_source`, table `question_submissions`, validateur `has_valid_question_answers`, contraintes et index associés, trois RPC de modération absents ; pas de droit UPDATE authenticated sur `questions`. |
| `20260913000002_question_submission_security.sql` | Non matérialisée, prérequis absents | Les trois RPC ciblées n’existent pas. L’absence de privilèges sur des fonctions inexistantes ne constitue pas la matérialisation de ce correctif. |
| `20260913000003_question_submission_storage.sql` | Non matérialisée pour ses effets de schéma et droits ; bucket indéterminé | Trois politiques `question_submission_images_owner_*` absentes ; table `question_submissions` absente ; `anon` conserve ALL sur `storage.objects` et `storage.buckets`, contrairement aux REVOKE attendus. |

## Preuves détaillées dans le dump

Les numéros suivants désignent les lignes de `/tmp/cbq-prod-schema.sql`.

- Lignes 75–110 : `validate_answer(uuid, uuid, text, text)` corrigée ; son corps entre `$$` est strictement identique au correctif local après suppression des espaces de début/fin.
- Lignes 1029–1126 : les sept tables métier initiales ; la comparaison des colonnes ne révèle aucun ajout des migrations suivantes.
- Lignes 1099–1108 : `players` sans colonnes de séries.
- Lignes 1114–1123 : `questions` sans `explanation_source`.
- Lignes 1129–1140 : vue `questions_public`, sept colonnes sans `answer`, propriétaire postgres.
- Lignes 1281–1332 : sept clés primaires et quatre contraintes d’unicité initiales.
- Lignes 1381–1417 : dix index explicites initiaux.
- Lignes 1481–1522 : neuf clés étrangères initiales, toutes avec ON DELETE CASCADE.
- Lignes 1551–1682 : sept tables sous RLS et les 25 politiques initiales ; expressions cohérentes avec la migration initiale, après qualification et parenthésage par le dump.
- Ligne 1674 : politique `questions_admin_update` encore bloquante avec `USING (false)`.
- Lignes 1711–1713 : USAGE du schéma public accordé à anon, authenticated et service_role.
- Lignes 1726–1727 : exécution de la RPC corrigée accordée à anon et authenticated (`ALL` sur une fonction inclut EXECUTE).
- Lignes 1731–1769 : SELECT de categories/questions/advertisements pour anon et authenticated ; droits CRUD des sept tables pour service_role ; droits CRUD de players/games/game_players/answers pour authenticated.
- Ligne 1773 : droit SELECT de la vue pour anon.
- Lignes 1783 et 1804 : ALL pour anon sur storage.buckets et storage.objects, donc les révocations Storage attendues ne sont pas matérialisées.

Un contrôle automatisé d’inventaire confirme 7/7 tables, 10/10 index explicites, 25/25 politiques et 7/7 activations RLS initiales.
Les seules fonctions définies dans public sont `rls_auto_enable` et `validate_answer`.
L’inventaire des objets et la comparaison du corps de fonction complètent la lecture des colonnes, contraintes, politiques et droits ; aucun serveur PostgreSQL temporaire n’a été utilisé.

## Écarts et limites

- Les privilèges effectifs inscrits dans le dump dépassent les GRANT minimums des migrations initiales : présence notamment de REFERENCES, TRIGGER, TRUNCATE et MAINTAIN pour certains rôles. Les effets demandés sont présents, mais le schéma n’est pas une reproduction exclusive de ces deux fichiers.
- La fonction `public.rls_auto_enable` et les objets techniques Storage ne proviennent pas des neuf migrations applicatives.
- Le dump ne contient aucune instruction de chargement de données de premier niveau INSERT INTO ou COPY. Les lignes de `storage.buckets` ne sont donc pas inspectables ; le bucket `question-submissions` pourrait exister indépendamment des politiques manquantes.
- Le catalogue de badges et la reprise des données de badges ne peuvent pas être vérifiés comme opérations historiques dans un dump de schéma ; leurs tables et fonctions sont de toute façon absentes ici.
- Aucun historique `supabase_migrations.schema_migrations` n’est fourni. Impossible d’attester les dates d’application, les versions enregistrées, ou de distinguer une absence d’application d’une application suivie d’une suppression.
- Les conclusions portent sur ce fichier exporté, sans vérification de l’état actuel de la base distante ni des options utilisées pour l’export.

## Conséquence pour une reprise ultérieure

Le point de reprise structurel est `20260820_player_profile.sql`, suivi des six autres migrations dans l’ordre du tableau.
Ne pas rejouer aveuglément `20260811_init_schema.sql` : ses CREATE TABLE et CREATE POLICY ne sont pas idempotents.
Pour un éventuel rapprochement d’historique, identifier les fichiers par leur nom complet : les deux premiers partagent le préfixe `20260811` et trois fichiers partagent `20260913`.

Le script local `scripts/apply-migrations-dev.cjs` utilise des marqueurs partiels :

- Le marqueur du correctif du 11 août ne vérifie que la vue, déjà créée par la migration initiale ; la présente conclusion repose sur la RPC et les droits réels.
- Le marqueur de `badges_truth` ne vérifie que `player_badges`, créée par `player_profile` ; il pourrait ignorer à tort le correctif des badges lors d’une reprise.
- Le marqueur de `question_submission_security` peut être vrai lorsque les fonctions sont absentes, car il ne vérifie que l’absence de droits PUBLIC/anon sur deux RPC et omet la troisième.

Ces marqueurs ne constituent donc pas une preuve suffisante pour cette comparaison. Le script cible DEV ; il n’a été ni modifié ni exécuté.
