# AIX website

Public site (index.html) and team tools behind Team Login:

- crm.html: login + CRM (leads, follow-ups)
- inventory.html: stock-take and stock moves
- installs.html: installations, parts taken from stock, before/after photos
- home.html: customer login (email + password) and smart-home dashboard. Each account is linked to the customer's Home Assistant (URL + long-lived token, saved on the account); Tuya devices come in through Home Assistant's Tuya integration. Buttons, readings with 24h charts, typed and voice commands (Arabic).

- system/: the company system (PWA at /system): a dashboard, tasks, clients and quotations, sales and collections, purchases and suppliers,
  stock, installations, products and prices. It reads and writes only through the sys_* functions in supabase/migrations
  (114 to 125, run by hand in the Supabase SQL editor, in order); access is by sys_permissions, set from its admin screen.
  (114 to 121, run by hand in the Supabase SQL editor, in order); access is by sys_permissions, set from its admin screen.

- Connection: on aixegypt.com / *.pages.dev the system talks to Supabase through our own proxy, `functions/api/sb/[[path]].js` (`/api/sb/*`),
  so office Wi-Fi that blocks supabase.co does not matter. system/net.js builds the client (same session key, so nobody is logged out),
  retries failed requests (0.6s, 1.5s, 4s), and shows a «النت فصل» strip. Connection errors are logged to `sys_client_errors`:
  run `supabase/migrations/131_sys_client_errors.sql` by hand in the Supabase SQL editor (the app works without it).

Data lives in Supabase; access is by role in the team_members table.

Pushes to main deploy automatically to aixegypt.com via Netlify.
