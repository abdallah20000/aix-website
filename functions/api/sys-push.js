// Cloudflare Pages Function (only used if the site is moved to Cloudflare Pages). Logic lives in lib/sys-push-core.mjs.
import { handleSysPush } from '../../lib/sys-push-core.mjs';

export async function onRequest({ request, env }) {
  return handleSysPush(request, env);
}
