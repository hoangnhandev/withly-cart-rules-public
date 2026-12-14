# Deployment

Production for **Withly Cart Rules** (Partner organization **Withly**) is the Dokku app on the Contabo VPS. The committed Shopify configuration is `shopify.app.toml`. There is no staging environment.

## Production

| | |
|---|---|
| Platform | Dokku on Contabo VPS |
| URL | `https://withly-cart-rules.withly.org` |
| Dokku app | `withly-cart-rules` |
| Shopify config | `shopify.app.toml` |
| Client ID | `abae854572a905c71b32e09d1d06ede9` |
| OAuth callback | `https://withly-cart-rules.withly.org/auth/callback` |
| Database | Linked Dokku PostgreSQL service `wholesale-cart-rules-db` |
| TLS | Let's Encrypt. HTTP redirects to HTTPS. |
| App version | `withly-cart-rules-2` was released with this application URL, OAuth callback, webhooks, and both Function extensions. |

`automatically_update_urls_on_dev` is `false` in `shopify.app.toml`, so a development session cannot rewrite this host.

One web process serves the app. The image command is `npm run docker-start` (`prisma generate`, `prisma migrate deploy`, then `react-router-serve`). Webhook delivery is synchronous. `GET /api/healthcheck` runs `SELECT 1` and returns HTTP 200 when the database check passes, or 503 when it fails. The JSON body reports `status`, `timestamp`, `checks.database`, and `latencyMs`. It includes no connection string or token.

Admin API and webhooks are `2026-10`. Shopify Functions stay on `2026-01`. Node is `>=22.12`.

## Release

The web image and the Shopify app version are separate releases. Releasing the image updates the Node server. `shopify app deploy` updates the Partner app, including the Function extensions that run at checkout.

1. Build an image from the commit you are releasing:

   ```bash
   docker build --tag wholesale-cart-rules:production-<sha> .
   ```

2. Transfer it and release it on Dokku:

   ```bash
   docker save wholesale-cart-rules:production-<sha> | ssh contabo_withly_vn \
     'docker load && dokku git:from-image withly-cart-rules wholesale-cart-rules:production-<sha>'
   ```

3. Confirm the process is healthy:

   ```bash
   curl -fsS https://withly-cart-rules.withly.org/api/healthcheck
   ssh contabo_withly_vn 'dokku ps:report withly-cart-rules'
   ```

   A healthy response is HTTP 200 with `"status":"ok"` and `"checks":{"database":"ok"}`.

4. Release the Shopify app configuration and extensions from the same commit:

   ```bash
   shopify app deploy --config shopify.app.toml --allow-updates
   ```

   `npm run deploy` runs that command. It updates the Partner app and does not start the Node server. Run it when checkout validation or tier-discount behavior changes, including when the web image stayed the same.

## Runtime configuration

The Dokku app `withly-cart-rules` is linked to the PostgreSQL service `wholesale-cart-rules-db`. `DATABASE_URL` on that app must point at this service. `dokku postgres:link` sets `DOKKU_POSTGRES_*_URL` when `DATABASE_URL` already exists, so after linking confirm `DATABASE_URL` and set it to the service URL if it still points elsewhere. Set the other variables on the Dokku app. Keep their values out of source control and out of the image.

| Variable | Required | Value |
|---|---|---|
| `SHOPIFY_API_KEY` | yes | `abae854572a905c71b32e09d1d06ede9` |
| `SHOPIFY_API_SECRET` | yes | Partner client secret for that app |
| `SCOPES` | yes | `read_products,read_validations,write_validations,write_discounts` |
| `SHOPIFY_APP_URL` | yes | `https://withly-cart-rules.withly.org` |
| `NODE_ENV` | yes | `production` |
| `PORT` | yes | `3000` |
| `DATABASE_URL` | yes | URL of the linked service `wholesale-cart-rules-db` |
| `PUBLIC_SUPPORT_EMAIL` | no | Defaults to `support@withly.org` |
| `CRISP_WEBSITE_ID` | no | Crisp Website ID shared with the other Withly apps. When unset, the embedded admin does not load the chat bubble. |

`SCOPES` matches the scopes in `shopify.app.toml`.

`CRISP_WEBSITE_ID` is optional. Set it on the Dokku app `withly-cart-rules` to the same Crisp Website ID used by the other Withly apps, including Withly Profit and Withly Inbox. Those apps share one Crisp inbox. This app tags each chat with the shop domain and the app name Withly Cart Rules.

```bash
dokku config:set withly-cart-rules CRISP_WEBSITE_ID=<same-website-id-as-other-withly-apps>
```

Leave the variable unset to run without the chat bubble.

## Rollback

Release a previous image tag with the same `dokku git:from-image` command, then repeat the healthcheck and `dokku ps:report withly-cart-rules`. Database migrations are forward-only. Confirm the previous image still matches the migrated schema before rolling the application image back.

An image rollback leaves the current Shopify app version in place. Restore the previous Function release from the Partner Dashboard when the extension release needs to move with the image.

## Local development

Link a separate development app with `--config dev`. That flag writes `shopify.app.dev.toml` and leaves the production file unchanged.

```bash
shopify app config link --config dev
shopify app dev --config dev
```

`npm run config:link` and `npm run dev` pass `--config dev`. `shopify.app.dev.toml` is gitignored. Put `SHOPIFY_API_SECRET` in the local environment or in `.env`. The dev config and `.env` stay uncommitted.

## Image contents

`.dockerignore` excludes `.env`, `.env.*` (except `.env.example`), `.git`, `.shopify`, SQLite files, `plans/`, `docs/`, coverage, and function `dist/`. The Dockerfile copies package manifests before `npm ci`. Rotate credentials that were ever copied into a published image.
