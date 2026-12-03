-- ============================================================================
-- "Làm thêm giờ VC" → một bảng "Làm thêm giờ" cho mọi người có làm thêm.
-- ----------------------------------------------------------------------------
-- Thành viên: ai có dòng "Làm thêm" (LAM_THEM), không riêng tổ vận chuyển. Thêm
-- hai cột "Lễ, CN" và "Sau 22h" vì khối văn phòng tính làm thêm theo hai số này.
-- Người ký đã cấu hình chuyển sang khoá của tên mới.
-- Chạy SAU 20261127100000. Chạy lại được nhiều lần.
-- ============================================================================
update public.payroll_sheets s
set name = 'Làm thêm giờ',
    title = 'BẢNG TÍNH LƯƠNG LÀM THÊM GIỜ',
    require_codes = array['LAM_THEM']::text[],
    columns = (
      select jsonb_agg(x.c order by x.ord, x.sub)
      from (
        select e.c, e.ord, 1 as sub
        from jsonb_array_elements(s.columns) with ordinality as e(c, ord)
        union all
        select v.c, e.ord, v.sub
        from jsonb_array_elements(s.columns) with ordinality as e(c, ord)
        cross join (values
          ('{"group": "Làm thêm theo ngày công", "source": "LINE", "code": "LE_CN", "label": "Lễ, CN", "total": true, "format": "days"}'::jsonb, -1),
          ('{"group": "Làm thêm theo ngày công", "source": "LINE", "code": "SAU_22H", "label": "Sau 22h", "total": true, "format": "days"}'::jsonb, 0)
        ) as v(c, sub)
        where e.c ->> 'code' = 'LAM_THEM'
          and not exists (select 1 from jsonb_array_elements(s.columns) k where k ->> 'code' in ('LE_CN', 'SAU_22H'))
      ) x
    ),
    updated_at = now()
where lower(trim(s.name)) = 'làm thêm giờ vc'
  and not exists (select 1 from public.payroll_sheets o where lower(trim(o.name)) = 'làm thêm giờ');

update public.app_settings
set document_signers = (document_signers - 'sheet:lam them gio vc')
  || jsonb_build_object('sheet:lam them gio',
       coalesce(document_signers -> 'sheet:lam them gio vc', '{}'::jsonb) || coalesce(document_signers -> 'sheet:lam them gio', '{}'::jsonb))
where id = true and document_signers ? 'sheet:lam them gio vc';
