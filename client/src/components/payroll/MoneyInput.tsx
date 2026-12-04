// ============================================================================
// Ô nhập giá trị số của phân hệ lương.
// ----------------------------------------------------------------------------
// - Tiền (`money`): tự chia dấu "." mỗi 3 chữ số khi gõ. Gõ chữ số ĐẦU TIÊN thì
//   ô tự điền sẵn "000" phía sau và để con trỏ ngay sau số vừa gõ: gõ 5 ra
//   5.000, gõ tiếp 2 ra 52.000, 5 ra 525.000, 0 ra 5.250.000 — số tiền thường
//   là bội của nghìn nên không phải gõ lại ba số 0. Cần số lẻ thì xoá các số 0
//   phía sau (phím Delete hoặc Backspace), ô không tự điền lại giữa chừng.
// - Số thường (tỷ lệ, hệ số, số lượng…): giữ nguyên chữ đang gõ, "," là dấu thập phân.
//
// Ô giữ CHUỖI khi đang gõ: ép về số mỗi lần gõ thì xoá hết ô là nhảy về 0 và
// không gõ tiếp được.
// ============================================================================

import { useEffect, useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { inputClass } from '@/components/ui/Input';
import { stripLeadingZeros } from '@/lib/numericFocus';

const GROUPED = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 6 });

/** Chia nhóm hàng nghìn cho phần nguyên, giữ nguyên phần thập phân đang gõ. */
function groupDigits(raw: string): string {
  const negative = raw.startsWith('-');
  const body = raw.replace(/[^\d,]/g, '');
  const comma = body.indexOf(',');
  const integer = (comma < 0 ? body : body.slice(0, comma)).replace(/^0+(?=\d)/, '');
  const decimal = comma < 0 ? null : body.slice(comma + 1).replace(/,/g, '');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negative ? '-' : ''}${grouped}${decimal === null ? '' : `,${decimal}`}`;
}

function parseText(text: string, money: boolean): number {
  const trimmed = text.trim();
  if (trimmed === '' || trimmed === '-') return Number.NaN;
  if (money) return Number(trimmed.replace(/\./g, '').replace(',', '.'));
  const normalized = /^\d{1,3}(\.\d{3})+$/.test(trimmed) ? trimmed.replace(/\./g, '') : trimmed.replace(',', '.');
  return Number(normalized);
}

function textOf(value: number, money: boolean): string {
  if (!Number.isFinite(value)) return '';
  return money ? GROUPED.format(value) : String(value).replace('.', ',');
}

const digitsOf = (text: string) => text.replace(/\D/g, '');

interface MoneyInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'size'> {
  value: number;
  onChange: (value: number) => void;
  /** Giá trị là tiền: chia dấu "." hàng nghìn và tự điền sẵn 000 khi gõ số đầu. */
  money?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  /** Cỡ ô cao bằng ô nhập của form (còn lại là cỡ ô trong bảng). */
  large?: boolean;
  /** Có nhãn thì vẽ như ô nhập của form (canh trái, cao bằng Input). */
  label?: string;
  /** Bỏ kiểu mặc định, chỉ dùng `className` — cho ô trong bảng đã có kiểu riêng. */
  bare?: boolean;
}

export function MoneyInput({
  value, onChange, money = false, disabled = false, invalid = false, large = false, label, bare = false, className = '', id, ...rest
}: MoneyInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  /** `min={0}` trở lên thì không nhận dấu trừ. */
  const allowNegative = rest.min === undefined || Number(rest.min) < 0;
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(() => textOf(value, money));
  /** Số chữ số nằm trước con trỏ — để giữ con trỏ đúng chỗ sau khi chen dấu ".". */
  const caretDigits = useRef<number | null>(null);
  const [tick, setTick] = useState(0);

  // Giá trị đổi từ bên ngoài (nạp lại, đổi bộ) thì dựng lại chữ; đang gõ dở thì giữ.
  useEffect(() => {
    setText((current) => {
      const parsed = parseText(current, money);
      if (current.trim() !== '' && parsed === value) return current;
      return textOf(value, money);
    });
  }, [value, money]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    const digits = caretDigits.current;
    if (!input || digits === null) return;
    caretDigits.current = null;
    let seen = 0;
    let position = 0;
    while (position < text.length && seen < digits) {
      if (/\d/.test(text[position])) seen += 1;
      position += 1;
    }
    input.setSelectionRange(position, position);
  }, [text, tick]);

  const commit = (next: string) => {
    setText(next);
    setTick((current) => current + 1);
    onChange(parseText(next, money));
  };

  const handleMoneyChange = (input: HTMLInputElement, inputType: string) => {
    const raw = input.value;
    const caret = input.selectionStart ?? raw.length;
    const negative = allowNegative && raw.trim().startsWith('-');
    let body = raw.replace(/[^\d,]/g, '');
    const comma = body.indexOf(',');
    let digitsBefore = digitsOf(raw.slice(0, caret)).length;

    if (comma < 0) {
      const previous = digitsOf(text);
      // Xoá trúng một dấu "." thì số không đổi: xoá luôn chữ số kề bên cho người dùng thấy ô chạy.
      if (inputType.startsWith('delete') && body.length === previous.length && body.length > 0) {
        const index = inputType === 'deleteContentForward' ? digitsBefore : digitsBefore - 1;
        if (index >= 0 && index < body.length) {
          body = body.slice(0, index) + body.slice(index + 1);
          digitsBefore = index;
        }
      }
      body = body.replace(/^0+(?=\d)/, '');
      digitsBefore = Math.min(digitsBefore, body.length);
      // Chữ số đầu tiên vừa gõ vào ô trống: điền sẵn 000 phía sau, con trỏ đứng trước ba số 0.
      if (inputType === 'insertText' && /^[1-9]$/.test(body)) body += '000';
    }
    caretDigits.current = digitsBefore;
    commit(groupDigits(`${negative ? '-' : ''}${body}`));
  };

  const field = (
    <input
      {...rest}
      id={inputId}
      ref={inputRef}
      type="text"
      inputMode="decimal"
      value={text}
      disabled={disabled}
      aria-invalid={invalid}
      onChange={(event) => {
        const input = event.target;
        if (money) {
          handleMoneyChange(input, (event.nativeEvent as InputEvent).inputType ?? '');
        } else {
          commit(stripLeadingZeros(input.value.replace(allowNegative ? /[^\d.,-]/g : /[^\d.,]/g, '')));
        }
      }}
      className={bare ? className : label ? inputClass(invalid ? 'invalid' : undefined, `tabular-nums ${className}`) : `w-full border-2 bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 placeholder:text-slate-600 dark:placeholder:text-slate-600 text-right font-mono text-sm font-bold tabular-nums outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-50 dark:disabled:bg-slate-900/50 disabled:text-slate-600 dark:disabled:text-slate-400 ${
        large ? 'h-11 rounded-md px-3.5 shadow-sm' : 'h-9 rounded-md px-2.5'
      } ${invalid ? 'border-red-400 dark:border-red-500' : 'hover:border-slate-400 dark:hover:border-slate-500'} ${className}`}
    />
  );
  if (!label) return field;
  return (
    <div className="w-full">
      <label htmlFor={inputId} className="block text-sm font-bold text-slate-800 dark:text-slate-200 mb-1.5">{label}{rest.required && <span className="ml-1 text-red-500" aria-hidden="true">*</span>}</label>
      {field}
    </div>
  );
}

/** Đơn vị tiền — ô giá trị được chia dấu "." và tự điền sẵn 000. */
export const isMoneyUnit = (unit: string | null | undefined) => !!unit && unit.startsWith('VND');

/** Chuỗi trong form → số cho MoneyInput (ô trống = NaN). Chuỗi lưu dạng "1500000" hoặc "1.5". */
export const numberOf = (text: string) => (text.trim() === '' ? Number.NaN : Number(text));
/** Số từ MoneyInput → chuỗi trong form. */
export const stringOf = (value: number) => (Number.isFinite(value) ? String(value) : '');

const COUNT_CODE = /(^|_)(PCT|TY_LE|HE_SO|HOURS|DAYS|COUNT|MINUTES|SO_LAN|SO_CONG|SO_NGAY|SO_GIO)(_|$)|^(OT_|KPI|CONG)/i;
const COUNT_NAME = /^(số (công|lần|ngày|giờ|phút|lượng|người)|hệ số|tỷ lệ|công )|%/i;

/**
 * Đầu mục lương này có phải số tiền không. Dòng cộng / trừ là tiền; số công,
 * số lần, tỷ lệ, hệ số thì không (điền sẵn 000 vào đó là sai số).
 */
export function isMoneyItem(code: string, name: string, kind?: string, current?: number): boolean {
  if (COUNT_CODE.test(code) || COUNT_NAME.test(name.trim())) return false;
  if (kind === 'EARNING' || kind === 'DEDUCTION') return true;
  // Dòng trung gian đang mang số nhỏ (tỷ lệ, số công…) thì không coi là tiền.
  return !current || Math.abs(current) >= 1000;
}

/** Đơn vị đo gõ tay của tiêu chí KPI có phải đồng không. */
export const isDongText = (unit: string | null | undefined) => /^(đ|đồng|vnđ|vnd)$/i.test((unit ?? '').trim());
