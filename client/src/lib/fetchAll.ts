// Máy chủ chỉ trả tối đa 1.000 dòng mỗi lần và cắt im lặng. Bảng có thể dài hơn
// thế phải tải theo đợt; câu hỏi cần sắp theo một khoá duy nhất để các đợt không
// trùng hay sót dòng.
const PAGE = 1000;

export async function fetchAll<E = { message: string }>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: E | null }>,
): Promise<{ data: any[] | null; error: E | null }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const all: unknown[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) return { data: null, error };
    const rows = (data ?? []) as unknown[];
    all.push(...rows);
    if (rows.length < PAGE) return { data: all, error: null };
  }
}
