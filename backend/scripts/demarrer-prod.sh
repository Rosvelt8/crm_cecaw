#!/usr/bin/env bash
# Démarrage de production : met la base au niveau du code, puis lance l'application.
#
# À chaque démarrage (déploiement, redémarrage) :
#   1. Migration automatique du schéma par scripts/migrer-prod.sh --oui : SQL calculé sur la base
#      réelle, suppressions refusées, doublons bloquants pris en charge, sauvegarde chiffrée,
#      application en une transaction, vérification, fusion des doublons et rôles des comptes sans
#      rôle. Si la base est déjà à jour, rien n'est appliqué.
#   2. Contrôle final : si la base ne correspond pas au schéma du code, l'application NE démarre
#      PAS (message explicite), au lieu d'échouer écran par écran sur des colonnes manquantes.
#   3. Lancement de l'application.
#
# Variables : DATABASE_URL (obligatoire), DATA_ENCRYPTION_KEY (obligatoire pour la sauvegarde
# préalable à une migration), MIGRATION_AUTO=false pour désactiver l'étape 1 (le contrôle de
# l'étape 2 reste actif).
set -euo pipefail
cd "$(dirname "$0")/.."
# Variables de backend/.env (pm2 ne les transmet pas aux scripts).
. scripts/charger-env.sh

: "${DATABASE_URL:?DATABASE_URL est requise}"

if [ "${MIGRATION_AUTO:-true}" != "false" ]; then
  echo "[demarrage] Mise à niveau automatique de la base…"
  if ! bash scripts/migrer-prod.sh --oui; then
    echo "[demarrage] ÉCHEC de la mise à niveau de la base : l'application n'est pas démarrée." >&2
    echo "[demarrage] Rien n'a été appliqué si l'échec précède l'étape 6. Détail ci-dessus ; fichiers dans migrations-prod/." >&2
    exit 1
  fi
else
  echo "[demarrage] Migration automatique désactivée (MIGRATION_AUTO=false)."
fi

echo "[demarrage] Contrôle de conformité de la base…"
set +e
npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code > /dev/null 2>&1
CODE=$?
set -e
if [ "$CODE" = 2 ]; then
  echo "[demarrage] La base ne correspond pas à cette version de l'application (colonnes ou tables manquantes)." >&2
  echo "[demarrage] Lancez : bash scripts/migrer-prod.sh   (voir docs/MISE_EN_PRODUCTION.md). Démarrage annulé." >&2
  exit 1
elif [ "$CODE" != 0 ]; then
  echo "[demarrage] Impossible de vérifier la base (code $CODE) : vérifiez DATABASE_URL. Démarrage annulé." >&2
  exit 1
fi

echo "[demarrage] Base conforme. Lancement de l'application."
exec node dist/server.js
