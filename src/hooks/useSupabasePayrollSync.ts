import { useCallback, useEffect, useState } from 'react';
import { getSupabaseClient } from '@/lib/supabase';

export interface EmployeeDbRow {
  id: string;
  emp_code: string;
  full_name: string;
  department: string;
  emp_type: string;
  base_rate: number;
  diligence_allowance: number;
  has_sso: boolean;
  tax_withholding: number;
  bank_name?: string | null;
  bank_account?: string | null;
  payment_channel?: string | null;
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

      if (findErr) {
        console.error('find attendance_log error:', findErr);
        return findErr;
      }

      const { error } = existing?.id
        ? await supabase
          .from('attendance_logs')
          .update(log)
          .eq('id', existing.id)
        : await supabase
          .from('attendance_logs')
          .insert(log);

      if (error) {
        console.error('save attendance_log error:', error);
        return error;
      }

      await fetchAll();
      return null;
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