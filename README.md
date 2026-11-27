# AIX website

Public site (index.html) and team tools behind Team Login:

- crm.html: login + CRM (leads, follow-ups)
- inventory.html: stock-take and stock moves
- installs.html: installations, parts taken from stock, before/after photos
- home.html: customer login (email + password) and smart-home dashboard. Each account is linked to the customer's Home Assistant (URL + long-lived token, saved on the account); Tuya devices come in through Home Assistant's Tuya integration. Buttons, readings with 24h charts, typed and voice commands (Arabic).

Data lives in Supabase; access is by role in the team_members table.

Pushes to main deploy automatically to aixegypt.com via Netlify.

## Company system (not live yet)

`system/` is the internal "company system" PWA (served at aixegypt.com/system/). Push notifications are sent by `netlify/functions/sys-push.mjs` (shared logic in `lib/sys-push-core.mjs`; `functions/api/sys-push.js` is a Cloudflare Pages twin for a possible move). It needs the env vars VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT and SYS_PUSH_SECRET in Netlify.
`supabase/migrations/114_*` and `115_*` define its database; they have NOT been run, and no env vars or VAPID keys have been set yet.
