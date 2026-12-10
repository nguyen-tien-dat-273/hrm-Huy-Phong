// File Excel nhập số liệu tháng: cột A mã người (ẩn), cột B họ tên, mỗi đầu mục
// nhập tay một cột có tiêu đề "Tên [MÃ]".

type Needed = ReadonlyMap<string, ReadonlySet<string>>;

export function buildInputTable(
  people: ReadonlyArray<{ id: string; name: string }>,
  items: ReadonlyArray<{ code: string; name: string }>,
  needed: Needed,
  valueOf: (userId: string, code: string) => string,
): Array<Array<string | number>> {
  return [
    ['Mã', 'Họ tên', ...items.map((item) => `${item.name} [${item.code}]`)],
    ...people.filter((person) => needed.has(person.id)).map((person) => [
      person.id, person.name,
      ...items.map((item) => (needed.get(person.id)?.has(item.code) ? valueOf(person.id, item.code).replace('.', ',') : '')),
    ]),
  ];
}

/** Trả số theo khoá "người|mã", cùng dạng chữ với ô gõ tay. Ô trống không đụng tới. */
export function readInputTable(table: ReadonlyArray<ReadonlyArray<unknown>>, needed: Needed) {
  const codes = (table[0] ?? []).map((cell) => /\[([A-Z][A-Z0-9_]*)\]\s*$/.exec(String(cell ?? ''))?.[1]);
  if (!codes.some(Boolean)) throw new Error('File không đúng mẫu — bấm "File mẫu" để tải.');
  const values: Record<string, string> = {};
  let skipped = 0;
  for (const row of table.slice(1)) {
    const userId = String(row[0] ?? '');
    codes.forEach((code, i) => {
      const raw = row[i];
      if (!code || raw == null || String(raw).trim() === '') return;
      const text = typeof raw === 'number' ? String(raw).replace('.', ',') : String(raw).trim();
      if (!needed.get(userId)?.has(code) || !/^-?(\d{1,3}(\.\d{3})+|\d+)([.,]\d+)?$/.test(text)) { skipped += 1; return; }
      values[`${userId}|${code}`] = text;
    });
  }
  return { values, skipped };
}
