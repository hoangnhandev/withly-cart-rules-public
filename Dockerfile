# Multi-stage image matching the other Withly apps.
# Node 22 is required by this app's engines field (Shopify CLI, Prisma, React Router 7).
FROM node:22-alpine AS build
RUN apk add --no-cache openssl

WORKDIR /app

COPY package.json package-lock.json ./
COPY extensions/tier-discount/package.json extensions/tier-discount/package.json
COPY extensions/cart-checkout-validation/package.json extensions/cart-checkout-validation/package.json
COPY extensions/product-rules-block/package.json extensions/product-rules-block/package.json
COPY extensions/product-rules-action/package.json extensions/product-rules-action/package.json
COPY extensions/checkout-cart-line-rules/package.json extensions/checkout-cart-line-rules/package.json

RUN npm ci

COPY . .

RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
RUN apk add --no-cache openssl

WORKDIR /app

COPY package.json package-lock.json ./
COPY extensions/cart-checkout-validation/package.json extensions/cart-checkout-validation/package.json
COPY extensions/tier-discount/package.json extensions/tier-discount/package.json
COPY extensions/product-rules-block/package.json extensions/product-rules-block/package.json
COPY extensions/product-rules-action/package.json extensions/product-rules-action/package.json
COPY extensions/checkout-cart-line-rules/package.json extensions/checkout-cart-line-rules/package.json
RUN npm ci && npm cache clean --force

COPY . .

RUN npx prisma generate
RUN npm run build

FROM node:22-alpine AS runner
RUN apk add --no-cache openssl

WORKDIR /app
# Run as the image's unprivileged `node` user (uid 1000), not root. /app and
# everything copied into it is owned by node so `prisma generate` (run by
# `npm run setup` on start) can write node_modules/.prisma.
RUN chown node:node /app
USER node

ENV NODE_ENV=production

COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node extensions/cart-checkout-validation/package.json extensions/cart-checkout-validation/package.json
COPY --chown=node:node extensions/tier-discount/package.json extensions/tier-discount/package.json
RUN npm ci --omit=dev && npm cache clean --force

EXPOSE 3000
COPY --chown=node:node --from=build /app/package.json ./
COPY --chown=node:node --from=build /app/build ./build
COPY --chown=node:node --from=build /app/node_modules ./node_modules
COPY --chown=node:node --from=build /app/prisma ./prisma

CMD ["npm", "run", "docker-start"]
