'use client';

import React, { useState } from 'react';
import Papa from 'papaparse';
import { supabase } from '@/lib/supabase';

type EmployeeCodeRow = {
  id: string;
  emp_code: string | null;
};

type CsvAttendanceRow = {
  emp_code?: string;
  work_date?: string;
  clock_in?: string;
  clock_out?: string;
  status?: string;
  late_minutes?: string | number;
  leave_hours?: string | number;
  leave_days?: string | number;
  note?: string;
};

export default function CsvImporter({ onSuccess }: { onSuccess: () => void }) {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setLoading(true);
    setMessage('กำลังอ่านไฟล์และนำเข้าข้อมูล...');

    Papa.parse<CsvAttendanceRow>(file, {
      header: true,
      skipEmptyLines: true,
      complete: async (results) => {
        try {
          const { data: employees, error: empError } = await supabase
            .from('employees')
            .select('id, emp_code');
          if (empError) throw empError;

          const empRows = (employees ?? []) as EmployeeCodeRow[];
          const empMap = new Map<string, string>();
          for (const emp of empRows) {
            if (emp.emp_code) {
              empMap.set(String(emp.emp_code).trim(), String(emp.id));
            }
          }

          const recordsToUpsert = results.data
            .map((row) => {
              const code = row.emp_code ? String(row.emp_code).trim() : '';
              const empId = code ? empMap.get(code) : undefined;
              if (!empId) return null;

              return {
                employee_id: empId,
                work_date: row.work_date ? String(row.work_date).trim() : null,
                clock_in: row.clock_in ? String(row.clock_in).trim() : null,
                clock_out: row.clock_out ? String(row.clock_out).trim() : null,
                status: row.status ? String(row.status).trim() : 'PRESENT',
                late_minutes: Number(row.late_minutes || 0),
                leave_hours: Number(row.leave_hours || 0),
                leave_days: Number(row.leave_days || 0),
                note: row.note ? String(row.note).trim() : 'นำเข้าจาก CSV',
              };
            })
            .filter((item): item is NonNullable<typeof item> => item !== null);

          if (recordsToUpsert.length === 0) {
            throw new Error('ไม่พบรหัสพนักงานที่ตรงกับในระบบ หรือรูปแบบไฟล์ไม่ถูกต้อง');
          }

          const { error: upsertError } = await supabase
            .from('attendance_logs')
            .upsert(recordsToUpsert, { onConflict: 'employee_id,work_date' });

          if (upsertError) throw upsertError;

          setMessage(`นำเข้าข้อมูลสำเร็จจำนวน ${recordsToUpsert.length} รายการ`);
          onSuccess();
        } catch (err: unknown) {
          const errMsg = err instanceof Error ? err.message : String(err);
          setMessage(`เกิดข้อผิดพลาด: ${errMsg}`);
        } finally {
          setLoading(false);
        }
      },
    });
  };

  return (
    <div className="p-4 border rounded-lg bg-white shadow-sm">
      <h3 className="font-semibold text-gray-800 mb-2">นำเข้าข้อมูลเวลาทำงาน (CSV)</h3>
      <p className="text-xs text-gray-500 mb-3">
        หัวตาราง: <code>emp_code, work_date, clock_in, clock_out, status, late_minutes, leave_hours, leave_days</code>
      </p>
      <input
        type="file"
        accept=".csv"
        onChange={handleFileUpload}
        disabled={loading}
        className="block w-full text-sm text-gray-600 file:mr-4 file:py-2 file:px-4 file:rounded file:border-0 file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
      />
      {message && <p className="mt-2 text-sm text-blue-600 font-medium">{message}</p>}
    </div>
  );
}