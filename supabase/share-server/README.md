# Service de partage DEV et PROD

GitHub Pages sert le quiz sur `https://dev.congobrazza-quiz.com`. Le sous-domaine
`https://share-dev.congobrazza-quiz.com` pointe vers Traefik sur `konektag-core`.
Le manifeste `k8s-dev.yaml` installe le service dans `cbq-share-dev`, avec
un PVC SQLite et une politique qui interdit les connexions sortantes du pod.

Après consentement, le quiz envoie à `POST /r` le prénom ou pseudo public,
la catégorie, le score, le total et le temps moyen calculés dans le jeu.
La réponse HTTP 201 contient le token. Le service autorise les requêtes
de création depuis l’origine associée au domaine et Traefik limite leur débit par IP.
Les scores sont déclarés par le jeu. Le pod ne contacte ni Supabase ni un
autre service externe.

`GET` et `HEAD` sur `/r/{token}` et `/r/{token}/score.png` sont publics.
Le HTML et ses métadonnées Open Graph pointent vers le même PNG carré
1200 × 1200. La page adapte la largeur et la hauteur au viewport tout en
respectant les proportions de la maquette. Les chemins d’image historiques
servent cette même carte. Le temps moyen est affiché avec une décimale.
Les réponses ne sont pas indexables. Incrémenter `imageVersion` à chaque
changement visuel pour renouveler la clé de cache des plateformes sociales.

Les invitations utilisent la même instance. Après consentement, le frontend
publie sur `POST /i` le code, la catégorie et le mode, ainsi qu’un nom public
facultatif. Le partageur valide et stocke ces données déclaratives dans le
même fichier SQLite. La réponse 201 contient un token opaque et son échéance.
`GET` et `HEAD` sur `/i/{token}` servent l’aperçu pendant une heure. La purge
des invitations expirées est indépendante du stockage des scores. Comme pour
le score, la création est soumise à une origine autorisée et à la limitation
par IP. L’image officielle des invitations est publique et versionnée.
L’adhésion et la vérification de la partie se font dans le quiz.

Construire l’image depuis la racine du dépôt avec `docker build -f supabase/share-server/Dockerfile .`. Le manifeste utilise une image locale
avec un tag Git importée dans le containerd de `konektag-core`.
Pour une mise à jour, importer une image avec un nouveau tag et mettre à jour
le manifeste en conservant le PVC existant. Le front DEV doit publier
`CBQ_SHARE_ORIGIN=https://share-dev.congobrazza-quiz.com`.

Le serveur associe strictement share-dev à dev et share à www sous congobrazza-quiz.com.
Le manifeste k8s-prod.yaml ajoute uniquement deux Ingress et demande le certificat PROD.
La base historique à six colonnes reste intacte. Les tables prod_shares et
prod_invitations résident dans le même fichier. Pour revenir à con12-e099d8e,
suspendre les routes PROD, puis annuler le rollout avec la configuration DEV
d’origine. Ne pas restaurer une sauvegarde par-dessus les écritures récentes.
