// Query-string serializer for generated requests (orval's paramsSerializer).
// undefined and null are omitted, so an optional filter that is not set never reaches the URL.

type Param = string | number | boolean | bigint | Date | null | undefined;

export function serializeParams(params?: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    for (const item of Array.isArray(value) ? value : [value]) {
      const v = item as Param;
      if (v === undefined || v === null) continue;
      search.append(key, v instanceof Date ? v.toISOString() : String(v));
    }
  }
  return search.toString();
}
