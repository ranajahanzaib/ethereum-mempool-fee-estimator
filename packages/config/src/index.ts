export const DEFAULT_API_URL = "http://127.0.0.1:8080";

export function resolveApiUrl(value?: string): string {
  return (value?.trim() || DEFAULT_API_URL).replace(/\/+$/, "");
}
