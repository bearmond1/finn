import createClient from "openapi-fetch";
import type { paths } from "./schema";

export type { paths } from "./schema";

export function createFinnClient(baseUrl: string, token?: string) {
  return createClient<paths>({
    baseUrl,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}
