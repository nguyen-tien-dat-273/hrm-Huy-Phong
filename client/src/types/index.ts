export type SystemRole = 'admin' | 'ceo' | 'staff' | 'teamlead';
export type ProjectStatus = 'planning' | 'active' | 'on_hold' | 'completed' | 'archived';
export type TaskStatus = 'todo' | 'in_progress' | 'in_review' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high' | 'critical';
/** Mã role dự án do dữ liệu cấu hình; không đóng union để có thể mở rộng. */
export type MemberRole = string;
export type AttendanceStatus = 'active' | 'completed';
export type DocumentType = 'brd' | 'srs' | 'contract' | 'quotation' | 'minutes' | 'design' | 'report' | 'other';
export type LeaveType = 'annual' | 'sick' | 'unpaid' | 'other';
export type LeaveStatus = 'pending' | 'approved' | 'rejected';
export type TrainingCourseStatus = 'draft' | 'published' | 'archived';
export type TrainingEnrollmentStatus = 'enrolled' | 'in_progress' | 'completed';
export type OrganizationUnitType = 'group' | 'company' | 'branch' | 'department' | 'team';
export type EmploymentStatus = 'onboarding' | 'probation' | 'active' | 'suspended' | 'terminated';
export type EducationLevel = 'HIGH_SCHOOL' | 'VOCATIONAL' | 'COLLEGE' | 'UNIVERSITY' | 'POSTGRADUATE' | 'OTHER';
export type EmployeeDocumentType = 'CV' | 'IDENTITY' | 'CONTRACT' | 'DEGREE' | 'CERTIFICATE' | 'HEALTH' | 'OTHER';

export interface Profile {
  id: string;
  name: string;
  email: string;
  role: SystemRole;
  /** Vai trò nghiệp vụ do Admin cấu hình; role cũ vẫn giữ để tương thích. */
  access_role_code?: string | null;
  department: string | null;
  employee_code?: string | null;
  /** Số căn cước công dân — thay Mã NV ở mọi bảng. */
  id_number?: string | null;
  /** Loại hợp đồng (Full time, Thử việc, Tháng cuối…) — cột của bảng lương BL 02. */
  contract_type?: string | null;
  /** Thứ tự trong phòng ban — bảng lương xếp người theo số này. */
  sort_order?: number | null;
  unit_id?: string | null;
  position_id?: string | null;
  manager_id?: string | null;
  hire_date?: string | null;
  employment_status?: EmploymentStatus;
  training_audience?: 'INTERN' | 'PROBATION' | 'PART_TIME' | 'FULL_TIME' | 'OFFICIAL' | null;
  /** Số điện thoại — nhân viên tự sửa được ở trang Hồ sơ cá nhân. */
  phone: string | null;
  hometown?: string | null;
  permanent_address?: string | null;
  current_address?: string | null;
  education_level?: EducationLevel | null;
  school_name?: string | null;
  major?: string | null;
  graduation_year?: number | null;
  avatar_url: string | null;
  is_active: boolean;
  /** Đang dùng mật khẩu tạm do admin cấp — bị ép đổi trước khi vào hệ thống. */
  must_change_password: boolean;
  /**
   * Quyền lẻ vào khu quản trị, cấp cho nhân viên. Admin/CEO ngầm định có tất cả
   * nên mảng này thường rỗng với họ. Xem `lib/permissions.ts`.
   */
  permissions: string[];
  /** Quyền mặc định kế thừa từ vị trí/chức danh trong cơ cấu tổ chức. */
  position_permissions?: string[];
  /** Quyền kế thừa từ vai trò nghiệp vụ cấu hình trong hệ thống. */
  access_role_permissions?: string[];
  /** Quyền chức năng nhạy cảm được gán riêng từ vai trò hoặc vị trí. */
  function_permissions?: string[];
  /** Thao tác được làm theo từng chức năng; chức năng vắng mặt = đủ mọi thao tác. */
  function_actions?: Partial<Record<string, Array<'view' | 'create' | 'edit' | 'delete'>>>;
  /** Số ngày phép năm được hưởng. Mặc định 12 theo Bộ luật Lao động. */
  annual_leave_quota: number;
  created_at: string;
  updated_at: string;
}

export interface EmployeeDocument {
  id: string;
  employee_id: string;
  document_type: EmployeeDocumentType;
  title: string;
  document_number: string | null;
  issue_date: string | null;
  expiry_date: string | null;
  storage_path: string;
  file_name: string;
  mime_type: string | null;
  size_bytes: number;
  version: number;
  note: string | null;
  uploaded_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrganizationUnit {
  id: string;
  code: string;
  name: string;
  unit_type: OrganizationUnitType;
  parent_id: string | null;
  manager_id: string | null;
  is_active: boolean;
  /** Thứ tự hiển thị (bảng lương, sơ đồ). */
  sort_order?: number | null;
  created_at: string;
  updated_at: string;
}

export interface JobPosition {
  id: string;
  code: string;
  title: string;
  unit_id: string;
  reports_to_position_id: string | null;
  is_manager: boolean;
  is_active: boolean;
  permissions?: string[];
  created_at: string;
  updated_at: string;
}

export interface ProjectDocument {
  id: string;
  project_id: string;
  doc_type: DocumentType;
  title: string;
  note: string | null;
  /** Đường dẫn trong Storage — có khi là file tải lên. */
  storage_path: string | null;
  /** URL Google Docs — có khi là liên kết ngoài. Luôn loại trừ với storage_path. */
  external_url: string | null;
  file_name: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  /** Chỉ người có quyền `projects` xem được; thành viên thường bị ẩn. */
  confidential: boolean;
  uploaded_by: string | null;
  created_at: string;
  uploader?: Pick<Profile, 'id' | 'name' | 'avatar_url'>;
}

export interface LeaveRequest {
  id: string;
  user_id: string;
  leave_type: LeaveType;
  start_date: string;
  end_date: string;
  /**
   * Số ngày tính công, đã trừ thứ Bảy/Chủ nhật. Hỗ trợ nửa ngày (0.5).
   *
   * DATABASE TỰ TÍNH giá trị này khi nhân viên gửi/sửa đơn — không tin số do
   * trình duyệt gửi lên. Trước đây client tự khai, nên gửi thẳng PostgREST một
   * đơn 4 tháng mà khai 0.5 ngày là quỹ phép chỉ trừ 0.5 trong khi bảng lương
   * trả cho gần 90 ngày. Chỉ người có quyền `leave` mới đặt tay được (để trừ
   * ngày lễ), và vẫn không được vượt số ngày làm việc thật trong khoảng.
   * Xem migration 20260811210000.
   */
  days: number;
  /** Nghỉ nửa ngày — chỉ hợp lệ khi đơn gói gọn trong một ngày. */
  half_day: boolean;
  /** Buổi được nghỉ khi `half_day`; null khi nghỉ cả ngày. */
  half_day_period: 'morning' | 'afternoon' | null;
  reason: string | null;
  status: LeaveStatus;
  approved_by: string | null;
  approved_at: string | null;
  reason_reject: string | null;
  /**
   * Cấp đang chờ duyệt: quản lý trực tiếp trước, Nhân sự/HR chốt sau.
   */
  approval_stage?: 'MANAGER' | 'HR' | null;
  manager_approved_by?: string | null;
  manager_approved_at?: string | null;
  is_cancelled?: boolean;
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  created_at: string;
  updated_at: string;
  profile?: Profile;
}

export interface TrainingCourse {
  id: string;
  title: string;
  description: string | null;
  category: string;
  instructor: string | null;
  duration_hours: number;
  deadline: string | null;
  resource_url: string | null;
  document_path: string | null;
  document_file_name: string | null;
  video_path: string | null;
  video_file_name: string | null;
  status: TrainingCourseStatus;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface TrainingEnrollment {
  id: string;
  course_id: string;
  user_id: string;
  status: TrainingEnrollmentStatus;
  progress: number;
  note: string | null;
  enrolled_at: string;
  completed_at: string | null;
  course?: TrainingCourse;
  profile?: Profile;
}

export interface Project {
  id: string;
  name: string;
  description: string | null;
  start_date: string;
  end_date: string;
  budget: number | null;
  client: string | null;
  status: ProjectStatus;
  lead_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectMember {
  id: string;
  project_id: string;
  user_id: string;
  role: MemberRole;
  /** Nguồn quyền mới; `role` được giữ để tương thích client/migration cũ. */
  role_code?: MemberRole;
  joined_at: string;
  profile?: Profile;
  project_role?: ProjectRoleDefinition;
}

export interface ProjectRoleDefinition {
  code: MemberRole;
  name: string;
  description: string | null;
  permissions: string[];
  is_system: boolean;
  is_active: boolean;
  sort_order: number;
}

export interface Task {
  id: string;
  project_id: string;
  title: string;
  description: string | null;
  assignee_id: string | null;
  /** Ngày bắt đầu theo kế hoạch. Cùng `due_date` tạo thành thanh trên Gantt. */
  start_date: string | null;
  due_date: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  parent_task_id: string | null;
  order_index: number;
  /** Ước lượng giờ. Không có thì giờ thực tế chỉ là con số trơ, không so được. */
  estimated_hours: number | null;
  created_at: string;
  updated_at: string;
  project?: Project;
  assignee?: Profile;
}

/**
 * Một dòng nhật ký giờ.
 * Ràng buộc UNIQUE(task_id, user_id, work_date) bảo đảm mỗi người mỗi tác vụ
 * mỗi ngày chỉ có đúng một dòng — ghi lại là sửa, không cộng dồn dòng mới.
 */
export interface TaskWorklog {
  id: string;
  task_id: string;
  user_id: string;
  work_date: string;
  hours: number;
  note: string | null;
  created_at: string;
  updated_at: string;
  task?: Task;
  profile?: Profile;
}

export type AssignmentStatus = 'pending' | 'submitted' | 'approved' | 'rejected';

/**
 * Một công việc quản lý giao cho MỘT người vào MỘT ngày cụ thể.
 * Giao "cả tuần" = một dòng cho mỗi ngày được chọn — nhờ vậy câu hỏi
 * "hôm nay xong hết chưa" (điều kiện hiện nút check-out) luôn tính được
 * bằng một phép lọc theo work_date, không có ngoại lệ việc-nhiều-ngày.
 */
export interface DailyAssignment {
  id: string;
  user_id: string;
  assigned_by: string | null;
  work_date: string;
  title: string;
  description: string | null;
  priority: TaskPriority;
  status: AssignmentStatus;
  /** Ghi chú nhân viên đính kèm khi bấm "Gửi duyệt". */
  submit_note: string | null;
  submitted_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  /** Lý do từ chối — bắt buộc khi quản lý trả lại để làm lại. */
  review_note: string | null;
  created_at: string;
  updated_at: string;
  profile?: Profile;
  assigner?: Pick<Profile, 'id' | 'name' | 'avatar_url'>;
  reviewer?: Pick<Profile, 'id' | 'name' | 'avatar_url'>;
}


// ============================================================================
// Hồ sơ người lao động — xem migration 20260908150000_workforce_mobility.
// ----------------------------------------------------------------------------
// Trước đây các kiểu này nằm cục bộ trong AdminWorkforceCenter.tsx. Đưa ra đây
// vì trang hồ sơ cá nhân cũng đọc chúng để mỗi người xem được hồ sơ của mình.
// ============================================================================

export type WorkerProgram = 'TECHNICAL_INTERN' | 'SPECIFIED_SKILLED' | 'ENGINEER';

export type JapaneseLevel = 'NONE' | 'N5' | 'N4' | 'N3' | 'JFT_BASIC';

export type WorkerStatus =
  | 'SCREENING' | 'TRAINING' | 'WAITING_INTERVIEW' | 'PASSED' | 'POST_PASS_TRAINING'
  | 'COE' | 'VISA' | 'WAITING_DEPARTURE' | 'WORKING_ABROAD' | 'RETURNED'
  | 'FAILED' | 'WITHDRAWN';

export type WorkerDocumentType =
  | 'PASSPORT' | 'COE' | 'VISA' | 'JAPANESE_CERTIFICATE' | 'HEALTH_CHECK' | 'CONTRACT';

export interface OverseasWorker {
  id: string;
  code: string;
  full_name: string;
  date_of_birth: string | null;
  gender: 'MALE' | 'FEMALE' | null;
  hometown: string | null;
  phone: string | null;
  program: WorkerProgram;
  industry: string | null;
  japanese_level: JapaneseLevel;
  status: WorkerStatus;
  order_id: string | null;
  /** Tài khoản đăng nhập tương ứng. NULL = chưa có tài khoản. */
  user_id: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkerDocument {
  id: string;
  worker_id: string;
  document_type: WorkerDocumentType;
  document_number: string;
  issue_date: string | null;
  expiry_date: string | null;
  note: string | null;
  created_at: string;
}

export interface WorkerStatusLog {
  id: string;
  worker_id: string;
  status: WorkerStatus;
  changed_at: string;
  note: string | null;
  changed_by: string | null;
}

// ============================================================================
// Bộ máy lương theo thành phần — xem migration 20260921090000_payroll_engine.
// ============================================================================

/** Cách tính kiểu cũ của danh mục — chỉ còn trong dữ liệu cũ; cách tính nay nằm ở dòng cơ chế. */
export type PayCalcType = 'FIXED' | 'PER_DAY' | 'PER_HOUR' | 'PER_UNIT' | 'PERCENT' | 'FORMULA';

/**
 * Loại dòng của một đầu mục: EARNING cộng vào lương, DEDUCTION trừ khỏi
 * lương, INFO dòng TRUNG GIAN — con số để dòng khác tính hoặc hiện trên phiếu,
 * không cộng trừ vào thực lĩnh. EMPLOYER_COST chỉ còn trên phiếu lương cũ
 * (phần doanh nghiệp đóng, không trừ của nhân viên).
 */
export type PayComponentKind = 'EARNING' | 'DEDUCTION' | 'INFO' | 'EMPLOYER_COST';

/**
 * Nhãn báo cáo của đầu mục: cho báo cáo (nhân sự, bảo hiểm & thuế) biết con số
 * của đầu mục cộng vào cột nào. Chỉ để báo cáo — công thức và engine không đọc.
 */
export type PayReportTag = 'INSURANCE_EMPLOYEE' | 'INSURANCE_EMPLOYER' | 'INCOME_TAX' | 'TAXABLE_INCOME';

/** Cơ chế trả lương gốc. Quyết định `base_amount` mang nghĩa gì. */
export type PayBasis = 'MONTHLY' | 'HOURLY' | 'DAILY' | 'PIECE' | 'COMMISSION';

/** FLAT dùng cho hợp đồng thời vụ dưới 3 tháng (khấu trừ thẳng 10%). */
export type TaxMode = 'PROGRESSIVE' | 'FLAT' | 'NONE';

/**
 * DRAFT -> CALCULATED (chạy nháp) -> LOCKED (KTT khoá bằng 2FA, chờ BGĐ)
 * -> APPROVED (BGĐ ký duyệt chi) -> PAID (đã chi trả, phiếu phát hành).
 * Xem migration 20261013130000.
 */
export type PayrollRunStatus = 'DRAFT' | 'CALCULATED' | 'LOCKED' | 'APPROVED' | 'PAID';

/** Nhóm của danh mục khoản lương = tiêu đề cột gộp của bảng lương. Đầu mục có thể không thuộc nhóm nào. */
/** Mã nhóm đầu mục — nhóm do dữ liệu quyết định (tiêu đề cột gộp của bảng lương). */
export type PayComponentCategoryCode = string;

export interface PayComponentCategory {
  code: PayComponentCategoryCode;
  name: string;
  description: string | null;
  allowed_kinds: PayComponentKind[];
  sort_order: number;
}

/** Còn để đọc dữ liệu cũ — mọi đầu mục nay đều là ASSIGNED (không còn khoản hệ thống tự tính). */
export type PayComponentSource = 'ASSIGNED' | 'ENGINE';

/** Một đầu mục trong danh mục lương. */
export interface PayComponent {
  id: string;
  /** Viết hoa không dấu — dùng làm biến trong công thức của dòng khác. */
  code: string;
  name: string;
  kind: PayComponentKind;
  // Cách tính, cờ thuế / bảo hiểm và trần kiểu cũ của danh mục: engine không
  // còn đọc — mọi cách tính nằm ở công thức của dòng cơ chế. Giữ để đọc lịch sử.
  calc_type: PayCalcType;
  input_code: string | null;
  base_code: string | null;
  formula: string | null;
  taxable: boolean;
  insurable: boolean;
  prorate: boolean;
  ot_multiplier: number | null;
  tax_exempt_cap: number | null;
  /** Đầu mục lương gốc kiểu cũ (tối đa một trong danh mục) — engine không còn đọc. */
  is_base: boolean;
  max_amount: number | null;
  sort_order: number;
  /**
   * Tên nhóm để gom các khoản cùng cơ chế lại (Phụ cấp, Làm thêm giờ…).
   *
   * Chỉ để sắp xếp danh mục, không tham gia tính toán — một nhóm không phải
   * một khoản lương nên không có số tiền nào thuộc về nó.
   */
  group_name: string | null;
  /** Nhóm trong danh mục — không ảnh hưởng cách tính. Có thể để trống (cột đơn của bảng lương). */
  category_code: PayComponentCategoryCode | null;
  /** Dòng trung gian có hiện trên phiếu lương của nhân viên không. */
  show_on_payslip?: boolean;
  /** Nhãn báo cáo — khi chốt kỳ, số của đầu mục cộng vào cột báo cáo tương ứng. Không ảnh hưởng cách tính. */
  report_tag?: PayReportTag | null;
  calc_source: PayComponentSource;
  is_active: boolean;
  is_system: boolean;
  note: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Hồ sơ lương của một người, áp dụng từ `effective_from`. Chỉ còn để đọc lịch
 * sử — cơ chế lương không đọc bảng này nữa.
 */
export interface EmployeePayProfile {
  id: string;
  user_id: string;
  effective_from: string;
  pay_basis: PayBasis;
  /** Lương tháng, hoặc đơn giá giờ/ngày/sản phẩm tùy `pay_basis`. */
  base_amount: number;
  /** Mức đóng bảo hiểm nếu khác lương thực tế. */
  insurance_base: number | null;
  insurance_enabled: boolean;
  dependents: number;
  tax_mode: TaxMode;
  flat_tax_rate: number;
  standard_days_override: number | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Cách một dòng cơ chế lấy giá trị — xem `lib/payrollVariables.ts`. */
export type PayrollRowMode = 'FORMULA' | 'VALUE' | 'PER_PERSON' | 'MONTHLY_INPUT';

/** Dòng của cơ chế chung đơn vị: thêm `OFF` = đơn vị này bỏ dòng của cấp trên. */
export type UnitRowMode = PayrollRowMode | 'OFF';

export type SchemeRequestStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

/**
 * Một dòng khai riêng trong đề xuất: giá trị riêng (`amount`) hoặc công thức
 * riêng (`formula`) cho một đầu mục.
 */
export interface SchemePayloadItem {
  component_id: string;
  amount: number | null;
  formula: string | null;
  note?: string | null;
  /** Chỉ dòng của đơn vị: cách lấy giá trị. Khai riêng của người không có. */
  mode?: UnitRowMode;
  sort_order?: number | null;
}

/** Đề xuất khai riêng (giá trị / công thức / cơ chế) cho một người hoặc đơn vị, chờ BGĐ ký duyệt. */
export interface PayrollSchemeRequest {
  id: string;
  code: string;
  target_type: 'USER' | 'UNIT';
  user_id: string | null;
  unit_id: string | null;
  effective_from: string;
  status: SchemeRequestStatus;
  payload: { items: SchemePayloadItem[] };
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  submitted_by: string | null;
  submitted_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  approval_fingerprint: string | null;
  applied_at: string | null;
}

/** Lịch sử phê duyệt (UI_04) — dùng chung cho cơ chế lương và kỳ lương. */
export interface PayrollApprovalEvent {
  id: number;
  subject_type: 'SCHEME' | 'RUN';
  subject_id: string;
  action: string;
  actor_id: string | null;
  actor_name: string | null;
  note: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface EmployeeBankAccount {
  user_id: string;
  bank_code: string;
  bank_name: string;
  account_number: string;
  account_holder: string;
  branch: string | null;
  updated_at: string;
}

export type BankExportField =
  | 'seq' | 'employee_code' | 'id_number' | 'account_holder' | 'account_number' | 'bank_name'
  | 'bank_code' | 'branch' | 'amount' | 'description';

/** Mẫu file chi lương theo ngân hàng — bố cục cột là dữ liệu. */
export interface PayrollBankTemplate {
  code: string;
  name: string;
  columns: Array<{ header: string; field: BankExportField }>;
  description_template: string;
  strip_diacritics: boolean;
  sheet_name: string;
  note: string | null;
  is_active: boolean;
  sort_order: number;
}

/** Một khoản lương đã gán cho một người, có thể kèm giá trị/công thức riêng. */
/**
 * Tham số lương tự khai — mã của nó dùng được THẲNG trong công thức.
 *
 * Đặc tả phân hệ Lương mục 2 liệt kê 18 tham số, trong đó hệ số OT, đơn giá
 * vận chuyển, hệ số doanh số, định mức KPI là số riêng của công ty. Để chúng
 * thành bảng chứ không phải cột cố định vì UC-PAY-02 yêu cầu "tuyệt đối không
 * hard-code các con số" và NFR-MAINT-01 đòi đổi tham số qua giao diện, không
 * phải sửa code.
 */
export interface PayrollNamedParam {
  id: string;
  code: string;
  name: string;
  value: number;
  /** Chỉ để hiển thị cho đúng: 'VND' | '%' | 'HE_SO' | 'NGAY' | 'GIO'. */
  unit: string;
  note: string | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface EmployeePayItem {
  id: string;
  user_id: string;
  component_id: string;
  /** Cách lấy giá trị của dòng — cùng kiểu dòng với bộ cơ chế mẫu. */
  mode: PayrollRowMode;
  amount: number | null;
  formula: string | null;
  /** Thứ tự hiện trên phiếu (NULL = theo danh mục). */
  sort_order: number | null;
  /**
   * Ba cờ khai RIÊNG cho người này. `null` = chưa khai, lấy theo danh mục.
   *
   * Danh mục khoản lương chỉ còn là danh sách tên; mọi thứ quyết định ra tiền
   * đều khai ở Cơ chế lương của từng người. Giữ `null` chứ không đặt mặc định
   * cứng, để còn phân biệt "chưa khai" với "cố ý khai bằng giá trị đó".
   */
  taxable: boolean | null;
  insurable: boolean | null;
  is_base: boolean | null;
  effective_from: string;
  effective_to: string | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  component?: PayComponent;
}

/**
 * Một dòng của CƠ CHẾ CHUNG của đơn vị. Đơn vị con thừa hưởng; khai lại ở đơn
 * vị con thì thay hẳn dòng cấp trên, `OFF` thì bỏ dòng đó. Ai có khai riêng
 * (`EmployeePayItem`) cùng khoản thì bản riêng thắng.
 */
export interface UnitPayItem {
  id: string;
  unit_id: string;
  component_id: string;
  mode: UnitRowMode;
  amount: number | null;
  formula: string | null;
  /** Thứ tự hiện trên phiếu (NULL = theo danh mục). */
  sort_order: number | null;
  effective_from: string;
  effective_to: string | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Bộ cơ chế mẫu: danh sách dòng đặt tên sẵn để sao chép cho người khác. */
export interface PayScheme {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface PaySchemeItem {
  id: string;
  scheme_id: string;
  component_id: string;
  mode: PayrollRowMode;
  amount: number | null;
  formula: string | null;
  sort_order: number | null;
}

/** Cách in con số của một dòng ở đầu phiếu lương: `percent` là số đã tính theo %, `ratio` là tỷ lệ 0–1. */
export type PayslipHeaderFormat = 'number' | 'money' | 'percent' | 'ratio';

/**
 * Mẫu phiếu lương của một đơn vị — chỉ để trình bày, không đổi cách tính.
 * Đơn vị con không có mẫu riêng thì dùng mẫu của cấp trên gần nhất.
 */
export interface PayslipLayout {
  unit_id: string;
  /** Mã mẫu in ở góc đầu phiếu (BL 01, BL 02…). */
  form_code: string | null;
  /** Dòng tiêu đề dưới "Bảng thanh toán lương tháng" — trống thì lấy tên đơn vị. */
  title: string | null;
  /** Dòng trung gian hiện ở đầu phiếu, theo thứ tự. Dòng trung gian khác nhân viên không thấy. */
  header: Array<{ code: string; format: PayslipHeaderFormat }>;
  /** Khoản trừ đứng trước dòng Tổng cộng (nhóm phạt) — các khoản trừ khác đứng sau. */
  before_total: string[];
  updated_at?: string;
}

/** Số liệu biến động của một người trong một tháng (giờ OT, sản lượng...). */
export interface PayrollInput {
  id: string;
  user_id: string;
  month_start: string;
  code: string;
  quantity: number;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface PayrollRun {
  id: string;
  month_start: string;
  status: PayrollRunStatus;
  note: string | null;
  created_by: string | null;
  calculated_at: string | null;
  calculated_by?: string | null;
  locked_by?: string | null;
  locked_at?: string | null;
  /** SHA-256 toàn bộ phiếu lúc khoá — BGĐ duyệt đúng bộ số này. */
  lock_fingerprint?: string | null;
  approved_by: string | null;
  approved_at: string | null;
  approval_fingerprint?: string | null;
  /** Lý do BGĐ từ chối hoặc KTT rút lại gần nhất. */
  review_note?: string | null;
  paid_by?: string | null;
  paid_at: string | null;
  /** Lúc phiếu lương phát hành cho nhân viên (cùng lúc xác nhận chi trả). */
  published_at?: string | null;
  created_at: string;
  updated_at: string;
}

/** Phiếu lương đã đóng băng. Không tính lại khi cấu hình đổi. */
export interface Payslip {
  id: string;
  run_id: string;
  user_id: string;
  employee_name: string;
  employee_code: string | null;
  department: string | null;
  pay_basis: PayBasis;
  work_days: number;
  leave_days: number;
  paid_days: number;
  standard_days: number;
  work_hours: number;
  gross_pay: number;
  taxable_income: number;
  insurance_employee: number;
  insurance_employer: number;
  personal_income_tax: number;
  other_deductions: number;
  /** Chênh lệch do làm tròn thực lĩnh — net_pay đã gồm phần này. */
  rounding_adjustment?: number;
  net_pay: number;
  /** Tham số đã dùng lúc chốt: thuế suất, người phụ thuộc, trần bảo hiểm... */
  snapshot: Record<string, unknown>;
  note: string | null;
  created_at: string;
  lines?: PayslipLine[];
}

export interface PayslipLine {
  id: string;
  payslip_id: string;
  sequence: number;
  code: string;
  name: string;
  kind: PayComponentKind;
  quantity: number | null;
  rate: number | null;
  amount: number;
  taxable: boolean;
  insurable: boolean;
  /** Câu giải thích con số, ví dụ "12.000.000 ÷ 26 × 24 ngày". */
  detail: string | null;
  /** Nhóm danh mục của dòng — chỉ phiếu nhân viên tự xem trả kèm (để chia mục trên phiếu dạng mẫu). */
  category_name?: string | null;
  category_sort?: number | null;
}

/** Ngày nghỉ lễ công ty — dùng để tách L03 (Lương nghỉ lễ) khỏi L01/L02 khi tính lương. */
export interface CompanyHoliday {
  id: string;
  holiday_date: string;
  name: string;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
}

export interface Attendance {
  id: string;
  user_id: string;
  date: string;
  check_in_time: string | null;
  check_out_time: string | null;
  status: AttendanceStatus;
  approved_by_lead: boolean;
  approved_at: string | null;
  approved_by_user_id: string | null;
  location_id?: string | null;
  check_in_method?: 'DEVICE' | 'GPS' | 'WIFI' | 'MANUAL' | null;
  check_in_latitude?: number | null;
  check_in_longitude?: number | null;
  gps_accuracy_meters?: number | null;
  gps_captured_at?: string | null;
  wifi_bssid?: string | null;
  anomaly_flags?: string[];
  created_at: string;
  profile?: Profile;
  /** Địa điểm được hệ thống xác định lúc check-in; dùng để đối soát. */
  location?: {
    id: string;
    name: string;
    address?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    radius_meters?: number | null;
  } | null;
}

export interface AttendanceSession {
  id: string;
  attendance_id: string;
  user_id: string;
  started_at: string;
  ended_at: string | null;
  source: 'CHECK_IN' | 'REOPEN' | 'ADMIN';
  created_at: string;
}

export interface AttendanceDevice {
  id: string;
  name: string;
  model: string | null;
  serial_number: string | null;
  location_id: string | null;
  timezone: string;
  is_active: boolean;
  device_code: string | null;
  device_number: number | null;
  ip_address: string | null;
  port: number;
  connection_type: 'TCP' | 'UDP' | 'SERIAL';
  baud_rate: number;
  comm_password: string | null;
  direction: 'IN' | 'OUT' | 'BOTH';
  use_web_address: boolean;
  web_address: string | null;
  registration_number: string | null;
  license: string | null;
  /** BRIDGE = máy tính trong LAN đọc máy; ADMS = máy tự đẩy dữ liệu lên HRM. Thiếu cột = BRIDGE. */
  sync_mode?: 'BRIDGE' | 'ADMS';
  last_seen_at: string | null;
  last_sync_at: string | null;
  last_sync_status: 'SUCCESS' | 'PARTIAL' | 'ERROR' | null;
  last_sync_message: string | null;
  /** Khác null = đã bấm "Đồng bộ ngay" mà bridge chưa nhận lệnh. */
  sync_requested_at: string | null;
  created_at: string;
  location?: { id: string; name: string } | null;
}

export interface AttendanceDeviceMapping {
  id: string;
  device_id: string;
  device_user_id: string;
  profile_id: string;
  created_at: string;
  profile?: Pick<Profile, 'id' | 'name' | 'employee_code' | 'id_number' | 'department'>;
}

export interface AttendanceDeviceEvent {
  id: string;
  device_id: string;
  device_user_id: string;
  profile_id: string | null;
  punched_at: string;
  processing_error: string | null;
  received_at: string;
}

export interface AttendanceDeviceSyncRun {
  id: string;
  device_id: string;
  started_at: string;
  finished_at: string | null;
  status: 'RUNNING' | 'SUCCESS' | 'PARTIAL' | 'ERROR';
  received_count: number;
  inserted_count: number;
  processed_count: number;
  unmapped_count: number;
  message: string | null;
}

export interface LeaveLedgerEntry {
  id: string;
  user_id: string;
  leave_type: LeaveType;
  leave_year: number;
  entry_type: 'GRANT' | 'CARRY_FORWARD' | 'USED' | 'REFUND' | 'ADJUSTMENT';
  days: number;
  source_request_id: string | null;
  note: string | null;
  created_at: string;
}

export interface LeaveCancellationRequest {
  id: string;
  leave_request_id: string;
  requested_by: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  created_at: string;
  leave?: LeaveRequest;
}

/**
 * Một dòng nhật ký thao tác. Ghi bằng trigger ở database (xem migration
 * 20260811170000) nên không đường ghi nào lách được — kể cả gọi thẳng
 * PostgREST bằng anon key. Bảng chỉ thêm: không ai sửa/xoá được lịch sử.
 */
export interface AuditLog {
  id: number;
  actor_id: string | null;
  /** Tên người thực hiện, chụp lại lúc ghi — họ có thể bị xoá về sau. */
  actor_name: string | null;
  /** Mã hành động, ví dụ `salary.update`. */
  action: string;
  entity_type: string;
  entity_id: string | null;
  target_user_id: string | null;
  target_name: string | null;
  /** Câu tiếng Việt đọc hiểu ngay. */
  summary: string;
  details: Record<string, unknown> | null;
  created_at: string;
}

export type ProjectEventType = 'meeting' | 'reminder';

/**
 * Lịch họp / nhắc nhở gắn với một dự án. Trưởng nhóm tạo cho dự án mình lead;
 * thành viên dự án xem được và nhận thông báo. Xem migration 20261031100000.
 */
export interface ProjectEvent {
  id: string;
  project_id: string;
  type: ProjectEventType;
  title: string;
  description: string | null;
  /** Tên khách hàng — chỉ dùng cho cuộc họp. */
  client_name: string | null;
  /** Địa điểm hoặc link online. */
  location: string | null;
  /** Thời điểm họp / mốc nhắc nhở (ISO). */
  start_at: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  project?: Pick<Project, 'id' | 'name'>;
  creator?: Pick<Profile, 'id' | 'name' | 'avatar_url'>;
}

export interface Notification {
  id: string;
  user_id: string;
  type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
}

export interface Comment {
  id: string;
  task_id: string | null;
  project_id: string | null;
  user_id: string;
  content: string;
  created_at: string;
  profile?: Profile;
}

// ---------------------------------------------------------------------------
// KPI theo mẫu vị trí — xem migration 20260927100000_kpi_position_templates.sql
// ---------------------------------------------------------------------------

/**
 * CHỈ 2 khối — đúng cột "Khối (theo KH)" trong sheet "Mẫu KPI theo vị trí":
 * Kho vận/Marketing/Kế toán/Nhập khẩu/Dự án đều thuộc VAN_PHONG, chỉ 3 mẫu
 * KPI-KD thuộc KINH_DOANH. Không có "Kho"/"Vận chuyển" là khối riêng.
 */
export type KpiBlockCode = 'VAN_PHONG' | 'KINH_DOANH';

export type KpiRatingCode = 'A_PLUS' | 'A' | 'B' | 'C' | 'D';

/** Một mức điểm trong thang chấm của tiêu chí, ví dụ {score: 4, label: "Không sai đơn nào"}. */
export interface KpiScoreLevel {
  score: number;
  label: string;
}

/** Mẫu KPI của một phòng ban/vị trí — tương ứng một dòng "TỔNG HỢP MẪU" trong sheet Excel gốc. */
export interface KpiPositionTemplate {
  id: string;
  code: string;
  name: string;
  block_code: KpiBlockCode;
  unit_id: string | null;
  position_id: string | null;
  department_label: string | null;
  source_note: string | null;
  /** "Mức lương KPI ban đầu" (P03) — 100% hoàn thành hưởng trọn số này. Xem migration 20260927110000. */
  default_kpi_amount: number;
  is_active: boolean;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Một tiêu chí trong mẫu, có trọng số % và thang điểm rời rạc. */
export interface KpiTemplateCriteria {
  id: string;
  template_id: string;
  name: string;
  weight_percent: number;
  max_score: number;
  score_levels: KpiScoreLevel[];
  sort_order: number;
  is_active: boolean;
  note: string | null;
  created_at: string;
  updated_at: string;
}

/** Ranh giới xếp loại D/C/B/A/A+ — dữ liệu cấu hình được, không hard-code (NFR7 BRD). */
export interface KpiRatingBand {
  code: KpiRatingCode;
  label: string;
  min_pct: number;
  sort_order: number;
}

/** Một dòng điểm ứng với một tiêu chí, trong một kỳ đánh giá của một nhân viên. */
export interface PerformanceReviewScore {
  id: string;
  review_id: string;
  criteria_id: string;
  self_score: number | null;
  manager_score: number | null;
  self_comment: string | null;
  manager_comment: string | null;
  evidence_url: string | null;
  scored_self_at: string | null;
  scored_manager_at: string | null;
  created_at: string;
  updated_at: string;
  criteria?: KpiTemplateCriteria;
}
