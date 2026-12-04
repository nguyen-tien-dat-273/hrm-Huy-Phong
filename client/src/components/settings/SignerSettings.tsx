import { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Dropdown } from '@/components/ui/Dropdown';
import { Input } from '@/components/ui/Input';
import { fetchPayrollSheets } from '@/lib/payrollSheets';
import { SIGNER_DOCUMENTS, kpiSignerKey, sheetSignerKey, signerDocument, type SignerNames } from '@/lib/signers';
import { supabase } from '@/lib/supabase';

/** Họ tên người ký của từng chứng từ: chọn chứng từ rồi điền các ô ký của nó. */
export function SignerSettings({ value, onChange }: { value: SignerNames; onChange: (next: SignerNames) => void }) {
  const [selected, setSelected] = useState(SIGNER_DOCUMENTS[0].key);
  const [sheets, setSheets] = useState<string[]>([]);
  const [units, setUnits] = useState<Array<{ id: string; name: string }>>([]);

  useEffect(() => {
    let alive = true;
    void fetchPayrollSheets().then((rows) => { if (alive) setSheets(rows.map((sheet) => sheet.name)); });
    void supabase.from('organization_units').select('id, name').eq('is_active', true).order('name')
      .then(({ data }) => { if (alive) setUnits((data || []) as Array<{ id: string; name: string }>); });
    return () => { alive = false; };
  }, []);

  /** Chứng từ cố định, bảng lương tự tạo, rồi phiếu KPI theo đơn vị. */
  const documents = useMemo(() => {
    const known = new Set(SIGNER_DOCUMENTS.map((item) => item.key));
    return [
      ...SIGNER_DOCUMENTS.map((item) => ({ key: item.key, label: item.label })),
      ...sheets.filter((name) => !known.has(sheetSignerKey(name))).map((name) => ({ key: sheetSignerKey(name), label: name })),
      ...units.map((unit) => ({ key: kpiSignerKey(unit.id), label: `KPI · ${unit.name}` })),
    ];
  }, [sheets, units]);

  const current = signerDocument(selected);
  const setName = (slot: string, name: string) => onChange({ ...value, [selected]: { ...value[selected], [slot]: name } });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Người ký</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <Dropdown
          value={selected}
          onChange={setSelected}
          aria-label="Chứng từ"
          options={documents.map((item) => {
            const filled = Object.values(value[item.key] ?? {}).some((name) => name.trim());
            return { value: item.key, label: filled ? `${item.label} ✓` : item.label };
          })}
        />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {current.slots.map((slot) => (
            <Input
              key={`${selected}:${slot.key}`}
              label={slot.label}
              placeholder="Họ và tên"
              maxLength={80}
              value={value[selected]?.[slot.key] ?? ''}
              onChange={(event) => setName(slot.key, event.target.value)}
            />
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
