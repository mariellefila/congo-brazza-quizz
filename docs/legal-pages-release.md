# Publication des pages légales

Responsable déclaré par le propriétaire : Konektag Congo SARL. Contact public : info-konektag@konektag.eu. Politique de conservation choisie : 12 mois reconductibles tacitement si activité. Avant promotion PROD : valider coordonnées postales / immatriculation, garanties de transfert et exécution de la politique de rétention. Les pages sont statiques, même footer que la landing, header des pages secondaires existantes.

## Procédure de suppression (opérateur habilité)
- Réception à info-konektag@konektag.eu, vérification d'identité proportionnée sans mot de passe ; recherche de l'identifiant Auth par email et fournisseur.
- Inventorier profil joueur, parties solo, réponses, badges, classements, contributions et images, parties multijoueur, invitations et liens de partage (y compris éventuelle copie du service de partage) et données de session.
- Anonymiser ou supprimer les données selon les obligations applicables, supprimer les objets Storage associés avant suppression Auth si nécessaire ; vérifier les dépendances en cascade et celles qui ne le sont pas. Utiliser uniquement des outils d'administration autorisés, jamais de clé service dans le navigateur. Confirmer l'effacement et consigner les exceptions légales. Ne pas supprimer de comptes réels dans la recette.
- Prévoir un contrôle périodique des comptes inactifs à 12 mois ; cette PR ne crée pas de purge automatique. La politique de conservation doit être effectivement appliquée.

## Recette obligatoire avant production
- npm test (suite complète), y compris tests des liens et responsive.
- Tests publiés sur DEV : page d'accueil, CGU, mentions, suppression, confidentialité, règles, login Google/Facebook, parcours invité et connecté, solo, score, classement, partage et contribution.
- Recette réelle multijoueur réseau et salle via playwright.multiplayer-dev.config.js avec comptes et catégorie DEV dédiés autorisés et nettoyage ciblé. Aucun secret en commit.
- Promotion du code complet DEV incluant multijoueur et migrations/serveur de partage applicables, conserver CNAME et configuration Supabase PROD, vérifier le schéma et les variables PROD, ne jamais copier une clé ou URL DEV. PR PROD uniquement après recette complète réussie.
