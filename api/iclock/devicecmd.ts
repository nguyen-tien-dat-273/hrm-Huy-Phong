// ============================================================================
// Máy báo kết quả thực hiện lệnh — giao thức PUSH / ADMS của ZKTeco.
// ----------------------------------------------------------------------------
// HRM chưa gửi lệnh nào (xem getrequest.ts) nên đường này gần như không bao
// giờ được gọi. Vẫn phải có: firmware coi 404 ở bất kỳ đường nào trong bộ ba
// là server hỏng, và có bản sẽ ngừng đẩy luôn dữ liệu chấm công.
//
// Ghi lại thân request để sau này có bật điều khiển máy thì đã có sẵn dấu vết
// mà lần.
// ============================================================================

import { createClient } from '@supabase/supabase-js';

type ApiRequest = { method?: string; url?: string; body?: unknown; headers: Record<string, string | string[] | undefined> };
type ApiResponse = { status: (code: number) => ApiResponse; setHeader: (n: string, v: string) => void; send: (body: string) => void };

const allowedSerials = new Set(
  (process.env.ATTENDANCE_DEVICE_SERIALS || '').split(',').map((value) => value.trim()).filter(Boolean),
);

/** Sê-ri khai trong biến môi trường, hoặc máy đang bật đã khai trong HRM (cần service role key). */
async function isAllowed(serial: string): Promise<boolean> {
  if (allowedSerials.has(serial)) return true;
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return false;
  const { data, error } = await createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
    .rpc('touch_attendance_device_by_serial', { device_serial: serial });
  return !error && (data as { ok?: boolean } | null)?.ok === true;
}

export default async function handler(request: ApiRequest, response: ApiResponse) {
  const serial = new URL(request.url || '/', 'http://device.local').searchParams.get('SN')?.trim() || '';
  response.setHeader('Content-Type', 'text/plain; charset=utf-8');

  if (!serial || !(await isAllowed(serial))) {
    return response.status(403).send('ERROR: thiet bi chua dang ky');
  }

  const body = typeof request.body === 'string' ? request.body : Buffer.isBuffer(request.body) ? request.body.toString('utf8') : '';
  if (body.trim()) console.log(`[iclock] ${serial} báo kết quả lệnh: ${body.trim().slice(0, 500)}`);
  return response.status(200).send('OK');
}
