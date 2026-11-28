import "server-only";
import type { z } from "zod";
import type { ApiError, ApiErrorCode } from "@/lib/laundry/types";
import { UpstreamError } from "./smartthings";

const BASE_HEADERS = {
  "Cache-Control": "no-store, private",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
};

export function json<T>(data: T, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(data, { status, headers: { ...BASE_HEADERS, ...headers } });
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
 * Reads a JSON body of at most `maxLength` characters and parses it with `schema`.
 * Returns null for anything too long, not JSON, or the wrong shape.
 */
export async function readJsonBody<S extends z.ZodType>(request: Request, schema: S, maxLength = 4096): Promise<z.infer<S> | null> {
  try {
    const text = await request.text();

    if (text.length > maxLength) return null;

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
