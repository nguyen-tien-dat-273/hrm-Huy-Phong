// ============================================================================
// Quyền lẻ cấp cho nhân viên.
// ----------------------------------------------------------------------------
// Admin/CEO ngầm định có tất cả quyền. Nhân viên được cấp từng quyền rời trong
// trang Quản lý User, cho phép họ dùng một phần khu quản trị mà không phải nâng
// lên admin toàn quyền.
//
// Danh sách này phải khớp với CHECK constraint `profiles_permissions_valid`
// và hàm `can()` trong migration 20260809100000_granular_permissions.sql.
// ============================================================================

import type { Profile } from '@/types';

export const ADMIN_PERMISSIONS = ['users', 'projects', 'reports', 'attendance', 'leave', 'training', 'settings'] as const;

export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

/** Quyền chức năng nhạy cảm có thể cấp riêng cho vai trò/vị trí. */
export const ADMIN_FUNCTION_CODES = [
  'admin.overview', 'admin.employee_lifecycle', 'admin.workforce', 'admin.worker_documents',
  'admin.payroll', 'admin.payroll_schemes', 'admin.payroll_inputs',
  'admin.payroll_components', 'admin.payroll_settings', 'admin.payroll_adjustments', 'admin.payroll_approve',
  'admin.timesheet_lock', 'admin.performance_manage', 'admin.kpi_approve', 'admin.kpi_close',
  'admin.work_locations', 'admin.feature_flags', 'admin.audit',
] as const;
export type AdminFunctionCode = (typeof ADMIN_FUNCTION_CODES)[number];

/** Thao tác trong một chức năng. Cấp chức năng mà không hạn chế = đủ cả bốn. */
export const FUNCTION_ACTIONS = ['view', 'create', 'edit', 'delete'] as const;
export type FunctionAction = (typeof FUNCTION_ACTIONS)[number];
export const FUNCTION_ACTION_LABEL: Record<FunctionAction, string> = { view: 'Xem', create: 'Thêm', edit: 'Sửa', delete: 'Xoá' };
/** Thao tác đã chọn theo từng chức năng; chức năng vắng mặt = đủ cả bốn. */
export type FunctionActionMap = Partial<Record<string, FunctionAction[]>>;

export const ADMIN_FUNCTIONS: Record<AdminFunctionCode, { label: string; description: string; module: AdminPermission }> = {
  'admin.overview': { label: 'Tổng quan điều hành', description: 'Xem dashboard điều hành và cảnh báo toàn công ty.', module: 'reports' },
  'admin.employee_lifecycle': { label: 'Hội nhập & nghỉ việc', description: 'Quản lý checklist onboarding/offboarding.', module: 'users' },
  'admin.workforce': { label: 'Hồ sơ người lao động', description: 'Quản lý hồ sơ và tiến trình tuyển chọn.', module: 'users' },
  'admin.worker_documents': { label: 'Kho hồ sơ giấy tờ', description: 'Tra cứu hồ sơ ứng viên và hồ sơ nhân viên.', module: 'users' },
  'admin.payroll': { label: 'Bảng lương', description: 'Chạy bảng lương nháp, khoá kỳ bằng 2FA, xuất file ngân hàng, xác nhận chi trả.', module: 'attendance' },
  'admin.payroll_schemes': { label: 'Áp cơ chế lương cho nhân sự', description: 'Gán cơ chế và khai giá trị riêng (lương cơ bản, số người phụ thuộc…) cho từng nhân sự, trình duyệt.', module: 'attendance' },
  'admin.payroll_inputs': { label: 'Số liệu lương tháng', description: 'Nhập số liệu hằng tháng của cơ chế lương: doanh số, số chuyến…', module: 'attendance' },
  'admin.payroll_components': { label: 'Danh mục khoản lương', description: 'Quản lý danh sách đầu mục dùng trong cơ chế lương.', module: 'attendance' },
  'admin.payroll_settings': { label: 'Tham số & thiết kế cơ chế lương', description: 'Bảng tham số theo ngày hiệu lực và công thức tính của từng cơ chế lương.', module: 'attendance' },
  'admin.payroll_adjustments': { label: 'Điều chỉnh lương', description: 'Điều chỉnh tăng/giảm, truy lĩnh, truy thu kèm lý do giải trình.', module: 'attendance' },
  'admin.payroll_approve': { label: 'Phê duyệt lương', description: 'Ký duyệt cơ chế lương và lệnh chi lương của kỳ đã khoá. Admin/CEO có sẵn; giao thêm cho Ban Giám đốc, Kế toán trưởng hoặc người được uỷ quyền.', module: 'attendance' },
  'admin.timesheet_lock': { label: 'Khóa/mở kỳ bảng công', description: 'Mở kỳ duyệt, khóa kỳ và chốt dữ liệu bảng công.', module: 'attendance' },
  'admin.performance_manage': { label: 'Quản lý KPI', description: 'Bộ KPI, tham số, mở kỳ, giao chỉ tiêu kinh doanh, xem mọi phiếu.', module: 'reports' },
  'admin.kpi_approve': { label: 'Duyệt KPI (Ban Giám đốc)', description: 'Duyệt cuối phiếu trưởng bộ phận và khối Kinh doanh, duyệt chỉ tiêu kinh doanh, duyệt mở lại phiếu, xét thưởng năm.', module: 'reports' },
  'admin.kpi_close': { label: 'Khoá sổ KPI (Kế toán trưởng)', description: 'Khoá sổ kỳ KPI, nhập số liệu kinh doanh, đề nghị mở lại phiếu đã khoá.', module: 'reports' },
  'admin.work_locations': { label: 'Địa điểm chấm công', description: 'Quản lý điểm GPS, bán kính, Wi-Fi và đơn vị áp dụng.', module: 'settings' },
  'admin.feature_flags': { label: 'Tính năng thử nghiệm', description: 'Bật/tắt có kiểm soát các chức năng mới.', module: 'settings' },
  'admin.audit': { label: 'Nhật ký hệ thống', description: 'Truy vết thao tác quản trị và thay đổi dữ liệu.', module: 'settings' },
};

export const PERMISSION_LABELS: Record<AdminPermission, { label: string; desc: string }> = {
  users:      { label: 'Quản lý User',    desc: 'Thêm, sửa, ẩn tài khoản và cấp mật khẩu tạm' },
  projects:   { label: 'Quản lý Dự án',   desc: 'Tạo/sửa/ẩn dự án, tác vụ và thành viên' },
  reports:    { label: 'Báo cáo',         desc: 'Xem báo cáo tổng hợp toàn công ty' },
  attendance: { label: 'Chấm công',       desc: 'Quản lý máy chấm công, bảng công và giờ làm chuẩn' },
  leave:      { label: 'Nghỉ phép',         desc: 'Xem và duyệt nghỉ phép, hủy phép và quản lý quỹ phép năm' },
  training:   { label: 'Đào tạo',         desc: 'Quản lý khóa học và tiến độ đào tạo nhân viên' },
  settings:   { label: 'Cấu hình',        desc: 'Thay đổi cấu hình hệ thống' },
};

/**
 * Các chức năng khu nhân viên được cấp mặc định cho mọi tài khoản đang hoạt
 * động. Chúng không phải quyền quản trị nên không xuất hiện trong 8 checkbox
 * module ở database; hiển thị danh sách này trong form giúp người dùng phân
 * biệt rõ “quyền quản trị được gán” và “chức năng cá nhân luôn có”.
 */
export const STAFF_FUNCTIONS = [
  'Trang chủ và lịch cá nhân',
  'Báo cáo cá nhân',
  'Dự án của tôi và tác vụ Kanban',
  'Nhật ký giờ cá nhân',
  'Chấm công từ máy và lịch sử vào/ra',
  'Đơn từ cá nhân: nghỉ phép, đi muộn, về sớm và làm thêm',
  'Lương của tôi và phiếu lương',
  'Đào tạo của tôi',
  'Lộ trình, KPI và mục tiêu cá nhân',
  'Hồ sơ cá nhân và đổi mật khẩu',
] as const;

/** Admin và CEO luôn có mọi quyền, không cần ghi vào `permissions`. */
export function isFullAdmin(profile: Profile | null | undefined): boolean {
  return profile?.role === 'admin' || profile?.role === 'ceo';
}

/** Trưởng nhóm dự án — quyền GIỚI HẠN theo dự án mình lead (xem RLS teamlead). */
export function isTeamlead(profile: Profile | null | undefined): boolean {
  return profile?.role === 'teamlead';
}

/** Mã vai trò nghiệp vụ của Trưởng phòng (system_access_roles.code). */
export const DEPARTMENT_HEAD_ROLE_CODE = 'truong_phong';

/**
 * Trưởng phòng — quyền GIỚI HẠN theo đơn vị mình phụ trách (RLS dùng
 * `manages_employee`). Khác Trưởng nhóm (phạm vi = dự án mình lead, cột `role`
 * kỹ thuật = 'teamlead'): Trưởng phòng giữ `role = 'staff'` và nhận quyền từ
 * vai trò nghiệp vụ `truong_phong`, nên phải nhận diện qua `access_role_code`.
 */
export function isDepartmentHead(profile: Profile | null | undefined): boolean {
  return !!profile && !isFullAdmin(profile) && profile.access_role_code === DEPARTMENT_HEAD_ROLE_CODE;
}

/**
 * Người quản lý có phạm vi hẹp (nhóm dự án hoặc phòng ban). Dùng để ẩn các màn
 * hình tổng hợp/cấu hình toàn công ty — bảng công tháng, thiết lập giờ làm —
 * mà dữ liệu thật đã được RLS chặn ngoài phạm vi.
 */
export function isScopedManager(profile: Profile | null | undefined): boolean {
  return isTeamlead(profile) || isDepartmentHead(profile);
}

/**
 * Quyền teamlead NGẦM có, để vào đúng các trang vận hành nhóm. Khác quyền lẻ
 * của nhân viên ở chỗ: những trang này khi teamlead mở CHỈ hiện dữ liệu nhóm
 * họ lead — hàng rào thật là RLS ở database (migration 20260811230000), không
 * phải danh sách này. Cố tình KHÔNG có: users, reports, settings — teamlead
 * không đụng tới quản lý tài khoản, báo cáo toàn công ty, cấu hình, lương.
 */
export const TEAMLEAD_PERMISSIONS: readonly AdminPermission[] = ['projects', 'attendance', 'leave'];

export function hasPermission(profile: Profile | null | undefined, permission: AdminPermission): boolean {
  if (!profile || !profile.is_active) return false;
  if (isFullAdmin(profile)) return true;
  if (isTeamlead(profile)) return TEAMLEAD_PERMISSIONS.includes(permission);
  return profile.permissions?.includes(permission)
    || profile.access_role_permissions?.includes(permission)
    || profile.position_permissions?.includes(permission)
    || false;
}

/** Admin/CEO có tất cả; vai trò/vị trí khác chỉ có chức năng được cấp rõ ràng. */
/** Có chức năng này không. Truyền mảng = chỉ cần có một trong các chức năng. */
export function hasAdminFunction(
  profile: Profile | null | undefined,
  functionCode: AdminFunctionCode | readonly AdminFunctionCode[],
): boolean {
  if (!profile || !profile.is_active) return false;
  if (isFullAdmin(profile)) return true;
  const codes: readonly AdminFunctionCode[] = typeof functionCode === 'string' ? [functionCode] : functionCode;
  return codes.some((code) => profile.function_permissions?.includes(code) ?? false);
}

/** Có làm được thao tác này trong chức năng không (Admin/CEO luôn được). */
export function canDoFunction(
  profile: Profile | null | undefined,
  functionCode: AdminFunctionCode,
  action: FunctionAction,
): boolean {
  if (!hasAdminFunction(profile, functionCode)) return false;
  if (isFullAdmin(profile)) return true;
  const actions = profile?.function_actions?.[functionCode];
  return actions ? actions.includes(action) : true;
}

/** Admin, CEO, Ban Giám đốc, Kế toán trưởng: mở khoá kỳ công / lương / KPI. */
export function canUnlockPeriods(profile: Profile | null | undefined): boolean {
  return hasAdminFunction(profile, ['admin.payroll_approve', 'admin.kpi_approve', 'admin.kpi_close']);
}

/** Có vào được khu quản trị không (dù chỉ một quyền). */
export function hasAnyAdminPermission(profile: Profile | null | undefined): boolean {
  if (!profile) return false;
  if (isFullAdmin(profile)) return true;
  if (isTeamlead(profile)) return true;
  return (profile.permissions?.length ?? 0) > 0
    || (profile.access_role_permissions?.length ?? 0) > 0
    || (profile.position_permissions?.length ?? 0) > 0
    || (profile.function_permissions?.length ?? 0) > 0;
}

/** Một quyền đang có hiệu lực, kèm những nguồn đã cấp nó. */
export interface EffectivePermission {
  permission: AdminPermission;
  sources: PermissionSource[];
}

export type PermissionSource =
  | { kind: 'FULL_ADMIN' }
  | { kind: 'TEAMLEAD' }
  | { kind: 'DIRECT' }
  | { kind: 'ACCESS_ROLE' }
  | { kind: 'POSITION' };

/**
 * Giải thích vì sao một người có từng quyền.
 *
 * `hasPermission` gộp bốn nguồn bằng phép HOẶC, nên nhìn vào kết quả không
 * biết quyền đến từ đâu. Hệ quả thực tế: muốn GỠ một quyền phải lục cả bốn
 * chỗ, sót một chỗ là quyền vẫn còn mà người gỡ tưởng đã xong.
 *
 * Hàm này trả về đúng danh sách nguồn cho từng quyền, để màn hình chỉ thẳng
 * ra phải sửa ở đâu.
 */
export function explainPermissions(
  profile: Profile | null | undefined,
): EffectivePermission[] {
  if (!profile || !profile.is_active) return [];

  return ADMIN_PERMISSIONS.map((permission) => {
    const sources: PermissionSource[] = [];

    // Admin/CEO có mọi quyền không qua cấp phát — nêu riêng để người xem
    // không đi tìm một dòng cấu hình vốn không tồn tại.
    if (isFullAdmin(profile)) sources.push({ kind: 'FULL_ADMIN' });
    else {
      if (isTeamlead(profile) && TEAMLEAD_PERMISSIONS.includes(permission)) {
        sources.push({ kind: 'TEAMLEAD' });
      }
      if (profile.permissions?.includes(permission)) sources.push({ kind: 'DIRECT' });
      if (profile.access_role_permissions?.includes(permission)) sources.push({ kind: 'ACCESS_ROLE' });
      if (profile.position_permissions?.includes(permission)) sources.push({ kind: 'POSITION' });
    }

    return { permission, sources };
  }).filter((entry) => entry.sources.length > 0);
}

export function isValidPermission(value: string): value is AdminPermission {
  return (ADMIN_PERMISSIONS as readonly string[]).includes(value);
}
