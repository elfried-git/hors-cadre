# Hors Cadre

Site de réservation de coworking à Brazzaville. Les réservations sont stockées dans PostgreSQL et partagées avec l’interface d’administration.

## Fonctionnement des réservations

- Les créneaux durent deux heures. Du lundi au vendredi : 08 h 30–10 h 30, 10 h 30–12 h 30, 12 h 30–14 h 30 et 14 h 50–16 h 50. Le samedi : 09 h–11 h, 11 h–13 h et 14 h–16 h. Le dimanche est fermé. Les horaires sont ceux de Brazzaville.
- Les réservations sont possibles en solo ou pour un groupe de 3, 4 ou 5 personnes. Un pass couvre tout le groupe; chaque participant doit être nommé et présenter une pièce d’identité à l’accueil.
- Chaque créneau Open peut recevoir au maximum cinq réservations. Les Box1, Box2 et Box3 sont des espaces distincts, chacun avec au maximum une réservation par créneau. Le quota Open compte les réservations, pas le nombre de personnes dans chaque groupe.
- Le pass QR s’affiche après confirmation et peut être téléchargé. La rubrique « Mon pass » conserve les pass sur l’appareil utilisé; la recherche s’effectue par référence ou nom du titulaire et porte uniquement sur les pass de cet appareil. Un pass futur peut être annulé depuis cette rubrique.

## Lancer en local

1. Installer Node.js et PostgreSQL, puis créer une base PostgreSQL nommée `hors_cadre`.
2. À la racine du projet, copier `.env.example` vers `.env`.
3. Renseigner les variables dans `.env` :

   ```dotenv
   NODE_ENV=development
   PORT=5501
   DATABASE_URL=postgresql://postgres:VOTRE_MOT_DE_PASSE@localhost:5432/hors_cadre
   ADMIN_PASSWORD=un-mot-de-passe-unique-de-14-caracteres-minimum
   ADMIN_SESSION_SECRET=un-secret-aleatoire-de-32-octets-minimum
   ```

   `ADMIN_PASSWORD` doit contenir au moins 14 caractères. Pour générer un secret de session, exécuter :

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

4. Installer les dépendances et lancer le serveur :

   ```powershell
   npm install
   npm run dev
   ```

5. Ouvrir le site à `http://localhost:5501` et l’administration à `http://localhost:5501/admin`.

Le serveur crée les tables, les index et applique la migration des anciennes valeurs Box vers Box1 au démarrage. `PORT` permet de choisir un autre port. Ne publiez jamais `.env`; il est ignoré par Git.

## Administration

La page `/admin` est réservée à l’administrateur. Elle permet de :

- consulter toutes les réservations et rechercher par référence, nom, coordonnées ou participant;
- filtrer par date et par catégorie : Toutes, Active (créneau en cours), À venir, Passé(s) ou Annulées;
- voir les coordonnées, les informations de pièce d’identité, les horaires et les noms des participants; pour une réservation active ou à venir, le compte à rebours commence à l’heure réservée et indique le temps restant jusqu’à la fin du créneau;
- gérer les créneaux par date et par espace, bloquer un horaire libre, libérer un blocage et annuler une réservation précise;
- consulter le reporting mensuel : volume de réservations, participants, montants non annulés, annulations, répartition par espace et activité par jour;
- télécharger le rapport global mensuel au format PDF, avec le détail des réservations et leurs statuts.

Le mois du reporting est basé sur la date du créneau réservé. Le montant indiqué correspond aux réservations non annulées; l’application ne suit pas les paiements effectivement encaissés et ce montant ne constitue donc pas une mesure de chiffre d’affaires encaissé.

Les réservations, blocages et filtres de l’administration utilisent la base centrale. Les informations personnelles ne sont pas incluses dans les réponses publiques de disponibilité. Les créneaux sont protégés contre les réservations simultanées dépassant leur capacité.

## Mentions légales et données personnelles

Les pages [Mentions légales](./mentions-legales.html) et [Protection des données](./protection-donnees.html) sont accessibles depuis le pied de page. Elles décrivent les données actuellement utilisées par le site, notamment les coordonnées et informations de pièce d’identité nécessaires à une réservation. Les pass sont aussi enregistrés dans le stockage local du navigateur utilisé pour les créer.

Avant la mise en production, compléter et vérifier les informations provisoires de l’éditeur, son adresse et ses identifiants, le responsable de publication, l’hébergeur et le lieu d’hébergement. Définir les durées de conservation et la procédure d’effacement des données personnelles; actuellement, l’annulation marque une réservation comme annulée sans effacer ses données de la base. Faire valider les pages et les traitements au regard du cadre numérique et des règles de protection des données applicables en République du Congo.

Le menu contextuel du clic droit est désactivé sur le site public, l’administration et les pages d’information. Cela ne masque pas le code HTML ou JavaScript : les fichiers envoyés au navigateur restent consultables avec les outils de développement ou les requêtes réseau. Ne placez jamais de secrets ou de règles de sécurité uniquement dans le code client; les données sensibles et contrôles doivent rester côté serveur.

## Déploiement

Déployer le projet sur un hébergement Node.js avec une base PostgreSQL persistante. Configurer `NODE_ENV=production`, `PORT`, `DATABASE_URL`, `ADMIN_PASSWORD` et `ADMIN_SESSION_SECRET` comme variables d’environnement protégées, puis lancer `npm start`. Le site doit être servi en HTTPS en production.

Les anciens pass stockés uniquement dans le `localStorage` des navigateurs ne sont pas automatiquement importés dans PostgreSQL. Ils restent consultables sur l’appareil où ils ont été créés.
