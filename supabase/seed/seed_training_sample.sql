-- Thay toàn bộ dữ liệu đào tạo bằng bộ mẫu. Dòng cũ nằm trong deleted_records (xoá mềm).
begin;

delete from public.training_step_submissions;
delete from public.training_path_assignments;
delete from public.training_paths;
delete from public.training_courses;

do $$
declare
  v_admin uuid;
  v_path uuid;
  v_ms uuid;
  c_rules uuid; c_safety uuid; c_tools uuid; c_sales uuid;
begin
  select id into v_admin from public.profiles where employee_code = 'ADMIN';
  if v_admin is null then raise exception 'Không thấy tài khoản ADMIN'; end if;

  insert into public.training_courses (title, category, duration_hours, status, created_by, description)
  values ('Nội quy công ty', 'Hội nhập', 2, 'published', v_admin,
    E'Giờ làm việc, chấm công, nghỉ phép.\nTác phong, đồng phục, bảo mật thông tin.')
  returning id into c_rules;
  insert into public.training_courses (title, category, duration_hours, status, created_by, description)
  values ('An toàn lao động', 'Hội nhập', 1.5, 'published', v_admin,
    E'Phòng cháy chữa cháy, lối thoát hiểm.\nAn toàn khi bốc xếp, sắp hàng.')
  returning id into c_safety;
  insert into public.training_courses (title, category, duration_hours, status, created_by, description)
  values ('Sử dụng phần mềm nhân sự', 'Công cụ', 1, 'published', v_admin,
    E'Chấm công, xem bảng công.\nGửi đơn nghỉ, xem phiếu lương.')
  returning id into c_tools;
  insert into public.training_courses (title, category, duration_hours, status, created_by, description)
  values ('Kỹ năng bán hàng', 'Bán hàng', 4, 'published', v_admin,
    E'Chào đón, hỏi nhu cầu, tư vấn.\nXử lý từ chối và chốt đơn.')
  returning id into c_sales;

  -- Lộ trình 1: đã xuất bản, sẵn sàng phân công.
  insert into public.training_paths (title, description, status, manager_id, created_by)
  values ('Hội nhập nhân viên mới', 'Hai tuần đầu làm quen công ty và công việc.', 'published', v_admin, v_admin)
  returning id into v_path;

  insert into public.training_milestones (path_id, title, due_days, sort_order) values (v_path, 'Làm quen công ty', 1, 0) returning id into v_ms;
  insert into public.training_path_steps (milestone_id, title, instructions, course_id, approver_id, sort_order) values
    (v_ms, 'Học nội quy công ty', 'Ghi lại 3 quy định bạn thấy quan trọng nhất.', c_rules, v_admin, 0),
    (v_ms, 'Nhận tài khoản và thiết bị', 'Liệt kê tài khoản, thiết bị đã nhận.', null, v_admin, 1);

  insert into public.training_milestones (path_id, title, due_days, sort_order) values (v_path, 'An toàn và công cụ', 3, 1) returning id into v_ms;
  insert into public.training_path_steps (milestone_id, title, instructions, course_id, approver_id, sort_order) values
    (v_ms, 'Học an toàn lao động', 'Chỉ ra lối thoát hiểm và vị trí bình chữa cháy.', c_safety, v_admin, 0),
    (v_ms, 'Dùng phần mềm nhân sự', 'Chấm công một ngày và gửi thử một đơn.', c_tools, v_admin, 1);

  insert into public.training_milestones (path_id, title, due_days, sort_order) values (v_path, 'Thực hành công việc', 7, 2) returning id into v_ms;
  insert into public.training_path_steps (milestone_id, title, instructions, approver_id, sort_order) values
    (v_ms, 'Làm cùng người hướng dẫn', 'Tóm tắt công việc đã làm trong tuần.', v_admin, 0);

  insert into public.training_milestones (path_id, title, due_days, sort_order) values (v_path, 'Đánh giá hội nhập', 14, 3) returning id into v_ms;
  insert into public.training_path_steps (milestone_id, title, instructions, approver_id, sort_order) values
    (v_ms, 'Trao đổi với quản lý', 'Nêu điểm đã làm được và điều cần hỗ trợ.', v_admin, 0);

  -- Lộ trình 2: còn là bản nháp, để thử sửa.
  insert into public.training_paths (title, description, status, manager_id, created_by)
  values ('Nhân viên bán hàng', 'Từ nắm sản phẩm đến tự bán hàng.', 'draft', v_admin, v_admin)
  returning id into v_path;

  insert into public.training_milestones (path_id, title, due_days, sort_order) values (v_path, 'Kiến thức nền', 3, 0) returning id into v_ms;
  insert into public.training_path_steps (milestone_id, title, instructions, course_id, approver_id, sort_order) values
    (v_ms, 'Học kỹ năng bán hàng', 'Viết một đoạn tư vấn mẫu.', c_sales, v_admin, 0);

  insert into public.training_milestones (path_id, title, due_days, sort_order) values (v_path, 'Thực chiến', 10, 1) returning id into v_ms;
  insert into public.training_path_steps (milestone_id, title, instructions, approver_id, sort_order) values
    (v_ms, 'Tự tư vấn khách hàng', 'Ghi lại 3 tình huống đã gặp.', v_admin, 0);
end $$;

commit;

select t.title, t.status, count(distinct m.id) milestones, count(s.id) steps
from public.training_paths t
join public.training_milestones m on m.path_id = t.id
join public.training_path_steps s on s.milestone_id = m.id
group by t.id order by t.title;
select title, status from public.training_courses order by title;
