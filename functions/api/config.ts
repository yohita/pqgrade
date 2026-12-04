// Public, non-secret client config.
interface Env {
  TURNSTILE_SITEKEY?: string;
}

export const onRequestGet: PagesFunction<Env> = ({ env }) =>
  new Response(JSON.stringify({ turnstileSiteKey: env.TURNSTILE_SITEKEY || null }), {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=300" },
  });
