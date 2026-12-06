#!/usr/bin/env bash
# Déploiement de CECAW CRM sur le serveur (pm2), depuis la racine du dépôt :
#
#   bash deployer.sh               récupère le code, construit, met la base à niveau, redémarre
#   bash deployer.sh --sans-pull   même chose sans git pull (code déjà à jour)
#
# Étapes :
#   1. git pull (avance rapide uniquement : jamais de fusion silencieuse sur le serveur)
#   2. Backend : installation des dépendances (outils de migration compris) et compilation
#   3. Frontend : installation des dépendances et construction Next.js
#   4. Base de données : backend arrêté, migration sûre (scripts/migrer-prod.sh --oui : suppressions
#      refusées, doublons gérés, sauvegarde chiffrée, une transaction, vérification, fusions, rôles)
#   5. Redémarrage du backend et du frontend, puis contrôle que l'API répond
#
# Tout échec arrête le déploiement à l'étape en cours. Si la construction échoue, les applications
# en service ne sont pas touchées. Si la migration échoue, le backend reste arrêté et rien n'a été
# appliqué à la base (sauf échec après l'étape 6 de la migration, voir son journal).
#
# Variables : PM2 (commande pm2, défaut « sudo pm2 »), BACKEND_PM2 (défaut cecaw-backend),
# FRONTEND_PM2 (défaut cecaw-frontend), API_URL (défaut http://localhost:4000/api/v1).
set -euo pipefail
cd "$(dirname "$0")"

PULL=1
for a in "$@"; do
  case "$a" in
    --sans-pull) PULL=0 ;;
    *) echo "Option inconnue : $a" >&2; exit 1 ;;
  esac
done

PM2="${PM2:-sudo pm2}"
BACKEND_PM2="${BACKEND_PM2:-cecaw-backend}"
FRONTEND_PM2="${FRONTEND_PM2:-cecaw-frontend}"
API_URL="${API_URL:-http://localhost:4000/api/v1}"

etape() { printf '\n== %s\n' "$*"; }

if [ "$PULL" = 1 ]; then
  etape "1/5 Récupération du code"
  git pull --ff-only
else
  etape "1/5 Récupération du code : ignorée (--sans-pull)"
fi
git log -1 --format='Version : %h — %s (%cd)' --date=short

etape "2/5 Backend : dépendances et compilation"
( cd backend && npm ci --include=dev && npm run build )

etape "3/5 Frontend : dépendances et construction"
( cd frontend && npm ci --include=dev && npm run build )

etape "4/5 Base de données : mise à niveau (backend arrêté)"
$PM2 stop "$BACKEND_PM2" || true
if ! ( cd backend && bash scripts/migrer-prod.sh --oui ); then
  echo "ÉCHEC de la mise à niveau de la base : le backend reste arrêté. Voir le journal ci-dessus." >&2
  exit 1
fi

etape "5/5 Redémarrage"
$PM2 restart "$BACKEND_PM2" --update-env
$PM2 restart "$FRONTEND_PM2" --update-env

printf 'Attente de l API'
for _ in $(seq 1 60); do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' "$API_URL/auth/me" || true)
  # 401 = API en service (requête sans jeton) ; tout code HTTP autre que 000/5xx convient.
  if [ -n "$CODE" ] && [ "$CODE" != "000" ] && [ "${CODE:0:1}" != "5" ]; then
    printf ' : en service (HTTP %s).\n' "$CODE"
    $PM2 status
    echo "Déploiement terminé."
    exit 0
  fi
  printf '.'; sleep 2
done
printf '\n'
echo "L'API ne répond pas après 2 minutes. Journal : $PM2 logs $BACKEND_PM2 --lines 80" >&2
exit 1
