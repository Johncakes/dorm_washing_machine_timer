import "server-only";
import { createHash } from "node:crypto";
import type { z } from "zod";
import type { ApiError, ApiErrorCode } from "@/lib/laundry/types";
import { UpstreamError } from "./smartthings";

const baseHeaders = (cacheControl: string) => ({
  "Cache-Control": cacheControl,
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
});

export function json<T>(data: T, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(data, { status, headers: { ...baseHeaders("no-store, private"), ...headers } });
}

/** A strong ETag for the hash of `text`, quoted as HTTP requires. */
export function etagOf(text: string): string {
  return `"${createHash("sha1").update(text).digest("base64url")}"`;
}

/**
 * A tag from `If-None-Match` without what differs from ours but not in meaning: a `W/`
 * prefix (GET revalidation compares weakly anyway), and the `-zstd` or `-gzip` suffix
 * Caddy's `encode` appends to an ETag when it compresses the body.
 */
function bareTag(tag: string): string {
  return tag
    .trim()
    .replace(/^W\//, "")
    .replace(/-(zstd|gzip)"$/, '"');
}

/** True when the request's `If-None-Match` is `*` or lists `etag`. */
export function matchesEtag(request: Request, etag: string): boolean {
  const header = request.headers.get("if-none-match");

  if (!header) return false;

  return header.trim() === "*" || header.split(",").some((tag) => bareTag(tag) === etag);
}

/**
 * Serves already-serialized JSON that can be revalidated: `no-cache` makes the browser ask
 * every time (`private` keeps shared caches out), and a matching `If-None-Match` gets a
 * bodyless 304 with the same headers instead of the body.
 */
export function revalidatedJson(request: Request, text: string, etag: string): Response {
  const headers = { ...baseHeaders("no-cache, private"), ETag: etag };

  if (matchesEtag(request, etag)) return new Response(null, { status: 304, headers });

  return new Response(text, { status: 200, headers: { ...headers, "Content-Type": "application/json" } });
}

export function apiError(
  code: ApiErrorCode,
  message: string,
  status: number,
  extra: { retryAfter?: number; headers?: Record<string, string> } = {},
): Response {
  const body: ApiError = { code, message, ...(extra.retryAfter !== undefined && { retryAfter: extra.retryAfter }) };

  return json(body, status, extra.headers);
}

/**
 * The body as text, or null once it passes `maxBytes`. Stops reading there, so a huge
 * body is never held in memory, and refuses at once one that declares it is too big.
 */
async function readLimitedText(request: Request, maxBytes: number): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) return null;

  if (!request.body) return "";

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) break;

    size += value.byteLength;

    if (size > maxBytes) {
      await reader.cancel();

      return null;
    }

    chunks.push(value);
  }

  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Reads a JSON body of at most `maxLength` characters and parses it with `schema`.
 * Returns null for anything too long, not JSON, or the wrong shape.
 */
export async function readJsonBody<S extends z.ZodType>(request: Request, schema: S, maxLength = 4096): Promise<z.infer<S> | null> {
  try {
    // A UTF-8 character takes at most 4 bytes, so this byte cap never cuts off an allowed body.
    const text = await readLimitedText(request, maxLength * 4);

    if (text === null || text.length > maxLength) return null;

    const body = schema.safeParse(JSON.parse(text));

    return body.success ? body.data : null;
  } catch {
    return null;
  }
}

/** Maps a failed SmartThings read to a safe, user-facing Korean error. Never echoes upstream bodies. */
export function upstreamErrorResponse(error: UpstreamError): Response {
  const status = error.status;

  switch (status) {
    case 401:
      return apiError("TOKEN_EXPIRED", "토큰이 만료되었거나 유효하지 않아요. 새 토큰으로 다시 연결해 주세요.", 401);
    case 403:
      return apiError("PERMISSION", "기기를 조회할 권한이 없어요. 같은 삼성 계정과 디바이스 보기 권한을 확인해 주세요.", 403);
    case 404:
      return apiError(
        "DEVICE_NOT_FOUND",
        "이 삼성 계정에서 세탁기·건조기를 찾지 못했어요. 기기가 등록된 계정으로 토큰을 만들었는지 확인해 주세요.",
        404,
      );
    case 402:
      return apiError("PLAN_REQUIRED", "삼성에서 API 이용 조건 또는 사용량 확인을 요청했어요. 자동 조회를 중지했습니다.", 402);
    case 429: {
      const retryAfter = error.retryAfter;

      return apiError("RATE_LIMIT", "조회 요청이 잠시 제한됐어요. 잠시 후 다시 확인합니다.", 429, {
        retryAfter,
        headers: { "Retry-After": String(retryAfter) },
      });
    }

    default:
      return apiError("UPSTREAM_UNAVAILABLE", "삼성에서 최신 상태를 받지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.", 503, {
        retryAfter: 30,
      });
  }
}
