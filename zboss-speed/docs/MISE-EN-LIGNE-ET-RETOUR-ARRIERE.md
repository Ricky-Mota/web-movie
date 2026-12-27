# Mise en ligne et retour arrière (Naître à Kinshasa)

Procédure écrite pendant l'audit du 27 décembre 2026. À suivre à chaque mise en ligne.
Toutes les commandes se lancent dans le dossier `zboss-speed/server`.

## 1. Avant de mettre en ligne : sauvegarder

1. **Le code** : marquer la version actuelle dans Git.
   ```
   git tag avant-mise-en-ligne-AAAA-MM-JJ
   git push origin avant-mise-en-ligne-AAAA-MM-JJ
   ```
2. **La base de données** (joueurs, comptes, liste bêta) : l'exporter en fichier .sql.
   ```
   npx wrangler d1 export two-life --remote --output=sauvegarde-AAAA-MM-JJ.sql
   ```
   Garder ce fichier hors du dépôt public (il contient des e-mails) : par exemple dans un dossier privé de ton ordinateur ou de ton Drive.
3. **Noter la version du Worker en ligne** (pour pouvoir y revenir) :
   ```
   npx wrangler deployments list
   ```

## 2. Tester avant de mettre en ligne

1. Base locale : `npm run db:local`
2. Serveur local : `npx wrangler dev --local`
3. Ouvrir http://127.0.0.1:8787 et vérifier : accueil, inscription bêta, « Ma vie », la ville en 3D, la page confidentialité, une page qui n'existe pas (page 404).
4. Vérifier les en-têtes de sécurité : `curl -sI http://127.0.0.1:8787/`

## 3. Mettre en ligne

```
npm run deploy
```
(Cette commande met à jour la structure de la base puis le Worker.)

## 4. Si quelque chose ne va pas : revenir en arrière

- **Le site ou le serveur** : revenir à la version précédente du Worker.
  ```
  npx wrangler rollback
  ```
  (ou `npx wrangler rollback <id-de-version>` avec un id vu dans `wrangler deployments list`)
- **La base de données** : D1 garde un historique de 30 jours (« Time Travel »). Revenir à l'état d'avant la mise en ligne :
  ```
  npx wrangler d1 time-travel restore two-life --timestamp=2026-12-27T20:00:00Z
  ```
  Ou, en dernier recours, réimporter la sauvegarde :
  ```
  npx wrangler d1 execute two-life --remote --file=sauvegarde-AAAA-MM-JJ.sql
  ```
- **Le code** : `git checkout avant-mise-en-ligne-AAAA-MM-JJ` puis `npm run deploy`.

## 5. Preuve que la sauvegarde fonctionne

Le 27 décembre 2026 : export de la base locale de test (42 lignes de données), puis réimport dans une base vide :
132 commandes exécutées, 5 inscrits bêta retrouvés sur 5.
