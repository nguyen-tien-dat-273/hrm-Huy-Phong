import { CircleAlert, CircleCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { FormActions } from '@/components/ui/FormActions';
import { Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';

export interface ChecklistItem {
  ok: boolean;
  blocking: boolean;
  label: string;
  hint?: string;
}

/** Danh sách kiểm tra trước khi khoá kỳ lương. */
export function PreLockChecklistDialog({ open, onClose, items }: {
  open: boolean; onClose: () => void; items: readonly ChecklistItem[];
}) {
  return (
    <Modal square open={open} onClose={onClose} title="Kiểm tra trước khi khoá kỳ" size="lg">
      <ul className="space-y-2.5">
        {items.map((item) => (
          <li key={item.label} className="flex items-start gap-2.5 text-sm">
            {item.ok
              ? <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              : <CircleAlert className={`mt-0.5 h-4 w-4 shrink-0 ${item.blocking ? 'text-red-500' : 'text-amber-500'}`} />}
            <span className={item.ok ? 'text-slate-600' : item.blocking ? 'font-semibold text-red-700' : 'text-amber-800'}>
              {item.label}
              {!item.ok && <span className="block text-xs font-normal">{item.hint}</span>}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs text-slate-600">
        Mục <span className="font-semibold text-red-600">đỏ</span> chặn khoá kỳ; mục <span className="font-semibold text-amber-600">vàng</span> chỉ là nhắc.
      </p>
    </Modal>
  );
}

/** Rút kỳ lương về "Đã tính" để sửa; bắt buộc có lý do. */
export function WithdrawRunDialog({ open, onClose, reason, setReason, onSubmit }: {
  open: boolean; onClose: () => void; reason: string; setReason: (value: string) => void; onSubmit: () => void;
}) {
  return (
    <Modal square open={open} onClose={onClose} title="Rút kỳ lương về để sửa" size="md">
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
        <p className="text-sm text-slate-600">Kỳ sẽ về trạng thái <strong>Đã tính</strong>; sửa xong phải tính lại và khoá lại bằng 2FA.</p>
        <Textarea className=""
          label="Lý do rút lại"
          required
          rows={3}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          error={reason && reason.trim().length < 3 ? 'Ít nhất 3 ký tự.' : undefined}
        />
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>Huỷ</Button>
          <Button type="submit" variant="danger" disabled={reason.trim().length < 3}>Rút lại</Button>
        </FormActions>
      </form>
    </Modal>
  );
}

/** Ghi chú in ở cuối bảng lương. `draft === null` là đang đóng. */
export function FooterNoteDialog({ draft, setDraft, saving, onSave }: {
  draft: string | null; setDraft: (value: string | null) => void; saving: boolean; onSave: () => void;
}) {
  return (
    <Modal open={draft != null} onClose={() => setDraft(null)} title="Ghi chú cuối bảng" size="lg" square>
      <Textarea rows={8} aria-label="Ghi chú cuối bảng" value={draft ?? ''} onChange={(event) => setDraft(event.target.value)} />
      <FormActions>
        <Button variant="outline" square onClick={() => setDraft(null)}>Huỷ</Button>
        <Button square disabled={saving} onClick={onSave}>Lưu</Button>
      </FormActions>
    </Modal>
  );
}
