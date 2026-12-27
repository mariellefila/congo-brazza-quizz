# Promotion DEV → PROD (27 décembre 2026)

Source DEV : adfb8ac69dacbd9180de562af4ce812cb847f4f6.
Le dépôt PROD conserve son CNAME, le projet Supabase de production, ses garde-fous de publication et l'historique original des migrations.

## Migrations PROD exécutées le 27 décembre 2026
Les 5 migrations ont été appliquées dans l'ordre via MCP (14 migrations enregistrées). Les tables et colonnes attendues sont présentes, les cinq tables ont RLS activée et les accès directs anon/authenticated refusés. Aucun compte de test ni partie créée. Les scripts sont additifs; aucune sauvegarde complète déclenchée par le connecteur. Les noms PROD correspondent aux versions automatiquement attribuées par Supabase; les fichiers DEV et le contenu SQL sont conservés.

| Fichier DEV | Version PROD |
|---|---|
| `20261202_multiplayer.sql` | `20261227150444_multiplayer.sql` |
| `20261204145425_multiplayer_normalize_question_options.sql` | `20261227150447_multiplayer_normalize_question_options.sql` |
| `20261210_solo_result_shares.sql` | `20261227150450_solo_result_shares.sql` |
| `20261213120000_multiplayer_fixed_rules.sql` | `20261227150454_multiplayer_fixed_rules.sql` |
| `20261213164040_multiplayer_ranking_self.sql` | `20261227150458_multiplayer_ranking_self.sql` |

**Ne pas rejouer ces migrations.** Lors des promotions futures, comparer les migrations par nom/contenu et conserver leurs versions PROD.

## À exécuter avant fusion
- Mettre à jour **l'instance existante** share-dev.congobrazza-quiz.com avec le code de ce candidat. Conserver PVC et données; sauvegarder SQLite avant redéploiement. Le serveur accepte DEV et PROD et attribue une origine à chaque nouveau partage. Les anciennes lignes restent DEV. Tester OPTIONS et création/lecture d'un score et d'une invitation synthétiques depuis chaque origine; vérifier le lien cible. L'instance actuelle refuse PROD (403).
- Ne pas créer de nouvel environnement de qualification. Le multijoueur a déjà été recetté sur DEV selon le propriétaire; pas de nouvelle recette multijoueur réelle.
- Vérifier le retour OAuth Facebook sur PROD (configuration Meta/Supabase et redirect autorisé) avec un compte habilité. La PR ne modifie aucun secret.
- Confirmer les mentions d'éditeur restantes, et mettre en place le processus de suppression/conservation. Voir docs/legal-pages-release.md.

## Après fusion
Vérifier publication GitHub Pages et les cinq liens du footer sur le domaine PROD. Vérifier la connexion, le parcours solo et la présence du multijoueur. Conserver l'isolation Supabase DEV/PROD.
