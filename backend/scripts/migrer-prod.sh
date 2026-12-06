#!/usr/bin/env bash
# Migration prudente du schéma de production (sans garantie automatique d'absence de perte).
#
# Le projet n'a pas d'historique de migrations (`prisma db push`) : on ne peut donc pas savoir à
# l'avance dans quel état est la base de production. Ce script compare la base RÉELLE (DATABASE_URL)
# au schéma du code, et n'applique que la différence, après contrôle.
#
#   1. Génération du SQL exact, sans toucher à la base.
#   2. Refus des suppressions de tables/colonnes/types et opérations de suppression de lignes.
#   3. Préparation des données : recherche des doublons qui bloqueraient une nouvelle contrainte
#      d'unicité. Les doublons de conversion (clients.prospect_id) sont pris en charge
#      automatiquement ; tout autre doublon arrête la migration avec le détail.
#   4. Sauvegarde chiffrée, sauf --sans-sauvegarde.
#   5. Confirmation (taper MIGRER), sauf --oui.
#   6. Application en une transaction PostgreSQL (préparation + schéma, tout ou rien).
#   7. Vérification de conformité du schéma, puis finalisation : fusion des doublons de conversion
#      et attribution d'un rôle aux comptes qui n'en ont aucun (scripts/migration/apres.ts).
#
# Usage (sur le serveur, dans backend/, application arrêtée et en maintenance) :
#   DATABASE_URL=postgresql://... DATA_ENCRYPTION_KEY=... bash scripts/migrer-prod.sh
#   Options : --apercu (génère le SQL et s'arrête), --oui (sans confirmation),
#             --sans-sauvegarde (déconseillé; incompatible avec --oui)
set -euo pipefail
cd "$(dirname "$0")/.."
# Variables de backend/.env (pm2 ne les transmet pas aux scripts).
. scripts/charger-env.sh

: "${DATABASE_URL:?Renseigner DATABASE_URL (base de production)}"
OUI=0; SANS_SAUVEGARDE=0; APERCU=0
for a in "$@"; do
  case "$a" in
    --oui) OUI=1 ;;
    --sans-sauvegarde) SANS_SAUVEGARDE=1 ;;
    --apercu) APERCU=1 ;;
    *) echo "Option inconnue : $a" >&2; exit 1 ;;
  esac
done

if [ "$OUI" = 1 ] && [ "$SANS_SAUVEGARDE" = 1 ]; then
  echo "Refus : --oui et --sans-sauvegarde ne peuvent pas être combinés." >&2
  exit 1
fi

umask 077
mkdir -p migrations-prod
# Verrou : deux migrations simultanées sont refusées (flock sous Linux, répertoire-verrou sinon).
VERROU_REP=""
if command -v flock >/dev/null 2>&1; then
  exec 9>migrations-prod/.migrer-prod.lock
  if ! flock -n 9; then
    echo "Une autre migration est déjà en cours (verrou migrations-prod/.migrer-prod.lock)." >&2
    exit 1
  fi
else
  VERROU_REP="migrations-prod/.migrer-prod.lock.d"
  if ! mkdir "$VERROU_REP" 2>/dev/null; then
    echo "Une autre migration est déjà en cours (verrou $VERROU_REP ; supprimez-le s'il reste d'une migration interrompue)." >&2
    exit 1
  fi
fi

HORODATAGE="$(date +%Y%m%d-%H%M%S)-$$"
SQL="migrations-prod/migration-$HORODATAGE.sql"
SQL_TEMP="$SQL.tmp"
PRE="migrations-prod/migration-$HORODATAGE.preparation.sql"
DOUBLONS="migrations-prod/migration-$HORODATAGE.doublons.json"
TRANSACTION="migrations-prod/migration-$HORODATAGE.transaction.sql"
trap 'rm -f "$SQL_TEMP" "$TRANSACTION.tmp"; [ -n "$VERROU_REP" ] && rmdir "$VERROU_REP" 2>/dev/null; true' EXIT

finaliser() {
  echo "== Finalisation : fusion des doublons de conversion, rôles des comptes sans rôle"
  npx ts-node --transpile-only scripts/migration/apres.ts "${1:-}"
}

echo "== 1/7 Génération du SQL à appliquer (base réelle -> schéma du code)"
npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script > "$SQL_TEMP"
if ! grep -qvE '^[[:space:]]*(--.*)?$' "$SQL_TEMP"; then
  echo "Le schéma de la base est déjà à jour : rien à appliquer."; rm -f "$SQL_TEMP"
  if [ "$APERCU" != 1 ]; then finaliser; fi
  exit 0
fi
mv "$SQL_TEMP" "$SQL"
echo "SQL enregistré dans $SQL :"
echo "------------------------------------------------------------"
cat "$SQL"
echo "------------------------------------------------------------"

echo "== 2/7 Contrôle préliminaire des opérations destructives"
DESTRUCTEUR=$(grep -inE '^[[:space:]]*(DROP[[:space:]]+(TABLE|COLUMN|TYPE|SCHEMA|DATABASE)|TRUNCATE([[:space:]]|;)|DELETE[[:space:]]+FROM)|^[[:space:]]*ALTER[[:space:]]+TABLE.*DROP[[:space:]]+COLUMN' "$SQL" || true)
if [ -n "$DESTRUCTEUR" ]; then
  echo "REFUS : le contrôle a détecté des opérations potentiellement destructives :" >&2
  echo "$DESTRUCTEUR" >&2
  echo "Rien n'a été modifié. Examiner $SQL et traiter ces changements explicitement." >&2
  exit 2
fi
A_RELIRE=$(grep -inE 'ALTER[[:space:]]+COLUMN.*TYPE|SET[[:space:]]+NOT[[:space:]]+NULL|RENAME|DROP[[:space:]]+CONSTRAINT|ALTER[[:space:]]+TYPE' "$SQL" || true)
if [ -n "$A_RELIRE" ]; then
  echo "À relire attentivement (le contrôle textuel ne garantit pas l'absence de perte de données) :"
  echo "$A_RELIRE"
fi
echo "Aucune opération bloquée détectée. Ce contrôle textuel n'est pas une preuve d'innocuité."

echo "== 3/7 Préparation des données (doublons bloquant les nouvelles contraintes d'unicité)"
set +e
npx ts-node --transpile-only scripts/migration/preparer.ts "$SQL" "$PRE" "$DOUBLONS"
CODE=$?
set -e
if [ "$CODE" = 2 ]; then
  echo "Rien n'a été modifié. Traitez les doublons signalés ci-dessus, puis relancez." >&2
  exit 2
elif [ "$CODE" != 0 ]; then
  echo "La préparation a échoué (code $CODE) : rien n'a été modifié." >&2
  exit "$CODE"
fi
if [ -s "$PRE" ]; then
  echo "Préparation ajoutée en tête de transaction ($PRE) :"
  cat "$PRE"
fi

if [ "$APERCU" = 1 ]; then echo "Mode aperçu : arrêt avant toute modification."; exit 0; fi

if [ "$SANS_SAUVEGARDE" != 1 ]; then
  : "${DATA_ENCRYPTION_KEY:?DATA_ENCRYPTION_KEY est requise pour créer une sauvegarde chiffrée.}"
  if ! [[ "$DATA_ENCRYPTION_KEY" =~ ^[0-9a-fA-F]{64}$ ]]; then
    echo "DATA_ENCRYPTION_KEY doit contenir exactement 64 caractères hexadécimaux." >&2
    exit 1
  fi
fi

echo "== Génération du client Prisma"
npx prisma generate

echo "== 4/7 Sauvegarde"
if [ "$SANS_SAUVEGARDE" = 1 ]; then
  echo "Sauvegarde ignorée (--sans-sauvegarde)."
else
  BACKUP_ENCRYPT=true npm run db:backup
fi

if [ "$OUI" != 1 ]; then
  read -r -p "== 5/7 Confirmez que l'application est arrêtée et tapez MIGRER pour appliquer en production : " REPONSE
  [ "$REPONSE" = "MIGRER" ] || { echo "Annulé, rien n'a été modifié."; exit 1; }
fi

echo "== 6/7 Application (transaction unique : préparation + schéma)"
{ echo "BEGIN;"; cat "$PRE"; cat "$SQL"; echo "COMMIT;"; } > "$TRANSACTION.tmp"
mv "$TRANSACTION.tmp" "$TRANSACTION"
npx prisma db execute --url "$DATABASE_URL" --file "$TRANSACTION"

echo "== 7/7 Vérification : la base doit maintenant correspondre au schéma"
set +e
npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code > /dev/null
CODE=$?
set -e
if [ "$CODE" != 0 ]; then
  echo "La transaction est appliquée, mais la vérification a échoué (code $CODE)." >&2
  echo "Ne redémarrez pas l'application avant d'avoir diagnostiqué l'écart avec le schéma." >&2
  exit 3
fi
echo "Schéma appliqué et conforme."
finaliser   # relit tous les migrations-prod/*.doublons.json, dont celui de ce passage
echo "Migration terminée. Redémarrez l'application : elle complète seule les données au démarrage. Consultez docs/MISE_EN_PRODUCTION.md."
