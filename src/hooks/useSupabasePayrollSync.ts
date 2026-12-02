import { useCallback, useEffect, useState } from 'react';
import { getSupabaseClient } from '@/lib/supabase';

export interface EmployeeDbRow {
  id: string;
  emp_code: string | null;
  full_name: string;
  department: string | null;
  position: string | null;
  emp_type: string | null;
  base_rate: number | null;
  diligence_allowance: number | null;
  has_sso: boolean | null;
  tax_withholding: number | null;
  is_active?: boolean | null;
}

export interface AttendanceLogDbRow {
  id?: string;
  employee_id: string;
  work_date: string;
  clock_in: string | null;
  clock_out: string | null;
  status: string | null;
  late_minutes: number | null;
  leave_units: number | null;
  note: string | null;
}

export function useSupabasePayrollSync() {
  const [employees, setEmployees] = useState<EmployeeDbRow[]>([]);
  const [logs, setLogs] = useState<AttendanceLogDbRow[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);

  const fetchAll = useCallback(async () => {
    const supabase = getSupabaseClient();
    const [{ data: empData, error: empError }, { data: logData, error: logError }] =
      await Promise.all([
        supabase.from('employees').select('*').order('created_at', { ascending: true }),
        supabase.from('attendance_logs').select('*').order('work_date', { ascending: true }),
      ]);

    if (empError) console.error('fetch employees error:', empError);
    if (logError) console.error('fetch attendance_logs error:', logError);

    if (!empError && empData) setEmployees(empData as EmployeeDbRow[]);
    if (!logError && logData) setLogs(logData as AttendanceLogDbRow[]);
    setIsLoaded(true);
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const upsertEmployee = useCallback(
    async (emp: EmployeeDbRow) => {
      const supabase = getSupabaseClient();
      const { error } = await supabase
        .from('employees')
        .upsert(emp, { onConflict: 'id' });
      if (!error) {
        await fetchAll();
      }
      return error;
    },
    [fetchAll]
  );

  const upsertLog = useCallback(
    async (log: AttendanceLogDbRow) => {
      const supabase = getSupabaseClient();
      const { data: existing, error: findErr } = await supabase
        .from('attendance_logs')
        .select('id')
        .eq('employee_id', log.employee_id)
        .eq('work_date', log.work_date)
        .maybeSingle();

      if (findErr) return findErr;

      const payloadToSave = existing?.id ? { ...log, id: existing.id } : log;
      const { error } = await supabase
        .from('attendance_logs')
        .upsert(payloadToSave, { onConflict: 'id' });

      if (!error) {
        await fetchAll();
      }
      return error;
    },
    [fetchAll]
  );

  return {
    employees,
    logs,
    isLoaded,
    fetchAll,
    upsertEmployee,
    upsertLog,
  };
}