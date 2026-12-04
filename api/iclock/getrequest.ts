// ============================================================================
// Máy hỏi "có lệnh gì cho tôi không" — giao thức PUSH / ADMS của ZKTeco.
// ----------------------------------------------------------------------------
// Máy gọi đường dẫn này đều đặn theo chu kỳ `Delay` mà bước bắt tay trả về
// (xem cdata.ts). HRM hiện không điều khiển máy — không đồng bộ người dùng,
// không mở cửa, không đổi giờ — nên luôn trả "OK" nghĩa là không có việc gì.
//
// Vẫn phải có endpoint này. Thiếu nó máy nhận 404 liên tục, coi là server
// hỏng, và nhiều firmware sẽ NGỪNG đẩy cả dữ liệu chấm công.
//
// Sau này muốn điều khiển máy thì trả về chuỗi lệnh ở đây, ví dụ:
//   C:1:DATA UPDATE USERINFO PIN=123\tName=Nguyen Van A
//
// Mỗi lượt hỏi cũng là tín hiệu "máy còn sống": ghi `last_seen_at` để HRM phân
// biệt máy mất kết nối với máy chỉ là chưa ai chấm công. Việc ghi này làm theo
// kiểu cố gắng hết sức — lỗi thì chỉ cảnh báo, vẫn trả "OK" cho máy.
// ============================================================================

import { createClient } from '@supabase/supabase-js';

type ApiRequest = { method?: string; url?: string; headers: Record<string, string | string[] | undefined> };
type ApiResponse = { status: (code: number) => ApiResponse; setHeader: (n: string, v: string) => void; send: (body: string) => void };

const allowedSerials = new Set(
  (process.env.ATTENDANCE_DEVICE_SERIALS || '').split(',').map((value) => value.trim()).filter(Boolean),
);

const env = (...names: string[]) => names.map((name) => process.env[name]).find((value) => value && value.trim()) || '';

/**
 * Có người yêu cầu máy đẩy lại lịch sử (cột resend_from)? Nhận cờ một lần, trả ngày bắt đầu.
 * Lỗi (chưa chạy migration…) thì coi như không có lệnh — máy vẫn nhận "OK".
 */
async function claimResend(serial: string): Promise<string | null> {
  const supabaseUrl = env('SUPABASE_URL', 'VITE_SUPABASE_URL');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) return null;
  const { data, error } = await createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    .rpc('claim_attendance_device_resend_by_serial', { device_serial: serial });
  if (error) { console.warn(`[iclock] ${serial}: không nhận được yêu cầu đẩy lại — ${error.message}`); return null; }
  return typeof data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data) ? data : null;
}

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

async function reportAlive(serial: string) {
  const supabaseUrl = env('SUPABASE_URL', 'VITE_SUPABASE_URL');
  const anonKey = env('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  const bridgeToken = env('ATTENDANCE_BRIDGE_TOKEN').trim();
  const options = { auth: { persistSession: false, autoRefreshToken: false } };

  if (supabaseUrl && serviceKey) {
    const { data, error } = await createClient(supabaseUrl, serviceKey, options)
      .rpc('touch_attendance_device_by_serial', { device_serial: serial });
    if (!error) {
      if ((data as { ok?: boolean } | null)?.ok === false) console.warn(`[iclock] ${serial}: sê-ri chưa khai (hoặc đang tắt) trong HRM`);
      return;
    }
    // Chưa chạy migration thì thử cách token bên dưới, nếu có.
    console.warn(`[iclock] ${serial}: không ghi được báo danh theo sê-ri — ${error.message}`);
  }
  if (!supabaseUrl || !anonKey || !bridgeToken) return;
  const { data, error } = await createClient(supabaseUrl, anonKey, options)
    .rpc('touch_attendance_device', { bridge_token: bridgeToken });
  if (error) console.warn(`[iclock] ${serial}: không ghi được báo danh — ${error.message}`);
  else if ((data as { ok?: boolean } | null)?.ok === false) console.warn(`[iclock] ${serial}: báo danh bị từ chối — token sai hoặc đã thu hồi`);
}

export default async function handler(request: ApiRequest, response: ApiResponse) {
  const serial = new URL(request.url || '/', 'http://device.local').searchParams.get('SN')?.trim() || '';
  response.setHeader('Content-Type', 'text/plain; charset=utf-8');

  if (!serial || !(await isAllowed(serial))) {
    console.warn(`[iclock] getrequest từ sê-ri lạ: ${serial || '(trống)'}`);
    return response.status(403).send('ERROR: thiet bi chua dang ky');
  }
  await reportAlive(serial).catch((error) => console.warn(`[iclock] ${serial}: báo danh lỗi — ${error?.message || error}`));
  const resendFrom = await claimResend(serial).catch(() => null);
  if (resendFrom) {
    const end = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    console.log(`[iclock] ${serial}: yêu cầu máy đẩy lại lịch sử từ ${resendFrom}`);
    return response.status(200).send(`C:${Date.now() % 1_000_000}:DATA QUERY ATTLOG StartTime=${resendFrom} 00:00:00\tEndTime=${end} 23:59:59`);
  }
  return response.status(200).send('OK');
}
