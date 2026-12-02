import {
  AskV2Request,
  AskV2Response,
  type AskV2Request as AskV2RequestData,
  type AskV2Response as AskV2ResponseData,
} from "@office/shared";
import { getAuthToken } from "../auth/session.js";
import { ApiError } from "./http.js";

/**
 * V2 ask data layer (Phase 2 slice): opt-in via `VITE_API=http` and
 * `V2_ENABLED` on the server. The mock throws `v2_disabled` so the panel
 * falls back to the legacy mock (the offline demo keeps working).
 * The http client posts to `/ask/v2` (503 when the server flag is off).
 * `OfficeApi` (legacy) is untouched.
 */
export interface OfficeApiV2 {
  askV2(input: AskV2RequestData): Promise<AskV2ResponseData>;
}

export class MockOfficeApiV2 implements OfficeApiV2 {
  async askV2(input: AskV2RequestData): Promise<AskV2ResponseData> {
    AskV2Request.parse(input);
    // The mock has no memory/retrieval depth; report disabled so the
    // panel uses the legacy demo answer instead of a fake abstention.
    throw new ApiError(503, "v2_disabled", "V2 ask is disabled (mock API)");
  }
}

export interface HttpApiV2Options {
  baseUrl?: string;
  getToken?: () => Promise<string | null>;
}

export function createHttpApiV2(options: HttpApiV2Options = {}): OfficeApiV2 {
  const raw = options.baseUrl ?? import.meta.env.VITE_SERVER_URL?.trim();
  const baseUrl = raw ? raw : "http://localhost:2567";
  const getToken = options.getToken ?? getAuthToken;

  async function request(path: string, init: { method: string; body?: unknown }): Promise<unknown> {
    const token = await getToken();
    const headers: Record<string, string> = {};
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
    let payload: string | undefined;
    if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(init.body);
    }
    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        method: init.method,
        headers,
        body: payload,
      });
    } catch {
      throw new ApiError(0, "network", "could not reach the server");
    }
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response.ok) {
      const envelope = body as { error?: unknown; message?: unknown } | null;
      throw new ApiError(
        response.status,
        typeof envelope?.error === "string" ? envelope.error : `http_${response.status}`,
        typeof envelope?.message === "string" ? envelope.message : `request failed (${response.status})`,
      );
    }
    return body;
  }

  return {
    askV2: async (input: AskV2RequestData) =>
      AskV2Response.parse(await request("/ask/v2", { method: "POST", body: AskV2Request.parse(input) })),
  };
}

export function createMockApiV2(): OfficeApiV2 {
  return new MockOfficeApiV2();
}

export const askV2Api: OfficeApiV2 =
  import.meta.env.VITE_API === "http" ? createHttpApiV2() : createMockApiV2();
