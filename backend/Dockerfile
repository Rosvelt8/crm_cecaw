FROM node:20-alpine AS base
WORKDIR /app
RUN apk add --no-cache openssl

FROM base AS deps
COPY package*.json ./
# Le postinstall génère le client Prisma : le schéma doit être présent avant npm install.
COPY prisma ./prisma
RUN npm install

FROM base AS development
COPY package*.json ./
COPY prisma ./prisma
RUN npm install
COPY . .
EXPOSE 4000
CMD ["npm", "run", "dev"]

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate
RUN npm run build

FROM base AS production
ENV NODE_ENV=production
# pg_dump : sauvegarde chiffrée avant chaque migration (flock est fourni par busybox).
RUN apk add --no-cache bash postgresql16-client
COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma
# Scripts de migration et sources qu'ils utilisent (fusion des doublons, rôles).
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/src ./src
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY package*.json ./
RUN npx prisma generate
EXPOSE 4000
# Met la base au niveau du code (migration sûre et automatique), puis démarre l'application.
CMD ["bash", "scripts/demarrer-prod.sh"]
