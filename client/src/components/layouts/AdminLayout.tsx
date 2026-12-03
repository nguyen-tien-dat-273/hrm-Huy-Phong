import { type ReactNode, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import {
  Bell, Eye, ChevronDown, Menu, X,
  KeyRound, LogOut, Search, UserCircle, Moon, Sun, LayoutGrid,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useViewMode } from '@/contexts/ViewModeContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useRealtimeSync } from '@/hooks/useRealtimeSync';
import { Avatar } from '@/components/ui/Avatar';
import { supabase } from '@/lib/supabase';
import { hasAdminFunction, hasPermission, isDepartmentHead, isFullAdmin, isScopedManager, isTeamlead } from '@/lib/permissions';
import { useAppSettings } from '@/contexts/SettingsContext';
import type { Notification } from '@/types';
import { ADMIN_NAV_GROUPS, ADMIN_NAV_ITEMS } from '@/config/navigation';
import { notificationRoute } from '@/lib/notificationRoutes';
import { PageErrorBoundary } from '@/components/PageErrorBoundary';
import { useNavBadges } from '@/contexts/NavBadgeContext';
import { CountBadge } from '@/components/ui/CountBadge';

/**
 * Menu đã vượt 12 mục — chia 3 cụm theo mạch công việc để quét mắt nhanh:
 * theo dõi hằng ngày → nghiệp vụ vận hành → quản trị tổ chức & lương.
 */
/**
 * Giữ người dùng trong cùng ngữ cảnh nghiệp vụ khi chuyển từ khu quản trị
 * sang góc nhìn nhân viên. Những màn hình không có bản tương ứng sẽ về
 * trang chủ nhân viên thay vì đoán một đích không liên quan.
 */
const staffPreviewRoutes: Array<[adminPath: string, staffPath: string]> = [
  ['/admin/assignments', '/staff/assignments'],
  ['/admin/projects', '/staff/projects'],
  ['/admin/worklog', '/staff/worklog'],
  ['/admin/attendance', '/staff/attendance'],
  ['/admin/timesheet', '/staff/attendance'],
  ['/admin/leave', '/staff/leave'],
  ['/admin/payroll', '/staff/payroll'],
  ['/admin/performance', '/staff/kpi'],
  ['/admin/training', '/staff/training'],
  ['/admin/process-library', '/staff/processes'],
  ['/admin/employee-lifecycle', '/staff/growth'],
  ['/admin/workforce', '/profile'],
  ['/admin/worker-documents', '/profile'],
  ['/admin/reports', '/staff/reports'],
];

const getStaffPreviewPath = (adminPath: string) =>
  staffPreviewRoutes.find(([path]) => adminPath === path || adminPath.startsWith(path + '/'))?.[1]
  ?? '/staff/dashboard';

export function AdminLayout({ children }: { children: ReactNode }) {
  const { profile, signOut } = useAuth();
  const { setViewAs } = useViewMode();
  const { theme, toggleTheme } = useTheme();
  const { orgName } = useAppSettings();
  const navigate = useNavigate();
  const location = useLocation();
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  /** Số việc mới / chờ xử lý của từng trang — hiện ở sidebar, ô module và nút bảng module. */
  const { countFor, countForAll } = useNavBadges();
  const notifRef = useRef<HTMLDivElement>(null);
  const avatarRef = useRef<HTMLDivElement>(null);
  /** Bảng lưới module ở header. Bấm vẫn mở/đóng được (cảm ứng, bàn phím);
   *  trên desktop chỉ cần rê chuột vào là tự xổ ra, không cần bấm. */
  const [launcherOpen, setLauncherOpen] = useState(false);
  const launcherRef = useRef<HTMLDivElement>(null);
  const launcherCloseTimer = useRef<number | null>(null);
  const openLauncherHover = () => {
    if (launcherCloseTimer.current) { window.clearTimeout(launcherCloseTimer.current); launcherCloseTimer.current = null; }
    setLauncherOpen(true);
  };
  const scheduleCloseLauncher = () => {
    launcherCloseTimer.current = window.setTimeout(() => setLauncherOpen(false), 150);
  };

  const loadNotifications = async () => {
    if (!profile) return;
    const { data } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', profile.id)
      .order('created_at', { ascending: false })
      .limit(10);
    if (data) setNotifications(data);
  };

  useEffect(() => { void loadNotifications(); }, [profile, location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  useRealtimeSync(
    profile ? [{ table: 'notifications', filter: `user_id=eq.${profile.id}` }] : [],
    loadNotifications,
    { enabled: !!profile, channelKey: `admin-notifications-${profile?.id ?? 'anonymous'}` },
  );

  // Close dropdowns on outside click
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (avatarRef.current && !avatarRef.current.contains(e.target as Node)) setAvatarOpen(false);
      if (launcherRef.current && !launcherRef.current.contains(e.target as Node)) setLauncherOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const unreadNotifications = notifications.filter((n) => !n.is_read);

  // Chỉ hiện mục menu người dùng thực sự có quyền vào.
  const navItems = ADMIN_NAV_ITEMS.filter(
    (item) =>
      (item.anyPermissions
        ? item.anyPermissions.some((permission) => hasPermission(profile, permission))
        : (hasPermission(profile, item.permission) || (item.teamleadEmployeeDocuments && isTeamlead(profile)))) &&
      (!item.fullAdminOnly || isFullAdmin(profile)) &&
      (!item.functionCode || hasAdminFunction(profile, item.functionCode) || (item.teamleadEmployeeDocuments && isTeamlead(profile))) &&
      !(item.hideForTeamlead && isScopedManager(profile)),
  );

  /**
   * Cum dang mo o sidebar. `null` = dang o man danh sach cum.
   *
   * Khoi dong theo trang hien tai chu khong mo san cum dau: nguoi dung F5
   * hay mo link truc tiep phai thay minh dang dung trong cum nao, khong phai
   * tu bam lai tu dau.
   */
  const [openGroup, setOpenGroup] = useState<string | null>(null);

  const groupsWithItems = ADMIN_NAV_GROUPS
    .map((group) => ({ ...group, items: navItems.filter((item) => item.group === group.name) }))
    .filter((group) => group.items.length > 0);

  /**
   * Cum chua trang dang mo. Doi trang (ke ca tu tim nhanh hay mot link trong
   * noi dung) thi sidebar tu nhay theo, khong de nguoi dung dung o cum cu.
   *
   * Lay duong dan KHOP DAI NHAT chu khong phai cum dau tien khop: duong dan
   * cua muc nay co the la tien to cua muc kia. `/admin/payroll/kpi` khop ca
   * `/admin/payroll` (Bang luong, cum Luong & Dai ngo) lan chinh no (cum Phat
   * trien nhan su) - lay cai dau tien thi sidebar liet ke mot cum trong khi
   * dong dinh vi tren dau trang ghi mot cum khac.
   */
  const groupOfCurrentPath = groupsWithItems
    .flatMap((group) => group.items.map((item) => ({
      group: group.name,
      base: item.to.split(/[?#]/, 1)[0],
    })))
    .filter(({ base }) => location.pathname === base || location.pathname.startsWith(base + '/'))
    .sort((a, b) => b.base.length - a.base.length)[0]?.group ?? null;

  useEffect(() => {
    if (groupOfCurrentPath) setOpenGroup(groupOfCurrentPath);
  }, [groupOfCurrentPath]);

  const activeGroup = groupsWithItems.find((group) => group.name === openGroup) ?? null;
  const launcherTotal = countForAll(navItems.map((item) => item.to));

  /**
   * Bam mot module tren thanh ngang thi vao luon chuc nang DAU TIEN cua no.
   *
   * Chi doi thanh doc ma khong dieu huong se de nguoi dung o lai trang cu
   * trong khi thanh doc da liet ke mot module khac - hai thu tren man noi hai
   * chuyen khac nhau. Dang dung san trong module do thi khong dieu huong lai,
   * tranh keo ho ra khoi trang dang lam.
   */
  const openModule = (name: string) => {
    setOpenGroup(name);
    setSidebarOpen(false);
    setLauncherOpen(false);
    const first = groupsWithItems.find((group) => group.name === name)?.items[0];
    if (first && location.pathname !== first.to) navigate(first.to);
  };

  const handleSwitchToStaff = () => {
    // Ghi nhớ đúng màn hình quản trị đang làm để khi thoát chế độ xem thử,
    // người dùng quay lại đúng ngữ cảnh thay vì luôn bị đẩy về Dashboard.
    window.sessionStorage.setItem('hrm:admin-return-path', `${location.pathname}${location.search}`);
    setViewAs('staff');
    navigate(getStaffPreviewPath(location.pathname));
  };

  const handleSignOut = async () => {
    await signOut();
    navigate('/login');
  };

  const markAllRead = async () => {
    if (!profile) return;
    await supabase.from('notifications').update({ is_read: true }).eq('user_id', profile.id).eq('is_read', false);
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
  };

  const markNotificationRead = async (id: string) => {
    if (!profile) return;
    await supabase.from('notifications').update({ is_read: true }).eq('id', id).eq('user_id', profile.id);
    setNotifications((prev) => prev.map((n) => n.id === id ? { ...n, is_read: true } : n));
  };

  const openNotification = async (notification: Notification) => {
    await markNotificationRead(notification.id);
    setNotifOpen(false);
    navigate(notificationRoute(notification.type, notification.message));
  };

  const currentPage = navItems
    .filter((item) => {
      const base = item.to.split(/[?#]/, 1)[0];
      return location.pathname === base || location.pathname.startsWith(base + '/');
    })
    .sort((a, b) => b.to.length - a.to.length)[0];

  /**
   * Mục nào là tổ tiên của mục khác thì phải so khớp CHÍNH XÁC.
   *
   * NavLink mặc định coi là đang mở khi đường dẫn bắt đầu bằng `to`, nên
   * "/admin/payroll" sáng lên cả khi đang ở "/admin/payroll/schemes" — hai mục
   * cùng nổi một lúc. Tính tự động thay vì liệt kê tay: thêm route con mới
   * sau này không phải nhớ quay lại sửa chỗ này.
   */
  const exactMatchPaths = useMemo(() => {
    const paths = navItems.map((item) => item.to.split(/[?#]/, 1)[0]);
    return new Set(paths.filter((path) => paths.some((other) => other !== path && other.startsWith(`${path}/`))));
  }, [navItems]);

  const isItemActive = useCallback((to: string) => {
    const base = to.split(/[?#]/, 1)[0];
    if (exactMatchPaths.has(base)) {
      return location.pathname === base;
    }
    return location.pathname === base || location.pathname.startsWith(base + '/');
  }, [exactMatchPaths, location.pathname]);

  return (
    <div className="app-shell min-h-screen bg-ambient flex">
      {/* Người dùng bàn phím không phải Tab qua toàn bộ sidebar mỗi lần đổi trang. */}
      <a href="#main-content" className="skip-link">Bỏ qua điều hướng</a>

      {/* ================================================================
          Sidebar trên desktop — danh sách CHỨC NĂNG của module đang mở.
          Luôn mở rộng, hiện đủ icon + tên trang + chấm số việc mới; không
          còn kiểu thu gọn rồi rê chuột mới xổ ra.
          ================================================================ */}
      <aside className="app-sidebar hidden md:flex sticky top-0 z-40 h-screen w-60 flex-shrink-0 flex-col overflow-hidden border-r border-slate-200 dark:border-slate-800 px-2 py-3">
        <NavLink
          to="/admin/overview"
          aria-label={orgName || 'HRM Huy Phong'}
          title={orgName || 'HRM Huy Phong'}
          className="flex h-10 flex-shrink-0 items-center gap-3 rounded-md px-1.5"
        >
          <img src="/logo-mark.png?v=3" alt="" aria-hidden="true" className="h-7 w-7 flex-shrink-0 object-contain" />
          <span className="truncate text-sm font-bold text-slate-800 dark:text-slate-100">{orgName || 'HRM Huy Phong'}</span>
        </NavLink>

        <nav className="mt-4 flex flex-1 flex-col gap-1.5 overflow-y-auto overflow-x-hidden scrollbar-none">
          {activeGroup ? (
            activeGroup.items.map((item) => {
              const Icon = item.icon;
              const isActive = isItemActive(item.to);
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={exactMatchPaths.has(item.to.split(/[?#]/, 1)[0])}
                  aria-label={item.label}
                  className={`relative flex h-10 flex-shrink-0 items-center gap-3 rounded-md px-2.5 transition-[background-color,color,box-shadow] duration-150 ease-out ${
                    isActive ? 'bg-indigo-50 text-indigo-700 before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:bg-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300' : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-5 w-5 flex-shrink-0" />
                  <span className="truncate text-sm font-semibold">{item.label}</span>
                  <CountBadge count={countFor(item.to)} className="ml-auto" />
                </NavLink>
              );
            })
          ) : (
            <p className="px-2.5 py-6 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Chọn module ở nút lưới trên đầu trang
            </p>
          )}
        </nav>

        <div className="flex h-10 flex-shrink-0 items-center gap-3 px-1">
          <Avatar name={profile?.name || ''} url={profile?.avatar_url} size="sm" />
          <span className="min-w-0 flex-1 truncate">
            <span className="block truncate text-sm font-semibold text-slate-800 dark:text-slate-100">{profile?.name}</span>
            <span className="block truncate text-xs capitalize text-slate-600 dark:text-slate-400">{profile?.role}</span>
          </span>
        </div>
      </aside>

      {/* ================================================================
          Off-canvas cho điện thoại — danh sách chức năng của module đang mở,
          hiện đủ chữ như trước; đổi module vẫn làm ở nút lưới trên header.
          ================================================================ */}
      <aside className={`app-sidebar fixed md:hidden top-0 left-0 z-40 h-screen w-[18.5rem] border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 flex flex-col transition-transform duration-300 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="min-h-20 flex items-center px-5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <img
              src="/logo-mark.png?v=3"
              alt=""
              aria-hidden="true"
              className="h-9 w-9 flex-shrink-0 object-contain"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">{orgName || 'HRM Huy Phong'}</p>
            </div>
          </div>
          <button type="button" onClick={() => setSidebarOpen(false)} aria-label="Đóng menu điều hướng" className="ml-auto flex h-11 w-11 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4">
          {activeGroup ? (
            <div className="space-y-1">
              {/* Nhac lai dang dung trong module nao: thanh ngang o tren co the
                  bi cuon khuat, va man hinh hep thi no xuong dong. */}
              <div className="mb-3 flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 px-3 pb-3">
                <span className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded ${activeGroup.iconOn}`}>
                  <activeGroup.icon className="h-5 w-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[15px] font-bold leading-snug text-slate-900 dark:text-slate-100">{activeGroup.name}</span>
                  <span className="mt-0.5 block text-xs text-slate-600 dark:text-slate-400">
                    {activeGroup.items.length} chức năng
                  </span>
                </span>
              </div>

              {activeGroup.items.map((item) => {
                const Icon = item.icon;
                const isActive = isItemActive(item.to);
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setSidebarOpen(false)}
                    end={exactMatchPaths.has(item.to.split(/[?#]/, 1)[0])}
                    className={`group flex items-start gap-3 rounded-md px-3 py-2.5 transition-colors duration-200 ${
                      isActive
                        ? 'relative bg-indigo-50 ring-1 ring-indigo-200 before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:bg-indigo-600 dark:bg-indigo-500/15 dark:ring-indigo-500/30'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <Icon
                      className={`mt-0.5 h-5 w-5 flex-shrink-0 transition-transform duration-200 group-hover:scale-105 ${
                        isActive ? 'text-indigo-700 dark:text-indigo-300' : 'text-indigo-600 dark:text-indigo-400'
                      }`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className={`block text-sm font-semibold leading-snug ${
                        isActive ? 'text-indigo-800 dark:text-indigo-200' : 'text-slate-800 dark:text-slate-200'
                      }`}>
                        {item.label}
                      </span>
                    </span>
                    <CountBadge count={countFor(item.to)} className="mt-0.5" />
                  </NavLink>
                );
              })}
            </div>
          ) : null}
        </nav>

        <div className="border-t border-slate-200 dark:border-slate-800 p-3">
          <div className="flex items-center gap-3 rounded-md bg-slate-50 dark:bg-slate-800 px-3 py-2">
            <Avatar name={profile?.name || ''} url={profile?.avatar_url} size="sm" />
            <div className="flex-1 min-w-0">
              <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">{profile?.name}</p>
              <p className="text-xs capitalize text-slate-600 dark:text-slate-400">{profile?.role}</p>
            </div>
          </div>
        </div>
      </aside>

      {sidebarOpen && <div className="fixed inset-0 bg-slate-900/50 z-[38] md:hidden" onClick={() => setSidebarOpen(false)} />}

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <header className="app-header min-h-[4.5rem] bg-white/85 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between px-4 sm:px-6 lg:px-8 sticky top-0 z-[35] backdrop-blur-xl">
          {/* `min-w-0 flex-1`: o flex mac dinh `min-width: auto` nen KHONG co
              nho hon noi dung. Khoi ben trong da co min-w-0 de cat chu, nhung
              cha khong co thi phep co khong bao gio truyen xuong - header
              phinh ra 751px trong khung 553px va day ca trang tran ngang. */}
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <button type="button" onClick={() => setSidebarOpen(true)} aria-label="Mở menu điều hướng" className="flex h-11 w-11 items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 md:hidden">
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex min-w-0 flex-col">
              <div className="flex items-center gap-2">
                {currentPage?.group && <span className="hidden sm:inline text-[11px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">{currentPage.group}</span>}
                {currentPage?.group && <span className="hidden sm:inline text-slate-600 dark:text-slate-400">/</span>}
                <h1 className="font-display truncate text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">{currentPage?.label || 'Khu quản trị'}</h1>
              </div>
              {!currentPage && (
                <p className="hidden max-w-[560px] truncate text-xs text-slate-600 dark:text-slate-400 sm:block">
                  {isDepartmentHead(profile)
                    ? `Quản lý phòng · ${orgName}`
                    : isTeamlead(profile) ? `Quản lý nhóm · ${orgName}` : `Quản trị hệ thống · ${orgName}`}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-shrink-0 items-center gap-2">
            {/* ---- Bảng module ----
                 Rê chuột vào là tự xổ bảng lưới chọn module, không cần bấm;
                 bấm vẫn được (bàn phím, cảm ứng). */}
            <div
              className="relative"
              ref={launcherRef}
              onMouseEnter={openLauncherHover}
              onMouseLeave={scheduleCloseLauncher}
            >
              <button
                onClick={() => setLauncherOpen(!launcherOpen)}
                onFocus={openLauncherHover}
                className={`relative flex h-11 items-center gap-2 rounded-md px-3 text-sm font-bold transition-colors ${
                  activeGroup
                    ? activeGroup.chip
                    : 'bg-slate-800 text-white hover:bg-slate-900'
                }`}
                aria-label="Mở bảng module"
                aria-expanded={launcherOpen}
              >
                <LayoutGrid className="h-4.5 w-4.5 flex-shrink-0" />
                <span className="hidden max-w-[11rem] truncate sm:inline">
                  {activeGroup?.name ?? 'Chọn module'}
                </span>
                <ChevronDown className={`h-4 w-4 flex-shrink-0 transition-transform ${launcherOpen ? 'rotate-180' : ''}`} />
                {/* Tổng việc mới của MỌI module — sidebar chỉ liệt kê module
                    đang mở, nên việc ở module khác phải báo ra từ đây. */}
                <CountBadge count={launcherTotal} className="absolute -right-2 -top-2 ring-2 ring-white dark:ring-slate-900" />
              </button>

              {/* Tren dien thoai bang neo vao MAN HINH chu khong vao nut.
                  Nut nam gan giua header, ma bang rong gan het man - neo
                  `right-0` vao nut thi canh trai bang lot ra ngoai man hinh
                  va mat han mot cot o. */}
              {launcherOpen && (
                <div
                  onMouseEnter={openLauncherHover}
                  onMouseLeave={scheduleCloseLauncher}
                  className="fixed inset-x-4 top-[4.5rem] z-50 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3 shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[min(38rem,calc(100vw-2rem))]"
                >
                  <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
                    {groupsWithItems.map((group) => {
                      const Icon = group.icon;
                      const isActive = group.name === openGroup;
                      const pending = countForAll(group.items.map((item) => item.to));
                      return (
                        <button
                          key={group.name}
                          type="button"
                          onClick={() => openModule(group.name)}
                          aria-current={isActive ? 'true' : undefined}
                          className={`relative flex flex-col items-center gap-2 rounded-md px-2 py-3.5 text-center transition-colors ${
                            isActive ? group.tileOn : 'hover:bg-slate-50 dark:hover:bg-slate-700/50'
                          }`}
                        >
                          {/* Mau rieng tung module: 8 o cung mau xam thi phai
                              doc ten moi phan biet, con khac mau thi nho duoc
                              bang vi tri va mau sau vai lan dung. */}
                          <span className={`flex h-14 w-14 items-center justify-center rounded transition-colors ${
                            isActive ? group.iconOn : group.iconIdle
                          }`}>
                            <Icon className="h-7 w-7" strokeWidth={2.25} />
                          </span>
                          <span className={`text-sm font-bold leading-tight ${
                            isActive ? group.textOn : 'text-slate-900 dark:text-slate-100'
                          }`}>
                            {group.name}
                          </span>
                          <span className={`text-xs font-medium ${isActive ? group.textOn : 'text-slate-700 dark:text-slate-300'}`}>
                            {group.items.length} chức năng
                          </span>
                          <CountBadge count={pending} className="absolute right-2 top-2" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Gợi ý command palette — người dùng không tự đoán ra phím tắt nếu
                không được nhắc ở đâu đó. */}
            <button
              type="button"
              onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))}
              className="hidden h-11 items-center gap-2 rounded-md border border-slate-200 dark:border-slate-700 pl-3 pr-2 text-slate-600 dark:text-slate-400 transition-colors hover:border-slate-300 hover:text-slate-600 dark:hover:border-slate-600 dark:hover:text-slate-300 md:flex"
              aria-label="Mở tìm nhanh"
            >
              <Search className="w-4 h-4" />
              <span className="text-sm">Tìm nhanh</span>
              <kbd className="text-[11px] font-medium bg-slate-100 dark:bg-slate-800 rounded px-1.5 py-0.5">Ctrl K</kbd>
            </button>

            {/* Chuyển sáng/tối */}
            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-11 w-11 items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
            >
              {theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>

            {/* Notifications */}
            <div className="relative" ref={notifRef}>
              <button
                onClick={() => { setNotifOpen(!notifOpen); setAvatarOpen(false); setLauncherOpen(false); }}
                className="relative p-2.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                aria-label={unreadCount > 0 ? `Mở thông báo, ${unreadCount} thông báo mới` : 'Mở thông báo'}
                aria-expanded={notifOpen}
              >
                <Bell className="w-5 h-5 text-slate-600 dark:text-slate-300" />
                {unreadCount > 0 && (
                  <span className="absolute top-1.5 right-1.5 w-4 h-4 bg-red-600 text-white text-[11px] font-bold rounded-full flex items-center justify-center ring-2 ring-white dark:ring-slate-900">
                    {unreadCount}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="pop-in absolute right-0 top-12 w-80 bg-white dark:bg-slate-800 rounded-xl shadow-lifted border border-slate-100 dark:border-slate-700 z-40 modal-in overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between bg-slate-50 dark:bg-slate-800">
                    <span className="font-display font-semibold text-sm text-slate-800 dark:text-slate-100">Thông báo</span>
                    {unreadCount > 0 && (
                      <button onClick={markAllRead} className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-700">Đánh dấu đã đọc</button>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto">
                    {unreadNotifications.length === 0 ? (
                      <p className="text-sm text-slate-600 text-center py-10">Không có thông báo mới</p>
                    ) : (
                      unreadNotifications.map((n) => (
                        <button type="button" key={n.id} onClick={() => void openNotification(n)} className="block w-full px-4 py-3 border-b border-slate-50 dark:border-slate-700/60 text-left cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700/40 transition-colors bg-indigo-50/40 dark:bg-indigo-500/10">
                          <div className="flex items-center gap-2">
                            {!n.is_read && <span className="w-2 h-2 rounded-full bg-indigo-500 flex-shrink-0" />}
                            <p className="text-sm font-medium text-slate-800 dark:text-slate-100">{n.title}</p>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 ml-4">{n.message}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Avatar dropdown */}
            <div className="relative" ref={avatarRef}>
              <button
                onClick={() => { setAvatarOpen(!avatarOpen); setNotifOpen(false); setLauncherOpen(false); }}
                className="flex items-center gap-2 p-1.5 pr-2.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                aria-label="Mở menu tài khoản"
                aria-expanded={avatarOpen}
              >
                <Avatar name={profile?.name || ''} url={profile?.avatar_url} size="sm" />
                <ChevronDown className={`w-4 h-4 text-slate-600 transition-transform duration-200 ${avatarOpen ? 'rotate-180' : ''}`} />
              </button>
              {avatarOpen && (
                <div className="pop-in absolute right-0 top-12 w-56 bg-white dark:bg-slate-800 rounded-xl shadow-lifted border border-slate-100 dark:border-slate-700 z-40 modal-in py-1.5 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{profile?.name}</p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 truncate">{profile?.email}</p>
                  </div>
                  <button
                    onClick={() => { setAvatarOpen(false); navigate('/profile'); }}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors text-left"
                  >
                    <span className="w-7 h-7 rounded bg-slate-100 dark:bg-slate-700 flex items-center justify-center"><UserCircle className="w-4 h-4 text-slate-600 dark:text-slate-300" /></span>
                    Hồ sơ cá nhân
                  </button>
                  <button
                    onClick={handleSwitchToStaff}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors text-left"
                  >
                    <span className="w-7 h-7 rounded bg-indigo-50 dark:bg-indigo-500/15 flex items-center justify-center"><Eye className="w-4 h-4 text-indigo-600 dark:text-indigo-400" /></span>
                    Nhân Viên - Admin
                  </button>
                  <button
                    onClick={() => { setAvatarOpen(false); navigate('/change-password'); }}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors text-left"
                  >
                    <span className="w-7 h-7 rounded bg-violet-50 dark:bg-violet-500/15 flex items-center justify-center"><KeyRound className="w-4 h-4 text-violet-600 dark:text-violet-400" /></span>
                    Đổi mật khẩu
                  </button>
                  <button
                    onClick={handleSignOut}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors text-left"
                  >
                    <span className="w-7 h-7 rounded bg-red-50 dark:bg-red-500/15 flex items-center justify-center"><LogOut className="w-4 h-4" /></span>
                    Đăng xuất
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page content */}
        <main id="main-content" tabIndex={-1} className="page-content flex-1 p-2 sm:p-3 lg:p-4 max-w-[2200px] w-full mx-auto page-fade-in">
          {/* Lưới an toàn: một trang ném lỗi thì chỉ trang đó hiện báo lỗi,
              thanh điều hướng và đầu trang vẫn còn để đi chỗ khác. Không có
              nó thì React gỡ cả cây và màn hình trắng trơn. */}
          <PageErrorBoundary>{children}</PageErrorBoundary>
        </main>
      </div>
    </div>
  );
}
