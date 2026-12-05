# Secrets and personal data

What secret values the platform holds, where each one is used, what happens if it leaks, how to rotate it,
and which personal data is kept or kept out of logs. It lists names only; no value belongs in this repository
(`.env` files are git-ignored; `.env.example` holds placeholders).

## Secrets inventory

| Secret | Used by | If it leaks | Rotate by |
|---|---|---|---|
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | api: signing and checking sessions | anyone can mint a session for any account | set new values and restart the api; every shopper is signed out once |
| `OTP_PEPPER` | api: hashing one-time codes | stored code hashes become guessable | change and restart; codes issued before the change stop working (they last minutes) |
| `PAYSTACK_SECRET_KEY` | api: payment calls and the webhook signature check | charges and refunds can be forged | roll the key in the Paystack dashboard, update, restart api and events; webhooks signed with the old key fail until then |
| `BREVO_API_KEY` | api and events: email | email can be sent as the platform | revoke and recreate in Brevo, update, restart |
| `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | api: image uploads | uploads and deletes on the account | regenerate in Cloudinary, update, restart |
| `GOOGLE_CLIENT_SECRET` | api: Google sign-in | sign-in requests as the app | reset in the Google console, update, restart |
| `VAPID_PRIVATE_KEY` (with the public key) | api: web push | push can be sent to subscribers | new key pair; subscribers must subscribe again, so rotate only on a leak |
| `ADMIN_SETUP_SECRET` | api: creating the first admin | an attacker could create an admin while none exists | remove it once the first admin exists; set a new one only to run setup again |
| `DATABASE_URL`, `REDIS_URL`, `RABBITMQ_URL` | every program | direct access to data and messages | change the password in the service, update, restart every program |
| `TEMPORAL_API_KEY` (or the local server's namespace) | workflows | workflows can be started and read | **rotate now** (listed as yours-not-mine; the key was shared earlier); create a new key, update, restart workflows |
| `SENTRY_DSN` | api, web | error reports can be forged (low impact) | regenerate in Sentry |
| `GRAFANA_ADMIN_PASSWORD` | local Grafana | dashboards (local only) | change in `.env`, recreate the container |

Rules: a secret is read from the environment only (`ConfigService`), never logged, never put in a URL or an
event payload, and never committed. A leaked secret is rotated first and investigated second. After any
rotation run `npm run smoke` and the release checklist in [Release and recovery](runbooks/release-and-recovery.md).

## Personal data and logs

Kept on purpose (and governed by [Data retention](data-retention-policy.md)): name, email, phone, saved
addresses, order history with the shipping address, payment references (never card numbers; Paystack holds those),
push subscriptions and the audit trail ([Audit trail](audit-trail.md), which redacts before storing).

Kept out of logs. Request logs remove these before writing (`apps/api/src/config/logger.config.ts`, tested in
`logger.config.spec.ts`):

- credentials and tokens: the `authorization`, `cookie`, CSRF and one-time-code headers; `password`,
  `currentPassword`, `newPassword`, `refreshToken`, `accessToken`, `idToken`, `otp`, `code`, `token`, card number, cvv;
- personal data in a request body: `email`, `phone`, `phoneNumber`, `fullName`, `street`, `shippingAddress`,
  `shippingInformation`.

Dead-letter and outbox failure records carry ids, the event type and a redacted error, never the payload
(see [Dead letters](runbooks/dead-letters.md)). Audit entries pass through `redactForAudit`.

## Review checklist (each release)

1. `git log -p --since=<last release> -- .env.example` shows only placeholders.
2. A grep of the new code for `logger.*(email|phone|address|token)` finds no personal value being logged;
   log ids, not values.
3. New request-body fields that hold personal data are added to the redaction list and its test.
4. A new secret is added to the table above in the same change that reads it.
