import type {ActionFunctionArgs, LoaderFunctionArgs} from "react-router";
import {ingestCheckoutBlocked, pruneExpiredDedupe} from "../domain/flow-trigger.server";

/**
 * Public, rate-limited ingest for the checkout-blocked web pixel.
 * Requests must be HMAC-signed with the per-shop ingest token. No buyer PII
 * is accepted into Flow; unmatched or non-rule alerts are ignored.
 *
 * OPTIONS is handled in the loader: React Router sends GET/HEAD/OPTIONS to
 * the loader, not the action. A 405 on the preflight (even with CORS headers)
 * is rejected by the browser, so the pixel POST never runs.
 */
export const loader = async ({request}: LoaderFunctionArgs) => {
  if (request.method === "OPTIONS") {
    return new Response(null, {status: 204, headers: corsHeaders()});
  }
  return jsonWithCors({error: "method_not_allowed"}, 405);
};

export const action = async ({request}: ActionFunctionArgs) => {
  if (request.method === "OPTIONS") {
    return new Response(null, {status: 204, headers: corsHeaders()});
  }
  if (request.method !== "POST") {
    return jsonWithCors({error: "method_not_allowed"}, 405);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonWithCors({error: "invalid"}, 400);
  }

  const result = await ingestCheckoutBlocked({
    body,
    signatureHex: request.headers.get("x-wcr-signature"),
  });

  if (result.reason === "forwarded") {
    void pruneExpiredDedupe();
  }

  if (result.status === 204) {
    return new Response(null, {status: 204, headers: corsHeaders()});
  }
  if (result.status === 401) {
    return jsonWithCors({error: "unauthorized"}, 401);
  }
  if (result.status === 429) {
    return jsonWithCors({error: "rate_limited"}, 429, {"Retry-After": "60"});
  }
  if (result.status === 400) {
    return jsonWithCors({error: "invalid"}, 400);
  }
  return jsonWithCors({ok: true, status: result.reason}, 200);
};

function corsHeaders(extra?: Record<string, string>): HeadersInit {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, x-wcr-signature, x-wcr-timestamp",
    "Access-Control-Max-Age": "86400",
    ...extra,
  };
}

function jsonWithCors(body: unknown, status: number, extra?: Record<string, string>) {
  return Response.json(body, {status, headers: corsHeaders(extra)});
}
