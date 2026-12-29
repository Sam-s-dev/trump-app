# WARNOX

Application d'archivage numérique pour Android : scanner, traiter, classer et relire ses dossiers, même sans réseau.

- `src/` : l'application (React, Capacitor)
- `server/` : l'API et le schéma de base de données, hébergés chez Neon
- `android/` : le projet Android
- `tests/` : tests du téléphone et du serveur ensemble (`npm test`)
- `maquettes/` : chartes graphiques proposées (charte retenue : Étude)

Les dossiers sont chiffrés sur le téléphone avant tout envoi : le serveur ne peut pas les lire.
