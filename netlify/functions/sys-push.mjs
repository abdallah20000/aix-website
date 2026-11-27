// Netlify Function: https://aixegypt.com/.netlify/functions/sys-push (POST). Logic lives in lib/sys-push-core.mjs.
import { handleSysPush } from '../../lib/sys-push-core.mjs';

export default async (req, context) => {
  const names = ['SYS_PUSH_SECRET', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'];
  const env = {};
  for (const n of names) {
    env[n] = (typeof Netlify !== 'undefined' && Netlify.env && Netlify.env.get(n)) || process.env[n];
  }
  return handleSysPush(req, env);
};
