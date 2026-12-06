# Mise à jour du schéma en production

Le dépôt n'a pas d'historique de migrations Prisma. Pour une base qui contient déjà des données,
utilisez `scripts/migrer-prod.sh` au lieu de relancer `prisma db push`. Réservez `db push` à une
première initialisation sur une base neuve et vide.

## Déploiement en une commande

Depuis la racine du dépôt sur le serveur : `bash deployer.sh`. Il récupère le code (`git pull
--ff-only`), installe et construit le backend et le frontend, arrête le backend, met la base à
niveau (`migrer-prod.sh --oui`), redémarre les deux applications pm2 et vérifie que l'API répond.
Tout échec arrête le déploiement ; si la mise à niveau de la base échoue, le backend reste arrêté.
`bash deployer.sh --sans-pull` saute la récupération du code.

## Démarrage automatique (recommandé)

Démarrez l'application avec `scripts/demarrer-prod.sh` au lieu de `node dist/server.js`. À chaque
démarrage, il met la base au niveau du code avec `migrer-prod.sh --oui` (même procédure sûre :
suppressions refusées, doublons gérés, sauvegarde chiffrée, une seule transaction, vérification,
fusions et rôles), contrôle la conformité, puis lance l'application. Si la base est déjà à jour,
rien n'est appliqué et le démarrage prend quelques secondes. Si la base ne peut pas être mise à
niveau, l'application **ne démarre pas** et le journal indique pourquoi : on évite ainsi les
erreurs « The column … does not exist » écran par écran.

- Image Docker de production : c'est la commande de démarrage par défaut.
- Serveur avec pm2 : `pm2 start npm --name cecaw-backend -- run start:prod`
  (ou modifier la commande existante : `pm2 delete cecaw-backend` puis la ligne ci-dessus).

`DATABASE_URL` et `DATA_ENCRYPTION_KEY` (sauvegarde préalable) doivent être définies dans
l'environnement du processus. `MIGRATION_AUTO=false` désactive la migration automatique ; le
contrôle de conformité reste actif et bloque le démarrage si la base est en retard.

## Procédure manuelle

Exécutez ces commandes sur le serveur, depuis `backend/`. Avant de migrer, déployez le code et
construisez l'application :

```bash
git pull
npm install
npm run build
```

Chargez les variables nécessaires depuis le gestionnaire de secrets du serveur, puis générez et
examinez l'aperçu. Un fichier `.env` Node n'est pas nécessairement un fichier shell : ne le sourcez
pas aveuglément. Ces lectures masquent les valeurs pendant la saisie :

```bash
read -r -s -p 'DATABASE_URL: ' DATABASE_URL; printf '\n'; export DATABASE_URL
bash scripts/migrer-prod.sh --apercu
```

Pour la migration, saisissez aussi la clé qui chiffre la sauvegarde :

Lisez tout le SQL affiché et conservé dans `migrations-prod/`. Le filtre du script bloque plusieurs
opérations destructives courantes, mais c'est un contrôle textuel : il ne prouve pas que le SQL est
sans perte de données. Évaluez les changements de type, contraintes, valeurs par défaut, renommages
et toute autre modification du schéma selon les données réelles.

Quand le SQL est validé, mettez l'application en maintenance. Arrêtez le backend et tout worker qui
peut écrire dans la base, puis lancez la migration :

```bash
pm2 stop cecaw-backend
read -r -s -p 'DATA_ENCRYPTION_KEY: ' DATA_ENCRYPTION_KEY; printf '\n'; export DATA_ENCRYPTION_KEY
bash scripts/migrer-prod.sh
```

Par défaut, le script exige une sauvegarde chiffrée avant l'application : `DATA_ENCRYPTION_KEY`
doit contenir 64 caractères hexadécimaux et la clé doit être conservée hors du serveur. Le script
refuse également les principales opérations SQL détectées comme destructives. Les fichiers SQL
générés sont conservés avec des permissions restreintes dans `migrations-prod/`, dossier ignoré
par Git.

## Ce que le script gère seul

- **Doublons bloquant une nouvelle contrainte d'unicité.** Avant d'appliquer, le script cherche
  les doublons sur chaque colonne existante qui va recevoir une contrainte d'unicité.
  - Les doublons de conversion (`clients.prospect_id`, laissés par l'ancien bug de conversion
    prospect → client) sont traités automatiquement : le plus ancien client garde le lien au
    prospect, les autres en sont détachés dans la même transaction que la migration, puis fusionnés
    dans le client gardé une fois la migration faite (comptes, KYC, pièces, crédits, interactions
    rattachés ; le doublon devient une trace inactive).
  - Tout autre doublon arrête la migration **avant toute modification**, avec la table, la
    colonne et un exemple de lignes en cause. Traitez-le, puis relancez.
- **Rôles du référentiel.** Les comptes qui n'ont encore aucun rôle R01-R17 en reçoivent, en
  conservant exactement les droits qu'ils tiennent aujourd'hui du repli du rôle historique (un
  agent garde R05 + R10, collecte comprise) : personne ne perd un droit. Les administrateurs sans
  rôle restent sur leur accès complet. Les comptes déjà réglés ne sont jamais modifiés. L'affinage se fait ensuite dans Paramètres › Rôles.
- **Rattrapages de données** (imputations des anciens remboursements, téléphones normalisés,
  localisations, zones) : faits par l'application elle-même à son redémarrage.

Le script est **idempotent** : relancé sur une base déjà à jour, il n'applique rien et ne refait
que la finalisation, qui n'a alors plus rien à faire. Les fichiers de chaque passage
(`migration-*.sql`, `*.preparation.sql`, `*.doublons.json`, `*.transaction.sql`) sont conservés
dans `migrations-prod/`. La finalisation peut être relancée seule :
`npx ts-node --transpile-only scripts/migration/apres.ts migrations-prod/migration-<horodatage>.doublons.json`.

## Après la migration

Après l'application, le script vérifie que la base correspond au schéma Prisma. En cas d'échec de
cette vérification, la transaction est déjà validée : ne redémarrez pas l'application avant
d'avoir diagnostiqué l'écart. Consultez le [runbook de reprise](../../docs/RUNBOOK_REPRISE.md).
Après succès, redémarrez et contrôlez le backend :

```bash
pm2 restart cecaw-backend
pm2 status
curl http://localhost:4000/api/v1/auth/me
```

## Options

- `--apercu` : affiche et enregistre le SQL, puis s'arrête avant toute modification.
- `--oui` : saute la confirmation interactive. N'utilisez cette option que si l'application a déjà
  été arrêtée et que la mise en maintenance est confirmée.
- `--sans-sauvegarde` : saute la sauvegarde ; option déconseillée et incompatible avec `--oui`.

Ne lancez pas automatiquement `prisma db:seed` à chaque déploiement. Exécutez-le uniquement si la
version déployée requiert de nouvelles données de référence et après avoir vérifié son effet.
