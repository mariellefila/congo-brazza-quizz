# Promotion DEV → PROD (27 décembre 2026)

Source DEV : adfb8ac69dacbd9180de562af4ce812cb847f4f6.
Le dépôt PROD conserve son CNAME, le projet Supabase de production, ses garde-fous de publication et l'historique original des migrations.

## À exécuter avant fusion
- Vérifier les migrations réellement présentes sur le projet PROD et la compatibilité des cinq migrations nouvelles; sauvegarder, puis appliquer dans l'ordre avec le mécanisme de migration autorisé. Aucun changement de base PROD effectué par cette PR.
- Mettre à jour **l'instance existante** share-dev.congobrazza-quiz.com avec le code de ce candidat. Conserver PVC et données; sauvegarder SQLite avant redéploiement. Le serveur accepte DEV et PROD et attribue une origine à chaque nouveau partage. Les anciennes lignes restent DEV. Tester OPTIONS et création/lecture d'un score et d'une invitation synthétiques depuis chaque origine; vérifier le lien cible. L'instance actuelle refuse PROD (403).
- Ne pas créer de nouvel environnement de qualification. Le multijoueur a déjà été recetté sur DEV selon le propriétaire; pas de nouvelle recette multijoueur réelle.
- Vérifier le retour OAuth Facebook sur PROD (configuration Meta/Supabase et redirect autorisé) avec un compte habilité. La PR ne modifie aucun secret.
- Confirmer les mentions d'éditeur restantes, et mettre en place le processus de suppression/conservation. Voir docs/legal-pages-release.md.

## Après fusion
Vérifier publication GitHub Pages et les cinq liens du footer sur le domaine PROD. Vérifier la connexion, le parcours solo et la présence du multijoueur. Conserver l'isolation Supabase DEV/PROD.
