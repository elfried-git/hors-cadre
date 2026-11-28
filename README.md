# Hors Cadre

Site de réservation avec stockage PostgreSQL partagé et interface d’administration.

## Lancer en local

1. Installer Node.js et PostgreSQL.
2. Créer une base nommée `hors_cadre` dans PostgreSQL.
3. Copier `.env.example` vers `.env`, puis renseigner `DATABASE_URL`, `ADMIN_PASSWORD` et `ADMIN_SESSION_SECRET`.
   - Le mot de passe admin doit faire au moins 14 caractères.
   - Le secret de session doit faire au moins 32 caractères aléatoires.
4. Installer et lancer le serveur :

   ```powershell
   npm install
   npm run dev
   ```

5. Ouvrir le site à `http://localhost:5501` et l’administration à `http://localhost:5501/admin`.

Le serveur crée les tables et index nécessaires au premier démarrage. Ne publiez jamais `.env`.

## Déploiement

Déployer le projet sur un hébergement Node.js avec une base PostgreSQL persistante. Configurer `NODE_ENV=production`, `PORT`, `DATABASE_URL`, `ADMIN_PASSWORD` et `ADMIN_SESSION_SECRET` dans les variables secrètes de l’hébergeur, puis exécuter `npm start`. Le site doit être servi en HTTPS en production.

Les données personnelles des réservations sont visibles uniquement après authentification admin. L’API publique ne renvoie pas les informations personnelles dans les réponses de disponibilité. Le samedi, un créneau 14 h–16 h est proposé en plus des créneaux du matin. Chaque horaire accepte jusqu’à cinq réservations en Open. Box1, Box2 et Box3 sont des espaces distincts, chacun limité à une réservation par horaire. Une migration conserve les anciennes réservations Box en les attribuant à Box1.

Dans `/admin`, la rubrique « Créneaux » affiche les horaires d’un espace et d’une date, ainsi que l’occupation et les réservations associées. L’administrateur peut bloquer un créneau libre, libérer un blocage ou annuler une réservation précise. Les blocs administratifs sont conservés dans PostgreSQL et retirés des disponibilités publiques.

Les anciennes réservations conservées uniquement dans le `localStorage` des navigateurs ne sont pas automatiquement transférées vers la base centrale.
