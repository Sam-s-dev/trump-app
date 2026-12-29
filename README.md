# WARNOX

Application d'archivage numérique installable sur téléphone (PWA) : scanner, traiter, classer et relire ses dossiers, même sans réseau.

- `src/` : l'application (React, Capacitor)
- `server/` : l'API et le schéma de base de données, hébergés chez Neon
- `android/` : le projet Android
- `tests/` : tests du téléphone et du serveur ensemble (`npm test`)
- `maquettes/` : chartes graphiques proposées (charte retenue : Étude)

Les dossiers sont chiffrés sur le téléphone avant tout envoi : le serveur ne peut pas les lire.

## Mise en ligne

Dans `server/` : `npx neon login`, `npx neon link`, `npx neon env pull`, puis ajouter `APP_SECRET` (valeur aléatoire) dans `server/.env`.
Ensuite `npm run deploy` à la racine construit l'application, crée les tables et publie le tout chez Neon.

Le compte unique se crée une seule fois avec `server/scripts/compte.ts`. Aucun identifiant n'est écrit dans le code.

## Tests

`npm test` pour le téléphone et le serveur ; `tests/e2e.mjs` pour le parcours complet dans un navigateur.
