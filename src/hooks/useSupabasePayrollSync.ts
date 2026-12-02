import { useCallback, useEffect, useState } from 'react';
import { getSupabaseClient } from '@/lib/supabase';

export type EmployeeRecord = {
  id: string;
  employee_code?: string | null;
  name: string;
  position?: string | null;
  base_salary?: number | null;
};

export type LogRecord = {
  id?: string;
  employee_id?: string | null;
  log_date?: string | null;
  status?: string | null;
  note?: string | null;
  payload?: Record<string, unknown> | null;
};

export function useSupabasePayrollSync() {
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [logs, setLogs] = useState<LogRecord[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);

  const fetchAll = useCallback(async () => {
    const supabase = getSupabaseClient();

    const [{ data: empData, error: empError }, { data: logData, error: logError }] =
      await Promise.all([
        supabase.from('employees').select('*'),
        supabase.from('attendance_logs').select('*'),
      ]);

    if (!empError && empData) setEmployees(empData);
    if (!logError && logData) setLogs(logData);
    setIsLoaded(true);
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const upsertEmployee = useCallback(
    async (emp: EmployeeRecord) => {
      const supabase = getSupabaseClient();
      const { error } = await supabase.from('employees').upsert(emp);
      if (!error) {
        await fetchAll();
      }
      return error;
    },
    [fetchAll]
  );

  const upsertLog = useCallback(
    async (log: LogRecord) => {
      const supabase = getSupabaseClient();
      const { error } = await supabase.from('attendance_logs').upsert(log);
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