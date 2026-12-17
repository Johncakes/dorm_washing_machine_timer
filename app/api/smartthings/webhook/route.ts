import { confirmTarget, parseWebhook, verifyWebhook } from "@/lib/server/oauth";
import { applyWebhookEvents } from "@/lib/server/poller";

/** Webhook bodies are a few KB; Caddy refuses anything over 64 KB before it gets here. */
const MAX_BODY = 64 * 1024;

const ok = (body: Record<string, string | Record<string, string>> = {}) =>
  Response.json(body, { status: 200, headers: { "Cache-Control": "no-store" } });

/**
 * SmartThings POSTs here: once to confirm the URL (the admin presses "Confirm
 * Target URL" in the developer console), then with device events. Events must
 * carry Samsung's signature; anything else is refused.
 */
export async function POST(request: Request) {
  const body = await request.text();

  if (body.length > MAX_BODY) return new Response(null, { status: 413 });

  const message = parseWebhook(body);

  switch (message.type) {
    case "confirmation":
      // Only a smartthings.com link is ever opened, so an unsigned request can't make the server fetch anything else.
      return (await confirmTarget(message.confirmationUrl))
        ? ok({ targetUrl: new URL(request.url).pathname })
        : new Response(null, { status: 400 });
    case "ping":
      return ok({ pingData: { challenge: message.challenge } });
    case "events":
      if (!(await verifyWebhook(request, body))) return new Response(null, { status: 401 });

      applyWebhookEvents(message.installedAppId, message.events, message.removed);

      return ok();
    default:
      return ok();
  }
}
