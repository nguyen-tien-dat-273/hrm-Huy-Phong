// Hàm dùng chung cho các handler API (tên bắt đầu bằng _ nên không thành route).

type Headers = Record<string, string | string[] | undefined>;

/** Lấy token từ header `Authorization: Bearer ...`; không có thì null. */
export function readBearer(request: { headers: Headers }): string | null {
  const raw = request.headers.authorization;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value?.startsWith('Bearer ') ? value.slice(7).trim() : null;
}

/** Thân request có thể đã là object hoặc còn là chuỗi JSON; sai khuôn thì trả {}. */
export function parseBody(body: unknown): Record<string, unknown> {
  if (body && typeof body === 'object') return body as Record<string, unknown>;
  if (typeof body === 'string') {
    try { return JSON.parse(body) as Record<string, unknown>; } catch { return {}; }
  }
  return {};
}
