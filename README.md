# Hors Cadre

Site de réservation de coworking à Brazzaville. Les réservations sont stockées dans PostgreSQL et partagées avec l’interface d’administration.

## Fonctionnement des réservations

- Les créneaux durent deux heures. Du lundi au vendredi : 08 h 30–10 h 30, 10 h 30–12 h 30, 12 h 30–14 h 30 et 14 h 50–16 h 50. Le samedi : 09 h–11 h, 11 h–13 h et 14 h–16 h. Le dimanche est fermé. Les horaires sont ceux de Brazzaville.
- Les réservations sont possibles en solo ou pour un groupe de 3, 4 ou 5 personnes. Un pass couvre tout le groupe; chaque participant doit être nommé et présenter une pièce d’identité à l’accueil.
- Chaque créneau Open dispose de cinq places au maximum; une réservation de groupe occupe autant de places que de participants. Les Box1, Box2 et Box3 sont des espaces distincts, chacun avec au maximum une réservation par créneau.
- Les participants peuvent réserver dans le mois en cours. Le mois suivant devient réservable uniquement lorsque toutes les places encore disponibles des créneaux Open du mois courant sont occupées. Les créneaux déjà passés ou bloqués ne comptent pas; le serveur vérifie cette règle lors de chaque confirmation.
- Le pass QR s’affiche après confirmation et peut être téléchargé. Côté client, « Mon pass » conserve les pass sur l’appareil utilisé; côté administration, « Mon pass » recherche dans les réservations centralisées par référence, nom, adresse e-mail ou téléphone. Les réservations actives et à venir peuvent aussi télécharger leur pass depuis leur fiche.
- MTN MoMo et Airtel Money sont affichés comme futurs modes de paiement dans le formulaire, mais sont actuellement indisponibles. La confirmation d’une réservation ne déclenche aucun paiement en ligne; les modalités de règlement sont à demander directement à Hors Cadre.
- L’annulation n’est pas disponible en libre-service. Il faut appeler le +242 0 65 20 558 ou écrire à horscadre91@gmail.com dans les 30 minutes suivant la confirmation; l’administration peut annuler la réservation pendant ce délai.

## Lancer en local

1. Installer Node.js et PostgreSQL.
2. Démarrer le service PostgreSQL avant le site. Sous Windows, ouvrez **Services** (`services.msc`), repérez le service dont le nom commence par `postgresql`, puis choisissez **Démarrer**. Vous pouvez aussi le démarrer dans PowerShell en administrateur avec `Start-Service -Name postgresql-x64-XX`, en remplaçant `XX` par la version installée. Pour trouver le nom exact du service :

   ```powershell
   Get-Service *postgres*
   ```

   pgAdmin est facultatif : vous pouvez l’utiliser pour créer et gérer la base, mais le service PostgreSQL doit fonctionner même si pgAdmin est fermé.
3. Créer une base PostgreSQL nommée `hors_cadre`.
4. À la racine du projet, copier `.env.example` vers `.env`.
5. Renseigner les variables dans `.env` :

   ```dotenv
   NODE_ENV=development
   PORT=5501
   DATABASE_URL=postgresql://postgres:VOTRE_MOT_DE_PASSE@localhost:5432/hors_cadre
   ADMIN_PASSWORD_HASH=
   ADMIN_SESSION_SECRET=un-secret-aleatoire-de-32-octets-minimum
   ```

6. Installer les dépendances :

   ```powershell
   npm install
   ```

7. Convertir un ancien `ADMIN_PASSWORD` en hash scrypt, ou saisir le nouveau mot de passe de façon masquée si le hash est vide :

   ```powershell
   npm run hash-admin-password
   ```

   L’outil remplace la ligne `ADMIN_PASSWORD` par `ADMIN_PASSWORD_HASH` sans afficher le mot de passe ni le hash. Le mot de passe doit contenir au moins 14 caractères. Ne partagez pas le hash : il permet une tentative de vérification hors ligne si le fichier fuit.

   Pour générer un secret de session, exécuter avant le lancement :

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```


8. Lancer le serveur :

   ```powershell
   npm run dev
   ```

9. Ouvrir le site à `http://localhost:5501` et l’administration à `http://localhost:5501/admin`.

Le serveur crée les tables, les index et applique la migration des anciennes valeurs Box vers Box1 au démarrage. `PORT` permet de choisir un autre port. Ne publiez jamais `.env`; il est ignoré par Git. Le mot de passe admin est stocké sous forme de hash scrypt avec sel aléatoire, et non chiffré de manière réversible.

## Administration

La page `/admin` est réservée à l’administrateur. Elle permet de :

- consulter toutes les réservations et rechercher par référence, nom, coordonnées ou participant; la recherche respecte la casse et les coordonnées doivent conserver le format enregistré lors de la réservation (référence en majuscules);
- retrouver un pass centralisé avec « Mon pass », puis le télécharger; les fiches des réservations actives et à venir proposent aussi le téléchargement direct du pass;
- filtrer par date, par semaine (du lundi au samedi), par mois en cours et par catégorie : Toutes, Active (créneau en cours), À venir, Passées ou Annulées;
- voir les coordonnées, les informations de pièce d’identité, les horaires et les noms des participants; pour une réservation active ou à venir, le compte à rebours commence à l’heure réservée et indique le temps restant jusqu’à la fin du créneau;
- gérer les créneaux par date et par espace, bloquer un horaire libre, libérer un blocage et annuler une réservation précise pendant les 30 minutes suivant son enregistrement; le bouton reste disponible même si le créneau commence entre-temps, puis devient grisé, avec une vérification serveur du délai; un créneau Open en cours peut être rouvert si sa capacité de cinq places n’est pas atteinte, sans annuler celles déjà enregistrées;
- consulter le reporting mensuel : volume de réservations, participants, montants non annulés, annulations, répartition par espace et activité par jour;
- télécharger le rapport global mensuel au format PDF, avec le détail des réservations et leurs statuts.

Le mois du reporting est basé sur la date du créneau réservé. Le montant indiqué correspond aux réservations non annulées; l’application ne suit pas les paiements effectivement encaissés et ce montant ne constitue donc pas une mesure de chiffre d’affaires encaissé.

Les réservations, blocages et filtres de l’administration utilisent la base centrale. Les informations personnelles ne sont pas incluses dans les réponses publiques de disponibilité. Les créneaux sont protégés contre les réservations simultanées dépassant leur capacité. Les disponibilités sont chargées à l’ouverture du formulaire de réservation, puis vérifiées discrètement toutes les 45 secondes tant que le formulaire de créneau est ouvert et l’onglet visible. La vérification met à jour uniquement les états concernés, sans recharger ni reconstruire le formulaire; elle s’arrête lorsque l’onglet est masqué ou qu’on quitte cette étape. Les données de l’administration sont chargées à la connexion ou à la première ouverture de chaque rubrique. Une recherche, un filtre ou une action explicite recharge les données concernées; le retour sur un onglet ne relance pas de requête admin. Les changements d’état temporels des créneaux et les compteurs sont recalculés localement selon l’heure de Brazzaville, sans recharger les données.

## Mentions légales et données personnelles

Les pages [Mentions légales](./mentions-legales.html) et [Protection des données](./protection-donnees.html) sont accessibles depuis le pied de page. Elles décrivent les données actuellement utilisées par le site, notamment les coordonnées et informations de pièce d’identité nécessaires à une réservation. Les pass sont aussi enregistrés dans le stockage local du navigateur utilisé pour les créer.

Avant la mise en production, compléter et vérifier les informations provisoires de l’éditeur, son adresse et ses identifiants, le responsable de publication, l’hébergeur et le lieu d’hébergement. Définir les durées de conservation et la procédure d’effacement des données personnelles; actuellement, une annulation par l’administration marque la réservation comme annulée sans effacer ses données de la base. Pour la vidéoprotection des locaux, préciser les zones couvertes, la durée de conservation des images et les personnes autorisées à y accéder. Faire valider les pages et les traitements au regard du cadre numérique et des règles de protection des données applicables en République du Congo.

Le menu contextuel du clic droit est désactivé sur le site public, l’administration et les pages d’information. Cela ne masque pas le code HTML ou JavaScript : les fichiers envoyés au navigateur restent consultables avec les outils de développement ou les requêtes réseau. Ne placez jamais de secrets ou de règles de sécurité uniquement dans le code client; les données sensibles et contrôles doivent rester côté serveur.

## Déploiement

Déployer le projet sur un hébergement Node.js avec une base PostgreSQL persistante. Configurer `NODE_ENV=production`, `PORT`, `DATABASE_URL`, `ADMIN_PASSWORD_HASH` et `ADMIN_SESSION_SECRET` comme variables d’environnement protégées, puis lancer `npm start`. Le site doit être servi en HTTPS en production.

Les anciens pass stockés uniquement dans le `localStorage` des navigateurs ne sont pas automatiquement importés dans PostgreSQL. Ils restent consultables sur l’appareil où ils ont été créés.
