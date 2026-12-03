'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  LayoutGrid,
  Users,
  Clock,
  Calendar as CalendarIcon,
  History,
  Plus,
  Search,
  Upload,
  Download,
  ChevronLeft,
  ChevronRight,
  CalendarCheck,
  FileText,
  Pencil,
  Trash2,
  X,
  CheckCircle2,
  Printer,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useSupabasePayrollSync } from '@/hooks/useSupabasePayrollSync';
import { getSupabaseClient } from '@/lib/supabase';

// ============================================================================
// TYPES & INTERFACES
// ============================================================================
export type EmploymentType = 'monthly' | 'daily';

export interface Employee {
  id: string;
  empCode: string;
  name: string;
  department: string;
  type: EmploymentType;
  rate: number;
  diligenceBonus: number;
  ssoEnabled: boolean;
  whtAmount: number;
  bankName?: string;
  bankAccount?: string;
  paymentChannel?: string;
}

export type AttendanceStatus =
  | 'present'
  | 'late'
  | 'absent'
  | 'personal'
  | 'sick_nocert'
  | 'sick_cert'
  | 'vacation'
  | 'holiday';

export interface DailyLog {
  status: AttendanceStatus;
  clockIn?: string;
  clockOut?: string;
  lateMinutes?: number;
  leaveHours?: number;
  note?: string;
}

export type AttendanceLogsMap = Record<string, DailyLog>;

export interface EmployeePayrollRow {
  employee: Employee;
  presentDays: number;
  lateDays: number;
  lateMinutesTotal: number;
  absentDays: number;
  personalLeaveDays: number;
  sickNoCertDays: number;
  paidLeaveDays: number;
  basePay: number;
  diligenceEarned: number;
  absentDeduction: number;
  lateDeduction: number;
  leaveDeduction: number;
  grossPay: number;
  ssoDeduction: number;
  whtDeduction: number;
  netPay: number;
}

type ActiveSection = 'dashboard' | 'employees' | 'timelogs' | 'calendar' | 'history';

// ============================================================================
// CONSTANTS & INITIAL SEED DATA (2026)
// ============================================================================
const THAI_MONTHS = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================
function getDaysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function formatDateStr(year: number, monthIndex: number, day: number): string {
  const mm = String(monthIndex + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

function makeLogKey(empId: string, dateStr: string): string {
  return `${empId}_${dateStr}`;
}

function parseLateMinutes(clockIn?: string): number {
  if (!clockIn) return 0;
  const [hhStr, mmStr] = clockIn.split(':');
  const hh = parseInt(hhStr, 10);
  const mm = parseInt(mmStr, 10);
  if (isNaN(hh) || isNaN(mm)) return 0;
  const totalMins = hh * 60 + mm;
  const startThreshold = 9 * 60; // 09:00 น.
  return totalMins > startThreshold ? totalMins - startThreshold : 0;
}

function formatTHB(num: number): string {
  const hasDecimal = Math.abs(num % 1) > 0.001;
  return num.toLocaleString('en-US', {
    minimumFractionDigits: hasDecimal ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

function calculateEmployeePayroll(
  emp: Employee,
  year: number,
  monthIndex: number,
  logs: AttendanceLogsMap
): EmployeePayrollRow {
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();

  let presentDays = 0;
  let lateDays = 0;
  let latePenaltyDays = 0;
  let lateMinutesTotal = 0;
  let absentDays = 0;
  let personalLeaveDays = 0;
  let sickNoCertDays = 0;
  let paidLeaveDays = 0;
  let unpaidLeaveHoursTotal = 0;

  for (let d = 1; d <= daysInMonth; d++) {
    const dateObj = new Date(year, monthIndex, d);
    const dayOfWeek = dateObj.getDay();
    const isSunday = dayOfWeek === 0;
    const dateStr = formatDateStr(year, monthIndex, d);
    const log = logs[makeLogKey(emp.id, dateStr)];

    if (!log) {
      // รายเดือน: วันจันทร์-เสาร์ที่ไม่มีบันทึก ถือว่ามาทำงานตามปกติ
      // รายวัน: ไม่นับวันที่ไม่มีการตอกบัตร/บันทึก
      if (!isSunday && emp.type === 'monthly') {
        presentDays += 1;
      }
      continue;
    }

    switch (log.status) {
      case 'present':
      case 'late': {
        const minsLate = log.clockIn
          ? parseLateMinutes(log.clockIn)
          : (log.lateMinutes ?? (log.status === 'late' ? 35 : 0));

        if (minsLate > 0 || log.status === 'late') {
          lateDays += 1;
          lateMinutesTotal += minsLate > 0 ? minsLate : 1;
          if (minsLate > 30) {
            latePenaltyDays += 1;
          }
        }
        // นับทุกวันที่ตอกบัตร/ลงสถานะว่ามาทำงาน (ปกติ + มาสาย) เป็น 1 วันเต็ม
        presentDays += 1;
        break;
      }
      case 'absent':
        absentDays += 1;
        break;
      case 'personal': {
        const hrs = Math.min(8, Math.max(0.25, log.leaveHours ?? 8));
        personalLeaveDays += hrs / 8;
        if (emp.type === 'monthly') {
          unpaidLeaveHoursTotal += hrs;
        } else {
          // รายวัน: ลาไป hrs ชม. -> เวลาทำงานที่เหลือคือ (8 - hrs) ชม. คิดเป็น (8 - hrs) / 8 วัน
          if (hrs < 8) {
            presentDays += (8 - hrs) / 8;
          }
        }
        break;
      }
      case 'sick_nocert': {
        const hrs = Math.min(8, Math.max(0.25, log.leaveHours ?? 8));
        sickNoCertDays += hrs / 8;
        if (emp.type === 'monthly') {
          unpaidLeaveHoursTotal += hrs;
        } else {
          if (hrs < 8) {
            presentDays += (8 - hrs) / 8;
          }
        }
        break;
      }
      case 'holiday':
        if (emp.type === 'monthly') {
          presentDays += 1;
        }
        break;
    }
  }

  // ปัดทศนิยม 2 ตำแหน่งกันเลข 7.750000000000001
  presentDays = Math.round(presentDays * 100) / 100;
  personalLeaveDays = Math.round(personalLeaveDays * 100) / 100;
  sickNoCertDays = Math.round(sickNoCertDays * 100) / 100;
  paidLeaveDays = Math.round(paidLeaveDays * 100) / 100;

  const dailyRate = emp.type === 'monthly' ? emp.rate / 30 : emp.rate;
  const hourlyRate = dailyRate / 8;

  // รายวัน: ค่าแรงฐาน = วันมาทำงานจริง (ตามการตอกบัตร/สถานะ) x ค่าแรงรายวัน
  // รายเดือน: ค่าแรงฐาน = เงินเดือนเต็ม แล้วไปหักตามยอดขาด/ลา/สาย
  const basePay = emp.type === 'monthly' ? emp.rate : presentDays * emp.rate;
  const absentDeduction = emp.type === 'monthly' ? absentDays * dailyRate : 0;
  const lateDeduction = latePenaltyDays * 2 * hourlyRate;
  const leaveDeduction =
    emp.type === 'monthly' ? unpaidLeaveHoursTotal * hourlyRate : 0;

  const qualifiedDiligence =
    lateDays === 0 &&
    lateMinutesTotal === 0 &&
    absentDays === 0 &&
    unpaidLeaveHoursTotal === 0 &&
    personalLeaveDays === 0 &&
    sickNoCertDays === 0;
  const diligenceEarned = qualifiedDiligence ? emp.diligenceBonus : 0;

  const grossPay = Math.max(
    0,
    basePay - absentDeduction - lateDeduction - leaveDeduction + diligenceEarned
  );

  const ssoBase =
    emp.type === 'monthly'
      ? Math.min(17500, Math.max(1650, emp.rate))
      : Math.min(17500, Math.max(1650, basePay));
  const ssoDeduction =
    emp.ssoEnabled && grossPay > 0 ? Math.round(ssoBase * 0.05) : 0;

  const whtDeduction = emp.whtAmount || 0;
  const netPay = Math.max(0, grossPay - ssoDeduction - whtDeduction);

  return {
    employee: emp,
    presentDays,
    lateDays,
    lateMinutesTotal,
    absentDays,
    personalLeaveDays,
    sickNoCertDays,
    paidLeaveDays,
    basePay,
    absentDeduction,
    lateDeduction,
    leaveDeduction,
    diligenceEarned,
    grossPay,
    ssoDeduction,
    whtDeduction,
    netPay,
  };
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================
export default function PayFlowPage() {
  const YEAR = 2026;

  const [activeSection, setActiveSection] = useState<ActiveSection>('dashboard');
  const [selectedMonth, setSelectedMonth] = useState<number>(11);

  const {
    employees: dbEmployees,
    logs: dbLogs,
    isLoaded,
    fetchAll,
    upsertEmployee,
    upsertLog,
  } = useSupabasePayrollSync();

  const [toast, setToast] = useState<string | null>(null);
  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  }, []);

  const employees: Employee[] = useMemo(() => {
    if (!dbEmployees) return [];
    return dbEmployees.map((row) => ({
      id: String(row.id),
      empCode: row.emp_code ?? String(row.id),
      name: row.full_name,
      department: row.department ?? 'General',
      type: row.emp_type === 'daily' ? 'daily' : 'monthly',
      rate: Number(row.base_rate ?? 0),
      diligenceBonus: Number(row.diligence_allowance ?? 500),
      ssoEnabled: row.has_sso ?? true,
      whtAmount: Number(row.tax_withholding ?? 0),
      bankName: row.bank_name ?? undefined,
      bankAccount: row.bank_account ?? undefined,
      paymentChannel: row.payment_channel ?? undefined,
    }));
  }, [dbEmployees]);

  const logs: AttendanceLogsMap = useMemo(() => {
    const map: AttendanceLogsMap = {};
    for (const row of dbLogs || []) {
      const empId = String(row.employee_id ?? '');
      const dateStr = String(row.work_date ?? '');
      if (!empId || !dateStr) continue;
      const validStatus: AttendanceStatus =
        row.status === 'present' ||
          row.status === 'late' ||
          row.status === 'absent' ||
          row.status === 'personal' ||
          row.status === 'sick_nocert' ||
          row.status === 'sick_cert' ||
          row.status === 'vacation' ||
          row.status === 'holiday'
          ? row.status
          : 'present';
      map[makeLogKey(empId, dateStr)] = {
        status: validStatus,
        clockIn: row.clock_in ? String(row.clock_in).slice(0, 5) : undefined,
        clockOut: row.clock_out ? String(row.clock_out).slice(0, 5) : undefined,
        lateMinutes: row.late_minutes !== null && row.late_minutes !== undefined ? Number(row.late_minutes) : undefined,
        leaveHours: row.leave_units !== null && row.leave_units !== undefined ? Number(row.leave_units) : undefined,
        note: row.note ?? undefined,
      };
    }
    return map;
  }, [dbLogs]);

  const persistEmployee = useCallback(
    async (emp: Employee) => {
      const error = await upsertEmployee({
        id: emp.id,
        emp_code: emp.empCode,
        full_name: emp.name,
        department: emp.department || 'General',
        emp_type: emp.type,
        base_rate: emp.rate,
        diligence_allowance: emp.diligenceBonus,
        has_sso: emp.ssoEnabled,
        tax_withholding: emp.whtAmount,
        bank_name: emp.bankName || null,
        bank_account: emp.bankAccount || null,
        payment_channel: emp.paymentChannel || 'bank_transfer',
      });
      if (error) {
        console.error('Failed to save employee:', error);
        notify(`บันทึกพนักงานไม่สำเร็จ: ${error.message}`);
        return false;
      }
      return true;
    },
    [upsertEmployee, notify]
  );
  const persistLog = useCallback(
    async (empId: string, dateStr: string, val: DailyLog | null) => {
      const supabase = getSupabaseClient();
      if (!val) {
        const { error } = await supabase
          .from('attendance_logs')
          .delete()
          .eq('employee_id', empId)
          .eq('work_date', dateStr);
        if (error) {
          notify(`ลบข้อมูลตอกบัตรไม่สำเร็จ: ${error.message}`);
          return false;
        }
        await fetchAll();
        return true;
      }
      const error = await upsertLog({
        employee_id: empId,
        work_date: dateStr,
        clock_in: val.clockIn ? (val.clockIn.length === 5 ? `${val.clockIn}:00` : val.clockIn) : null,
        clock_out: val.clockOut ? (val.clockOut.length === 5 ? `${val.clockOut}:00` : val.clockOut) : null,
        status: val.status,
        late_minutes: val.lateMinutes ?? 0,
        leave_units: val.leaveHours ?? 0,
        note: val.note ?? null,
      });
      if (error) {
        console.error('Failed to save attendance log:', error);
        notify(`บันทึกตอกบัตรไม่สำเร็จ: ${error.message}`);
        return false;
      }
      return true;
    },
    [upsertLog, fetchAll, notify]
  );

  const [empSearch, setEmpSearch] = useState<string>('');
  const [empFilterType, setEmpFilterType] = useState<'all' | 'monthly' | 'daily'>('all');

  const [logSearch, setLogSearch] = useState<string>('');
  const [logStatusFilter, setLogStatusFilter] = useState<'all' | 'normal' | 'late' | 'absent' | 'leave'>('all');
  const [missingDayPolicy, setMissingDayPolicy] = useState<'keep' | 'present'>('keep');

  const [calendarEmpId, setCalendarEmpId] = useState<string>('');
  const [editingCalendarDay, setEditingCalendarDay] = useState<number | null>(null);
  const [showCalendarSalary, setShowCalendarSalary] = useState<boolean>(false);

  useEffect(() => {
    if (employees.length > 0 && !employees.some((e) => e.id === calendarEmpId)) {
      setCalendarEmpId(employees[0].id);
    }
  }, [employees, calendarEmpId]);

  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);
  const [payslipRow, setPayslipRow] = useState<EmployeePayrollRow | null>(null);

  const [newEmp, setNewEmp] = useState<Omit<Employee, 'id'>>({
    empCode: '680025',
    name: '',
    department: 'Sale',
    type: 'monthly',
    rate: 25000,
    diligenceBonus: 500,
    ssoEnabled: true,
    whtAmount: 300,
  });

  const empImportRef = useRef<HTMLInputElement | null>(null);
  const logImportRef = useRef<HTMLInputElement | null>(null);

  const payrollRows = useMemo(() => {
    return employees.map((emp) => calculateEmployeePayroll(emp, YEAR, selectedMonth, logs));
  }, [employees, selectedMonth, logs]);

  const dashTotals = useMemo(() => {
    return payrollRows.reduce(
      (acc, r) => ({
        netPay: acc.netPay + r.netPay,
        grossPay: acc.grossPay + r.grossPay,
        sso: acc.sso + r.ssoDeduction,
        wht: acc.wht + r.whtDeduction,
        baseAfterDeduct: acc.baseAfterDeduct + (r.basePay - r.absentDeduction - r.leaveDeduction),
        diligence: acc.diligence + r.diligenceEarned,
        absentDeduct: acc.absentDeduct + r.absentDeduction,
        leaveDeduct: acc.leaveDeduct + r.leaveDeduction,
        lateDeduct: acc.lateDeduct + r.lateDeduction,
      }),
      {
        netPay: 0,
        grossPay: 0,
        sso: 0,
        wht: 0,
        baseAfterDeduct: 0,
        diligence: 0,
        absentDeduct: 0,
        leaveDeduct: 0,
        lateDeduct: 0,
      }
    );
  }, [payrollRows]);

  const filteredPayrollRows = useMemo(() => {
    return payrollRows.filter((row) => {
      if (empFilterType !== 'all' && row.employee.type !== empFilterType) return false;
      const q = empSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        row.employee.name.toLowerCase().includes(q) ||
        row.employee.empCode.toLowerCase().includes(q) ||
        row.employee.department.toLowerCase().includes(q)
      );
    });
  }, [payrollRows, empSearch, empFilterType]);

  const dailyTimeLogRows = useMemo(() => {
    const daysCount = getDaysInMonth(YEAR, selectedMonth);
    const list: {
      key: string;
      dateStr: string;
      emp: Employee;
      clockIn: string;
      clockOut: string;
      statusLabel: string;
      statusKind: 'normal' | 'late' | 'absent' | 'leave' | 'holiday';
      lateMins: number;
      note: string;
    }[] = [];

    for (let d = 1; d <= daysCount; d++) {
      const dt = new Date(YEAR, selectedMonth, d);
      const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
      const dateStr = formatDateStr(YEAR, selectedMonth, d);

      for (const emp of employees) {
        const log = logs[makeLogKey(emp.id, dateStr)];
        if (!log && isWeekend) continue;

        let clockIn = log?.clockIn ?? '09:00';
        let clockOut = log?.clockOut ?? '18:00';
        let statusLabel = 'ปกติ';
        let statusKind: 'normal' | 'late' | 'absent' | 'leave' | 'holiday' = 'normal';
        let lateMins = log?.lateMinutes ?? parseLateMinutes(clockIn);

        if (log) {
          if (log.status === 'late' || lateMins > 0) {
            statusLabel = 'มาสาย';
            statusKind = 'late';
            if (lateMins === 0) lateMins = 45;
          } else if (log.status === 'absent') {
            statusLabel = 'ขาดงาน';
            statusKind = 'absent';
            clockIn = '-';
            clockOut = '-';
          } else if (
            log.status === 'personal' ||
            log.status === 'sick_nocert' ||
            log.status === 'sick_cert' ||
            log.status === 'vacation'
          ) {
            statusLabel =
              log.status === 'personal'
                ? 'ลากิจ'
                : log.status === 'sick_nocert'
                  ? 'ลาป่วย (ไม่มีใบรับรอง)'
                  : log.status === 'sick_cert'
                    ? 'ลาป่วย'
                    : 'ลาพักร้อน';
            statusKind = 'leave';
          } else if (log.status === 'holiday') {
            statusLabel = 'วันหยุด';
            statusKind = 'holiday';
            clockIn = '-';
            clockOut = '-';
          }
        }

        if (logStatusFilter !== 'all' && statusKind !== logStatusFilter) continue;

        const q = logSearch.trim().toLowerCase();
        if (
          q &&
          !emp.name.toLowerCase().includes(q) &&
          !emp.empCode.toLowerCase().includes(q) &&
          !dateStr.includes(q)
        ) {
          continue;
        }

        list.push({
          key: `${emp.id}_${dateStr}`,
          dateStr,
          emp,
          clockIn,
          clockOut,
          statusLabel,
          statusKind,
          lateMins,
          note: log?.note ?? '-',
        });
      }
    }
    return list;
  }, [employees, selectedMonth, logs, logSearch, logStatusFilter]);

  const annualTableData = useMemo(() => {
    const monthsData = THAI_MONTHS.map((monthName, mIdx) => {
      const rows = employees.map((emp) => calculateEmployeePayroll(emp, YEAR, mIdx, logs));
      const gross = rows.reduce((s, r) => s + r.grossPay, 0);
      const diligence = rows.reduce((s, r) => s + r.diligenceEarned, 0);
      const absent = rows.reduce((s, r) => s + r.absentDeduction, 0);
      const leave = rows.reduce((s, r) => s + r.leaveDeduction, 0);
      const late = rows.reduce((s, r) => s + r.lateDeduction, 0);
      const sso = rows.reduce((s, r) => s + r.ssoDeduction, 0);
      const wht = rows.reduce((s, r) => s + r.whtDeduction, 0);
      const net = rows.reduce((s, r) => s + r.netPay, 0);
      return { monthName, mIdx, gross, diligence, absent, leave, late, sso, wht, net, rows };
    });

    const total = monthsData.reduce(
      (acc, m) => ({
        gross: acc.gross + m.gross,
        diligence: acc.diligence + m.diligence,
        absent: acc.absent + m.absent,
        leave: acc.leave + m.leave,
        late: acc.late + m.late,
        sso: acc.sso + m.sso,
        wht: acc.wht + m.wht,
        net: acc.net + m.net,
      }),
      { gross: 0, diligence: 0, absent: 0, leave: 0, late: 0, sso: 0, wht: 0, net: 0 }
    );

    const perEmployeeYearly = employees.map((emp) => {
      const perMonthNet = THAI_MONTHS.map((_, mIdx) =>
        calculateEmployeePayroll(emp, YEAR, mIdx, logs).netPay
      );
      const yearTotal = perMonthNet.reduce((a, b) => a + b, 0);
      return { emp, perMonthNet, yearTotal };
    });

    return { monthsData, total, perEmployeeYearly };
  }, [employees, logs]);

  const handleInlineFieldUpdate = async (
    empId: string,
    field: 'rate' | 'diligenceBonus' | 'whtAmount' | 'type',
    value: number | EmploymentType
  ) => {
    const target = employees.find((e) => e.id === empId);
    if (!target) return;
    await persistEmployee({ ...target, [field]: value });
  };

  const handleAddEmployeeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmp.name.trim()) return;
    const created: Employee = {
      ...newEmp,
      id: crypto.randomUUID(),
    };
    const ok = await persistEmployee(created);
    if (!ok) return;
    setShowAddModal(false);
    setNewEmp({
      empCode: `6800${Math.floor(26 + Math.random() * 70)}`,
      name: '',
      department: 'Sale',
      type: 'monthly',
      rate: 25000,
      diligenceBonus: 500,
      ssoEnabled: true,
      whtAmount: 300,
    });
    notify(`เพิ่มพนักงาน ${created.name} เรียบร้อยแล้ว`);
  };

  const handleDeleteEmp = async (empId: string) => {
    if (employees.length <= 1) return;
    const supabase = getSupabaseClient();
    const { error } = await supabase.from('employees').delete().eq('id', empId);
    if (error) {
      notify(`ลบพนักงานไม่สำเร็จ: ${error.message}`);
      return;
    }
    await fetchAll();
    if (calendarEmpId === empId) {
      const next = employees.find((e) => e.id !== empId);
      if (next) setCalendarEmpId(next.id);
    }
    notify('ลบข้อมูลพนักงานเรียบร้อยแล้ว');
  };

  const handleExportSampleLogsCSV = () => {
    const mm = String(selectedMonth + 1).padStart(2, '0');
    const lines = [
      'id,date,clockIn,clockOut,status,note',
      ...employees.slice(0, 5).map((e) => `${e.empCode},${YEAR}-${mm}-02,09:00,18:00,present,`),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PayFlow_TimeLogs_${YEAR}_${mm}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportLogsCSV = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const text = String(ev.target?.result || '');
      const rows = text.split(/\r?\n/).filter((r) => r.trim().length > 0);
      if (rows.length < 2) return;
      const codeMap = new Map(employees.map((emp) => [emp.empCode.trim(), emp.id]));
      const targetPrefix = `${YEAR}-${String(selectedMonth + 1).padStart(2, '0')}-`;
      let count = 0;

      for (let i = 1; i < rows.length; i++) {
        const cols = rows[i].split(',').map((c) => c.replace(/^"|"$/g, '').trim());
        const [idCode, rawDate, clockIn, clockOut, statusRaw, note] = cols;
        const empId = codeMap.get(idCode);
        if (!empId || !rawDate) continue;

        let normDate = rawDate;
        if (/^\d{2}\/\d{2}\/\d{4}$/.test(rawDate)) {
          const [dd, mm, yyyy] = rawDate.split('/');
          normDate = `${yyyy}-${mm}-${dd}`;
        }
        if (!normDate.startsWith(targetPrefix)) continue;

        const lateMins = parseLateMinutes(clockIn);
        const status: AttendanceStatus =
          statusRaw === 'absent' ||
            statusRaw === 'personal' ||
            statusRaw === 'sick_nocert' ||
            statusRaw === 'sick_cert' ||
            statusRaw === 'vacation' ||
            statusRaw === 'holiday'
            ? statusRaw
            : lateMins > 0 || statusRaw === 'late'
              ? 'late'
              : 'present';

        await persistLog(empId, normDate, {
          status,
          clockIn: clockIn || undefined,
          clockOut: clockOut || undefined,
          lateMinutes: lateMins > 0 ? lateMins : undefined,
          note: note || undefined,
        });
        count++;
      }
      notify(`นำเข้าเวลาตอกบัตร ${THAI_MONTHS[selectedMonth]} สำเร็จ ${count} รายการ`);
    };
    reader.readAsText(file, 'UTF-8');
    e.target.value = '';
  };

  const handleImportEmployeesCSV = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const text = String(ev.target?.result || '');
      const rows = text.split(/\r?\n/).filter((r) => r.trim().length > 0);
      if (rows.length < 2) return;
      let count = 0;
      for (let i = 1; i < rows.length; i++) {
        const cols = rows[i].split(',').map((c) => c.replace(/^"|"$/g, '').trim());
        const [empCode, name, dept, pos, typeRaw, rateRaw, bonusRaw, whtRaw] = cols;
        if (!name) continue;
        const item: Employee = {
          id: crypto.randomUUID(),
          empCode: empCode || `6801${i}`,
          name,
          department: dept || 'General',
          type: typeRaw === 'daily' ? 'daily' : 'monthly',
          rate: Number(rateRaw) || 20000,
          diligenceBonus: bonusRaw !== undefined && bonusRaw !== '' ? Number(bonusRaw) : 500,
          ssoEnabled: true,
          whtAmount: Number(whtRaw) || 0,
        };
        await persistEmployee(item);
        count++;
      }
      if (count > 0) {
        notify(`นำเข้ารายชื่อพนักงาน ${count} คนเรียบร้อยแล้ว`);
      }
    };
    reader.readAsText(file, 'UTF-8');
    e.target.value = '';
  };

  const donutSegments = useMemo(() => {
    const total = Math.max(1, dashTotals.grossPay);
    const netPct = (dashTotals.netPay / total) * 100;
    const ssoPct = (dashTotals.sso / total) * 100;
    const whtPct = (dashTotals.wht / total) * 100;
    const deductPct = Math.max(0, 100 - netPct - ssoPct - whtPct);
    return [
      { label: 'รับสุทธิ', pct: netPct, color: '#10b981' },
      { label: 'สปส.', pct: ssoPct, color: '#6366f1' },
      { label: 'ภาษี', pct: whtPct, color: '#a855f7' },
      { label: 'หักอื่นๆ', pct: deductPct, color: '#f43f5e' },
    ];
  }, [dashTotals]);

  const navMenu: { id: ActiveSection; label: string; icon: React.ReactNode }[] = [
    { id: 'dashboard', label: '1. แดชบอร์ดภาพรวม', icon: <LayoutGrid className="w-4 h-4" /> },
    { id: 'employees', label: '2. จัดการเงินเดือน & พนักงาน', icon: <Users className="w-4 h-4" /> },
    { id: 'timelogs', label: '3. รายการเวลาทำงาน', icon: <Clock className="w-4 h-4" /> },
    { id: 'calendar', label: '4. ปฏิทินตอกบัตรรายบุคคล', icon: <CalendarIcon className="w-4 h-4" /> },
    { id: 'history', label: '5. ประวัติเงินเดือนรายเดือน', icon: <History className="w-4 h-4" /> },
  ];

  const sectionHeaderMeta: Record<ActiveSection, { title: string; subtitle: string }> = {
    dashboard: {
      title: 'แดชบอร์ดภาพรวมเงินเดือนประจำเดือน',
      subtitle: `งวดประมวลผล: ${THAI_MONTHS[selectedMonth]} ${YEAR} · เวลางาน 09:00 – 18:00 น. · ไม่มี OT`,
    },
    employees: {
      title: 'ระบบคำนวณเงินเดือน & จัดการข้อมูลพนักงาน',
      subtitle: `งวดประมวลผล: ${THAI_MONTHS[selectedMonth]} ${YEAR} · เวลางาน 09:00 – 18:00 น. · ไม่มี OT`,
    },
    timelogs: {
      title: 'บันทึกเวลาเข้างานรายวันของพนักงาน',
      subtitle: `งวดประมวลผล: ${THAI_MONTHS[selectedMonth]} ${YEAR} · เวลางาน 09:00 – 18:00 น. · ไม่มี OT`,
    },
    calendar: {
      title: 'ปฏิทินตอกบัตร & จัดการการลา',
      subtitle: `งวดประมวลผล: ${THAI_MONTHS[selectedMonth]} ${YEAR} · เวลางาน 09:00 – 18:00 น. · ไม่มี OT`,
    },
    history: {
      title: `ประวัติเงินเดือนย้อนหลัง ปี ${YEAR}`,
      subtitle: 'สรุปทุกเดือน ม.ค. – ธ.ค. · เวลางาน 09:00 – 18:00 น. · ไม่มี OT',
    },
  };

  const selectedCalendarPayroll =
    payrollRows.find((r) => r.employee.id === calendarEmpId) || payrollRows[0];

  return (
    <div className="min-h-screen bg-[#f4f6f8] text-slate-800 flex">
      <style jsx global>{`
        @media print {
          body * {
            visibility: hidden;
          }
          #payflow-slip-print,
          #payflow-slip-print * {
            visibility: visible;
          }
          #payflow-slip-print {
            position: fixed;
            inset: 0;
            background: #fff;
            padding: 28px;
          }
        }
      `}</style>

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-lg shadow-lg flex items-center gap-2 text-sm">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      <aside className="w-56 shrink-0 bg-[#0a1929] text-slate-200 flex flex-col justify-between select-none">
        <div>
          <div className="px-4 pt-5 pb-6 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500 flex items-center justify-center text-slate-950 font-black text-base shadow-sm">
              ฿
            </div>
            <div>
              <div className="text-white font-bold text-base leading-none">PayFlow</div>
              <div className="text-[11px] text-emerald-400 leading-tight mt-1">
                Payroll &amp; Attendance
                <br />
                2026
              </div>
            </div>
          </div>

          <nav className="px-2.5 space-y-1">
            {navMenu.map((item) => {
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveSection(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium text-left transition ${isActive
                    ? 'bg-[#133b2e] text-white border-l-2 border-emerald-400'
                    : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                    }`}
                >
                  <span className={isActive ? 'text-emerald-400' : 'text-slate-400'}>
                    {item.icon}
                  </span>
                  <span className="leading-snug">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="px-6 pt-5 pb-4 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              {sectionHeaderMeta[activeSection].title}
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              {sectionHeaderMeta[activeSection].subtitle.split(THAI_MONTHS[selectedMonth])[0]}
              <strong className="text-slate-700 font-semibold">
                {THAI_MONTHS[selectedMonth]} {YEAR}
              </strong>
              {sectionHeaderMeta[activeSection].subtitle.split(`${THAI_MONTHS[selectedMonth]} ${YEAR}`)[1] ?? ''}
              {!isLoaded ? ' · กำลังซิงก์ข้อมูล...' : ''}
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="bg-white border border-slate-200 rounded-lg px-2 py-1.5 flex items-center gap-1 shadow-2xs">
              <button
                onClick={() => setSelectedMonth((m) => (m === 0 ? 11 : m - 1))}
                className="p-1 text-slate-500 hover:text-slate-800 rounded"
                aria-label="Prev Month"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                className="text-xs font-semibold text-slate-800 bg-transparent focus:outline-none pr-1 cursor-pointer"
              >
                {THAI_MONTHS.map((mName, idx) => (
                  <option key={mName} value={idx}>
                    {mName} {YEAR}
                  </option>
                ))}
              </select>
              <button
                onClick={() => setSelectedMonth((m) => (m === 11 ? 0 : m + 1))}
                className="p-1 text-slate-500 hover:text-slate-800 rounded"
                aria-label="Next Month"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              onClick={() => setShowAddModal(true)}
              className="bg-[#059669] hover:bg-[#047857] text-white text-xs font-semibold px-3.5 py-2 rounded-lg flex items-center gap-1.5 shadow-2xs transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>เพิ่มพนักงาน</span>
            </button>
          </div>
        </header>

        <main className="px-6 pb-8 space-y-5 flex-1">
          {activeSection === 'dashboard' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-2xs">
                  <div className="text-[11px] font-medium text-slate-500">
                    ยอดจ่ายสุทธิรวม (Net Pay)
                  </div>
                  <div className="text-2xl font-extrabold text-emerald-600 mt-1.5 tracking-tight">
                    ฿{formatTHB(dashTotals.netPay)}
                  </div>
                </div>

                <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-2xs">
                  <div className="text-[11px] font-medium text-slate-500">
                    ยอดรวมก่อนหัก สปส./ภาษี (Gross)
                  </div>
                  <div className="text-2xl font-extrabold text-slate-900 mt-1.5 tracking-tight">
                    ฿{formatTHB(dashTotals.grossPay)}
                  </div>
                </div>

                <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-2xs">
                  <div className="text-[11px] font-medium text-indigo-600">
                    รวมนำส่ง ประกันสังคม (SSO)
                  </div>
                  <div className="text-2xl font-extrabold text-indigo-600 mt-1.5 tracking-tight">
                    ฿{formatTHB(dashTotals.sso)}
                  </div>
                </div>

                <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-2xs">
                  <div className="text-[11px] font-medium text-purple-600">
                    รวมนำส่ง ภาษีหัก ณ ที่จ่าย
                  </div>
                  <div className="text-2xl font-extrabold text-purple-600 mt-1.5 tracking-tight">
                    ฿{formatTHB(dashTotals.wht)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200/90 p-5 shadow-2xs flex flex-col justify-between">
                  <h2 className="text-sm font-bold text-slate-800">สัดส่วนค่าใช้จ่ายเงินเดือน</h2>
                  <div className="flex items-center justify-center py-8">
                    <svg viewBox="0 0 120 120" className="w-44 h-44 -rotate-90">
                      {(() => {
                        const r = 42;
                        const circ = 2 * Math.PI * r;
                        let offset = 0;
                        return donutSegments.map((seg) => {
                          const dash = (seg.pct / 100) * circ;
                          const el = (
                            <circle
                              key={seg.label}
                              cx="60"
                              cy="60"
                              r={r}
                              fill="transparent"
                              stroke={seg.color}
                              strokeWidth="16"
                              strokeDasharray={`${dash} ${circ}`}
                              strokeDashoffset={-offset}
                            />
                          );
                          offset += dash;
                          return el;
                        });
                      })()}
                    </svg>
                  </div>
                  <div className="flex flex-wrap justify-center gap-4 text-[11px] text-slate-500">
                    {donutSegments.map((s) => (
                      <div key={s.label} className="flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full inline-block"
                          style={{ backgroundColor: s.color }}
                        />
                        <span>
                          {s.label} ({s.pct.toFixed(1)}%)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200/90 p-5 shadow-2xs flex flex-col justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-slate-800 mb-4">
                      สรุปงบประมาณเงินเดือนและสถิติ — {THAI_MONTHS[selectedMonth]}
                    </h2>

                    <div className="divide-y divide-slate-100 text-xs">
                      <div className="py-3 flex items-center justify-between">
                        <span className="text-slate-600">จำนวนพนักงานทั้งหมด:</span>
                        <span className="font-bold text-slate-900">{employees.length} คน</span>
                      </div>

                      <div className="py-3 flex items-center justify-between">
                        <span className="text-slate-600">ยอดรวมค่าจ้างฐานหลังหักขาด/ลา:</span>
                        <span className="font-bold text-slate-900">
                          ฿{formatTHB(dashTotals.baseAfterDeduct)}
                        </span>
                      </div>

                      <div className="py-3 flex items-center justify-between">
                        <span className="text-slate-600">รวมเบี้ยขยันจ่ายออก:</span>
                        <span className="font-bold text-emerald-600">
                          +฿{formatTHB(dashTotals.diligence)}
                        </span>
                      </div>

                      <div className="py-3 flex items-center justify-between">
                        <span className="text-rose-500">หักขาดงาน (เงินเดือน ÷ 30) รวม:</span>
                        <span className="font-semibold text-rose-500">
                          -฿{formatTHB(dashTotals.absentDeduct)}
                        </span>
                      </div>

                      <div className="py-3 flex items-center justify-between">
                        <span className="text-amber-600">
                          ยอดหักจากการลา (ลากิจ / ป่วยไม่มีใบรับรองแพทย์) รวม:
                        </span>
                        <span className="font-semibold text-amber-600">
                          -฿{formatTHB(dashTotals.leaveDeduct)}
                        </span>
                      </div>

                      <div className="py-3 flex items-center justify-between">
                        <span className="text-rose-600">หักมาสาย (หลัง 09:30 หัก 2 ชั่วโมง) รวม:</span>
                        <span className="font-semibold text-rose-600">
                          -฿{formatTHB(dashTotals.lateDeduct)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 bg-[#ecfdf5] border border-emerald-200/80 rounded-lg px-4 py-3 flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800">
                      รวมงบประมาณค่าใช้จ่ายบุคลากรสุทธิ:
                    </span>
                    <span className="text-sm font-extrabold text-emerald-700">
                      ฿{formatTHB(dashTotals.netPay)}
                    </span>
                  </div>
                </div>
              </div>
            </>
          )}

          {activeSection === 'employees' && (
            <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={empSearch}
                      onChange={(e) => setEmpSearch(e.target.value)}
                      placeholder="ค้นหาชื่อ หรือ รหัสพนักงาน.."
                      className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg w-56 focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <select
                    value={empFilterType}
                    onChange={(e) => setEmpFilterType(e.target.value as 'all' | 'monthly' | 'daily')}
                    className="text-xs border border-slate-200 rounded-lg px-3 py-1.5 bg-white text-slate-700 focus:outline-none"
                  >
                    <option value="all">พนักงานทั้งหมด</option>
                    <option value="monthly">พนักงานรายเดือน</option>
                    <option value="daily">พนักงานรายวัน</option>
                  </select>

                  <button
                    onClick={() => empImportRef.current?.click()}
                    className="text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-slate-500" />
                    <span>นำเข้ารายชื่อพนักงาน (Excel/CSV)</span>
                  </button>
                  <input
                    ref={empImportRef}
                    type="file"
                    accept=".csv,.xlsx,.xls"
                    onChange={handleImportEmployeesCSV}
                    className="hidden"
                  />
                </div>

                <div className="text-[11px] text-slate-400">
                  - เงินเดือนรายเดือนหาร 30 วัน (นับเสาร์-อาทิตย์) · เบี้ยขยัน 500 บาท เฉพาะเดือนที่ไม่มีขาด ลา หรือมาสาย
                </div>
              </div>

              <div className="overflow-x-auto max-h-[78vh] overflow-y-auto border border-slate-100 rounded-lg">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold shadow-2xs">
                    <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                      <th className="py-2.5 px-2">พนักงาน</th>
                      <th className="py-2.5 px-2 text-center">ประเภท</th>
                      <th className="py-2.5 px-2 text-center">เงินเดือนฐาน/ค่าแรง</th>
                      <th className="py-2.5 px-2 text-center">มา/สาย/ขาด/ลา</th>
                      <th className="py-2.5 px-2 text-center">เบี้ยขยัน</th>
                      <th className="py-2.5 px-2 text-center">หักขาดงาน</th>
                      <th className="py-2.5 px-2 text-center">หักมาสาย</th>
                      <th className="py-2.5 px-2 text-left">ยอดหักจากการลา</th>
                      <th className="py-2.5 px-2 text-right">รวมรายได้ (GROSS)</th>
                      <th className="py-2.5 px-2 text-right text-indigo-600">หัก สปส.</th>
                      <th className="py-2.5 px-2 text-center text-purple-600">หัก ภาษี</th>
                      <th className="py-2.5 px-2 text-right text-emerald-600">รับสุทธิ (NET)</th>
                      <th className="py-2.5 px-2 text-center">จัดการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPayrollRows.map((row) => {
                      const { employee: emp } = row;
                      const perDayHint = emp.type === 'monthly' ? emp.rate / 30 : emp.rate;
                      return (
                        <tr key={emp.id} className="hover:bg-slate-50/70 align-top">
                          <td className="py-3.5 px-2">
                            <div className="font-bold text-slate-900 uppercase">{emp.name}</div>
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              {emp.empCode} · {emp.department}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-1">
                              {emp.paymentChannel === 'cash'
                                ? 'รับเงินสด'
                                : emp.bankAccount
                                  ? `${emp.bankName ? `${emp.bankName}: ` : 'เลขบัญชี: '}${emp.bankAccount}`
                                  : 'ยังไม่ระบุเลขบัญชี'}
                            </div>
                          </td>

                          <td className="py-3.5 px-2 text-center">
                            <span className="inline-block px-2 py-1 rounded bg-slate-100 text-slate-600 text-[11px] font-medium leading-tight">
                              {emp.type === 'monthly' ? (
                                <>
                                  ราย
                                  <br />
                                  เดือน
                                </>
                              ) : (
                                <>
                                  ราย
                                  <br />
                                  วัน
                                </>
                              )}
                            </span>
                          </td>

                          <td className="py-3.5 px-2 text-center">
                            <input
                              type="number"
                              value={emp.rate}
                              onChange={(e) =>
                                handleInlineFieldUpdate(
                                  emp.id,
                                  'rate',
                                  Number(e.target.value) || 0
                                )
                              }
                              className="w-20 text-center border border-slate-200 rounded-md py-1 px-1.5 font-semibold text-slate-800 focus:border-emerald-500 focus:outline-none"
                            />
                            <div className="text-[10px] text-slate-400 mt-1">
                              ฿{formatTHB(perDayHint)}/วัน (÷30)
                            </div>
                          </td>

                          <td className="py-3.5 px-2 text-center whitespace-nowrap">
                            <span className="text-emerald-600 font-semibold">
                              มา {row.presentDays}
                            </span>
                          </td>

                          <td className="py-3.5 px-2 text-center">
                            <input
                              type="number"
                              value={emp.diligenceBonus}
                              onChange={(e) =>
                                handleInlineFieldUpdate(
                                  emp.id,
                                  'diligenceBonus',
                                  Number(e.target.value) || 0
                                )
                              }
                              className="w-16 text-center border border-slate-200 rounded-md py-1 px-1 font-semibold text-slate-700 focus:border-emerald-500 focus:outline-none"
                            />
                            <div
                              className={`text-[10px] font-bold mt-1 ${row.diligenceEarned > 0
                                ? 'text-emerald-600'
                                : 'text-rose-500'
                                }`}
                            >
                              {row.diligenceEarned > 0
                                ? `ได้ +฿${formatTHB(row.diligenceEarned)}`
                                : 'ไม่ได้ (฿0)'}
                            </div>
                          </td>

                          <td className="py-3.5 px-2 text-center text-rose-500 font-medium">
                            {row.absentDeduction > 0 ? `-฿${formatTHB(row.absentDeduction)}` : '-'}
                          </td>

                          <td className="py-3.5 px-2 text-center text-rose-500 font-medium">
                            {row.lateDeduction > 0 ? `-฿${formatTHB(row.lateDeduction)}` : '-'}
                          </td>

                          <td className="py-3.5 px-2 text-[11px] space-y-1 whitespace-nowrap">
                            <div className="flex justify-between gap-3 text-slate-500">
                              <span>ลากิจ ({row.personalLeaveDays || '-'})</span>
                              <span className="text-slate-700">฿0</span>
                            </div>
                            <div className="flex justify-between gap-3 text-slate-500">
                              <span>ป่วยไม่มีใบรับรอง ({row.sickNoCertDays || '-'})</span>
                              <span className="text-slate-700">฿0</span>
                            </div>
                            <div className="flex justify-between gap-3 text-slate-400">
                              <span>ป่วยมีใบรับรอง/พักร้อน ({row.paidLeaveDays || '-'})</span>
                              <span>฿0</span>
                            </div>
                            <div className="flex justify-between gap-3 font-semibold text-slate-700 pt-0.5">
                              <span>รวมหักจากการลา</span>
                              <span>฿{formatTHB(row.leaveDeduction)}</span>
                            </div>
                          </td>

                          <td className="py-3.5 px-2 text-right font-bold text-slate-900 whitespace-nowrap">
                            ฿{formatTHB(row.grossPay)}
                          </td>

                          <td className="py-3.5 px-2 text-right font-semibold text-indigo-600 whitespace-nowrap">
                            ฿{formatTHB(row.ssoDeduction)}
                          </td>

                          <td className="py-3.5 px-2 text-center">
                            <input
                              type="number"
                              step="0.01"
                              value={emp.whtAmount}
                              onChange={(e) =>
                                handleInlineFieldUpdate(
                                  emp.id,
                                  'whtAmount',
                                  Number(e.target.value) || 0
                                )
                              }
                              className="w-20 text-center border border-purple-200 rounded-md py-1 px-1 font-semibold text-purple-700 focus:border-purple-500 focus:outline-none"
                            />
                          </td>

                          <td className="py-3.5 px-2 text-right font-extrabold text-emerald-600 text-sm whitespace-nowrap">
                            ฿{formatTHB(row.netPay)}
                          </td>

                          <td className="py-3.5 px-2 text-center">
                            <div className="flex items-center justify-center gap-1.5 text-slate-400">
                              <button
                                onClick={() => {
                                  setCalendarEmpId(emp.id);
                                  setActiveSection('calendar');
                                }}
                                className="p-1 hover:text-indigo-600 rounded cursor-pointer"
                                title="ดูปฏิทินตอกบัตร"
                              >
                                <CalendarCheck className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => setPayslipRow(row)}
                                className="p-1 hover:text-emerald-600 rounded cursor-pointer"
                                title="ดูสลิปเงินเดือน"
                              >
                                <FileText className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => setEditingEmp(emp)}
                                className="p-1 hover:text-amber-600 rounded cursor-pointer"
                                title="แก้ไข"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => handleDeleteEmp(emp.id)}
                                className="p-1 hover:text-rose-600 rounded cursor-pointer"
                                title="ลบพนักงาน"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeSection === 'timelogs' && (
            <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-2xs space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={logSearch}
                      onChange={(e) => setLogSearch(e.target.value)}
                      placeholder="ค้นหาชื่อ หรือ รหัสพนักงาน.."
                      className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg w-56 focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <select
                    value={logStatusFilter}
                    onChange={(e) =>
                      setLogStatusFilter(
                        e.target.value as 'all' | 'normal' | 'late' | 'absent' | 'leave'
                      )
                    }
                    className="text-xs border border-slate-200 rounded-lg px-3 py-1.5 bg-white text-slate-700 focus:outline-none"
                  >
                    <option value="all">สถานะทั้งหมด</option>
                    <option value="normal">ปกติ</option>
                    <option value="late">มาสาย</option>
                    <option value="absent">ขาดงาน</option>
                    <option value="leave">การลา</option>
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => logImportRef.current?.click()}
                    className="bg-[#059669] hover:bg-[#047857] text-white text-xs font-semibold px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>นำเข้าตอกบัตร {THAI_MONTHS[selectedMonth]} (Excel/CSV)</span>
                  </button>
                  <input
                    ref={logImportRef}
                    type="file"
                    accept=".csv,.xlsx,.xls"
                    onChange={handleImportLogsCSV}
                    className="hidden"
                  />

                  <button
                    onClick={handleExportSampleLogsCSV}
                    className="bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-slate-500" />
                    <span>ส่งออก/ไฟล์ตัวอย่างเดือนนี้ (CSV)</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                <span>
                  คอลัมน์ไฟล์: <code className="text-slate-600">id</code>,{' '}
                  <code className="text-slate-600">date</code>,{' '}
                  <code className="text-slate-600">clockIn</code>,{' '}
                  <code className="text-slate-600">clockOut</code> (date เช่น 2026-12-05 หรือ
                  05/12/2026) | วันทำงานที่ไม่มีในไฟล์:
                </span>
                <select
                  value={missingDayPolicy}
                  onChange={(e) => setMissingDayPolicy(e.target.value as 'keep' | 'present')}
                  className="text-[11px] border border-slate-200 rounded px-2 py-0.5 bg-white text-slate-700"
                >
                  <option value="keep">คงค่าเดิมไว้</option>
                  <option value="present">ตั้งเป็นมาทำงานปกติ</option>
                </select>
                <span>
                  | นำเข้าเฉพาะเดือนที่เลือก — แถวของเดือนอื่นจะถูกข้าม ไม่ทับกับข้อมูลเดือนอื่น
                </span>
              </div>

              <div className="overflow-x-auto max-h-[540px] overflow-y-auto border border-slate-100 rounded-lg">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-50/90 sticky top-0 text-slate-500 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3">วันที่</th>
                      <th className="py-2.5 px-3">พนักงาน</th>
                      <th className="py-2.5 px-3 text-center">เวลาเข้า - ออก</th>
                      <th className="py-2.5 px-3 text-center">สถานะ</th>
                      <th className="py-2.5 px-3 text-center">สาย (นาที)</th>
                      <th className="py-2.5 px-3">รายละเอียดการลา / หมายเหตุ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dailyTimeLogRows.map((item) => (
                      <tr key={item.key} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 text-slate-600 font-medium whitespace-nowrap">
                          {item.dateStr}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className="font-bold text-slate-800">{item.emp.name}</span>{' '}
                          <span className="text-slate-400">({item.emp.empCode})</span>
                        </td>
                        <td className="py-2.5 px-3 text-center text-slate-700 font-medium whitespace-nowrap">
                          {item.clockIn} - {item.clockOut}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${item.statusKind === 'normal'
                              ? 'bg-emerald-50 text-emerald-600'
                              : item.statusKind === 'late'
                                ? 'bg-amber-50 text-amber-700'
                                : item.statusKind === 'absent'
                                  ? 'bg-rose-50 text-rose-600'
                                  : 'bg-purple-50 text-purple-700'
                              }`}
                          >
                            {item.statusLabel}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center text-slate-500">
                          {item.lateMins > 0 ? `${item.lateMins} นาที` : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-400">{item.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeSection === 'calendar' && selectedCalendarPayroll && (
            <div className="space-y-4">
              <div className="bg-white rounded-xl border border-slate-200/90 px-5 py-3.5 shadow-2xs flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="text-xs font-semibold text-slate-600">เลือกพนักงาน:</span>
                  <select
                    value={calendarEmpId}
                    onChange={(e) => setCalendarEmpId(e.target.value)}
                    className="text-xs font-bold text-slate-800 border border-slate-200 rounded-lg px-3 py-1.5 bg-white focus:outline-none focus:border-emerald-500"
                  >
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name} ({emp.empCode}) - {emp.department}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-4 text-[11px] text-slate-600">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> ปกติ
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-400" /> มาสาย
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-purple-500" /> ลา
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500" /> ขาด
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-slate-300" /> วันหยุด
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-2xs">
                  <div className="text-[11px] text-slate-400">มาทำงาน</div>
                  <div className="text-base font-extrabold text-emerald-600 mt-1">
                    {selectedCalendarPayroll.presentDays} วัน
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-2xs">
                  <div className="text-[11px] text-slate-400">มาสาย</div>
                  <div className="text-base font-extrabold text-amber-500 mt-1">
                    {selectedCalendarPayroll.lateDays} วัน ({selectedCalendarPayroll.lateMinutesTotal}{' '}
                    น.)
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-2xs">
                  <div className="text-[11px] text-slate-400">ขาดงาน</div>
                  <div className="text-base font-extrabold text-rose-500 mt-1">
                    {selectedCalendarPayroll.absentDays} วัน
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-2xs">
                  <div className="text-[11px] text-slate-400">ลา (รวม)</div>
                  <div className="text-base font-extrabold text-purple-600 mt-1">
                    {selectedCalendarPayroll.personalLeaveDays +
                      selectedCalendarPayroll.sickNoCertDays +
                      selectedCalendarPayroll.paidLeaveDays >
                      0
                      ? `${selectedCalendarPayroll.personalLeaveDays +
                      selectedCalendarPayroll.sickNoCertDays +
                      selectedCalendarPayroll.paidLeaveDays
                      } วัน`
                      : '-'}
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-2xs">
                  <div className="text-[11px] text-slate-400">เบี้ยขยัน</div>
                  <div className="text-base font-extrabold text-emerald-600 mt-1">
                    {showCalendarSalary
                      ? `+฿${formatTHB(selectedCalendarPayroll.diligenceEarned)}`
                      : '••••••'}
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-slate-400">รับสุทธิเดือนนี้</span>
                    <button
                      type="button"
                      onClick={() => setShowCalendarSalary((prev) => !prev)}
                      className="text-slate-400 hover:text-slate-700 p-0.5 rounded transition cursor-pointer"
                      title={showCalendarSalary ? 'ซ่อนตัวเลขเงินเดือน' : 'แสดงตัวเลขเงินเดือน'}
                    >
                      {showCalendarSalary ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  <div className="text-base font-extrabold text-slate-900 mt-1">
                    {showCalendarSalary
                      ? `฿${formatTHB(selectedCalendarPayroll.netPay)}`
                      : '฿••••••'}
                  </div>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-2xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-800">
                    ปฏิทินตอกบัตร {THAI_MONTHS[selectedMonth]} {YEAR}:{' '}
                    <span className="text-teal-700 uppercase">
                      {selectedCalendarPayroll.employee.name}
                    </span>
                  </h2>
                  <span className="text-[11px] text-slate-400">
                    - คลิกที่ช่องวันเพื่อกรอกเวลาเข้า-ออก หรือบันทึกขาด / ลา / มาสาย
                  </span>
                </div>

                <div className="grid grid-cols-7 gap-2.5 text-center text-[11px] font-semibold text-slate-400 pt-1">
                  <div className="text-rose-400">อา.</div>
                  <div>จ.</div>
                  <div>อ.</div>
                  <div>พ.</div>
                  <div>พฤ.</div>
                  <div>ศ.</div>
                  <div>ส.</div>
                </div>

                <div className="grid grid-cols-7 gap-2.5">
                  {(() => {
                    const totalDays = getDaysInMonth(YEAR, selectedMonth);
                    const startDow = new Date(YEAR, selectedMonth, 1).getDay();
                    const nodes: React.ReactNode[] = [];

                    for (let i = 0; i < startDow; i++) {
                      nodes.push(<div key={`empty-${i}`} className="h-24" />);
                    }

                    for (let day = 1; day <= totalDays; day++) {
                      const dt = new Date(YEAR, selectedMonth, day);
                      const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
                      const dateStr = formatDateStr(YEAR, selectedMonth, day);
                      const log = logs[makeLogKey(calendarEmpId, dateStr)];

                      const isHolidayDay = log?.status === 'holiday' || (!log && isWeekend);
                      const isAbsentDay = log?.status === 'absent';
                      const isLeaveDay =
                        log?.status === 'personal' ||
                        log?.status === 'sick_nocert' ||
                        log?.status === 'sick_cert' ||
                        log?.status === 'vacation';
                      const isLateDay =
                        !isHolidayDay &&
                        !isAbsentDay &&
                        !isLeaveDay &&
                        (log?.status === 'late' ||
                          (log?.clockIn ? parseLateMinutes(log.clockIn) > 0 : false));

                      let cardStyle =
                        'bg-emerald-50/80 border-emerald-200 text-emerald-950 hover:border-emerald-400';
                      let badgeLabel = 'ปกติ';
                      let badgeStyle =
                        'bg-emerald-100 text-emerald-700 border border-emerald-200/80';
                      let dotColor = 'bg-emerald-500';

                      if (isHolidayDay) {
                        cardStyle =
                          'bg-slate-100/80 border-slate-200 text-slate-400 hover:border-slate-300';
                        badgeLabel = 'วันหยุด';
                        badgeStyle = 'bg-slate-200/70 text-slate-500';
                        dotColor = 'bg-slate-400';
                      } else if (isAbsentDay) {
                        cardStyle =
                          'bg-rose-50 border-rose-300 text-rose-950 hover:border-rose-400';
                        badgeLabel = 'ขาดงาน';
                        badgeStyle = 'bg-rose-100 text-rose-700 border border-rose-200';
                        dotColor = 'bg-rose-500';
                      } else if (isLateDay) {
                        cardStyle =
                          'bg-amber-50 border-amber-300 text-amber-950 hover:border-amber-400';
                        badgeLabel = 'มาสาย';
                        badgeStyle = 'bg-amber-100 text-amber-800 border border-amber-200';
                        dotColor = 'bg-amber-500';
                      } else if (isLeaveDay) {
                        const leaveText =
                          log?.status === 'personal'
                            ? 'ลากิจ'
                            : log?.status === 'sick_nocert'
                              ? 'ลาป่วย (ไม่มีใบ)'
                              : log?.status === 'sick_cert'
                                ? 'ลาป่วย'
                                : 'ลาพักร้อน';
                        cardStyle =
                          'bg-purple-50 border-purple-300 text-purple-950 hover:border-purple-400';
                        badgeLabel = leaveText;
                        badgeStyle = 'bg-purple-100 text-purple-700 border border-purple-200';
                        dotColor = 'bg-purple-500';
                      }

                      nodes.push(
                        <button
                          key={day}
                          type="button"
                          onClick={() => setEditingCalendarDay(day)}
                          className={`h-24 rounded-xl border p-2.5 text-left flex flex-col justify-between transition shadow-2xs cursor-pointer ${cardStyle}`}
                        >
                          <div className="flex items-center justify-between gap-1 w-full">
                            <div className="flex items-center gap-1.5">
                              <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                              <span className="text-xs font-extrabold">{day}</span>
                            </div>
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md truncate max-w-[82px] ${badgeStyle}`}
                            >
                              {badgeLabel}
                            </span>
                          </div>

                          {!isHolidayDay && !isAbsentDay ? (
                            <div className="text-[11px] text-slate-600 space-y-0.5 leading-tight">
                              <div>
                                เข้า:{' '}
                                <span className="font-semibold text-slate-800">
                                  {log?.clockIn ?? '09:00'}
                                </span>
                              </div>
                              <div>
                                ออก:{' '}
                                <span className="font-semibold text-slate-800">
                                  {log?.clockOut ?? '18:00'}
                                </span>
                              </div>
                            </div>
                          ) : (
                            <div className="text-[11px] font-medium opacity-75">
                              {isAbsentDay ? 'ไม่มาทำงาน' : 'วันหยุด'}
                            </div>
                          )}
                        </button>
                      );
                    }

                    return nodes;
                  })()}
                </div>
              </div>
            </div>
          )}

          {activeSection === 'history' && (
            <div className="space-y-5">
              <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-2xs space-y-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-800">
                    สรุปเงินเดือนรวมทุกคน รายเดือน
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    คลิกชื่อเดือนเพื่อเปิดหน้าคำนวณเงินเดือนของเดือนนั้น
                  </p>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                        <th className="py-2.5 px-2">เดือน</th>
                        <th className="py-2.5 px-2 text-right">GROSS</th>
                        <th className="py-2.5 px-2 text-right">เบี้ยขยัน</th>
                        <th className="py-2.5 px-2 text-right">หักขาด</th>
                        <th className="py-2.5 px-2 text-right text-amber-600">หักลา</th>
                        <th className="py-2.5 px-2 text-right">หักสาย</th>
                        <th className="py-2.5 px-2 text-right text-indigo-600">สปส.</th>
                        <th className="py-2.5 px-2 text-right text-purple-600">ภาษี</th>
                        <th className="py-2.5 px-2 text-right text-emerald-700 bg-emerald-50/60">
                          รับสุทธิรวม
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {annualTableData.monthsData.map((m) => (
                        <tr
                          key={m.mIdx}
                          onClick={() => {
                            setSelectedMonth(m.mIdx);
                            setActiveSection('employees');
                          }}
                          className="hover:bg-slate-50 cursor-pointer"
                        >
                          <td className="py-2.5 px-2 font-medium text-slate-700">{m.monthName}</td>
                          <td className="py-2.5 px-2 text-right font-semibold text-slate-800">
                            ฿{formatTHB(m.gross)}
                          </td>
                          <td className="py-2.5 px-2 text-right font-semibold text-emerald-600">
                            ฿{formatTHB(m.diligence)}
                          </td>
                          <td className="py-2.5 px-2 text-right text-rose-500">
                            {m.absent > 0 ? `-฿${formatTHB(m.absent)}` : '-'}
                          </td>
                          <td className="py-2.5 px-2 text-right text-amber-600">
                            {m.leave > 0 ? `-฿${formatTHB(m.leave)}` : '-'}
                          </td>
                          <td className="py-2.5 px-2 text-right text-rose-500">
                            {m.late > 0 ? `-฿${formatTHB(m.late)}` : '-'}
                          </td>
                          <td className="py-2.5 px-2 text-right font-semibold text-indigo-600">
                            ฿{formatTHB(m.sso)}
                          </td>
                          <td className="py-2.5 px-2 text-right font-semibold text-purple-600">
                            ฿{formatTHB(m.wht)}
                          </td>
                          <td className="py-2.5 px-2 text-right font-extrabold text-emerald-700 bg-emerald-50/40">
                            ฿{formatTHB(m.net)}
                          </td>
                        </tr>
                      ))}

                      <tr className="bg-slate-50/90 font-bold border-t-2 border-slate-200">
                        <td className="py-3 px-2 text-slate-900">รวมทั้งปี {YEAR}</td>
                        <td className="py-3 px-2 text-right text-slate-900">
                          ฿{formatTHB(annualTableData.total.gross)}
                        </td>
                        <td className="py-3 px-2 text-right text-emerald-700">
                          ฿{formatTHB(annualTableData.total.diligence)}
                        </td>
                        <td className="py-3 px-2 text-right text-rose-600">
                          ฿{formatTHB(annualTableData.total.absent)}
                        </td>
                        <td className="py-3 px-2 text-right text-amber-700">
                          ฿{formatTHB(annualTableData.total.leave)}
                        </td>
                        <td className="py-3 px-2 text-right text-rose-600">
                          ฿{formatTHB(annualTableData.total.late)}
                        </td>
                        <td className="py-3 px-2 text-right text-indigo-700">
                          ฿{formatTHB(annualTableData.total.sso)}
                        </td>
                        <td className="py-3 px-2 text-right text-purple-700">
                          ฿{formatTHB(annualTableData.total.wht)}
                        </td>
                        <td className="py-3 px-2 text-right font-extrabold text-emerald-700 bg-emerald-100/60">
                          ฿{formatTHB(annualTableData.total.net)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-2xs space-y-3">
                <h2 className="text-sm font-bold text-slate-800">
                  เงินรับสุทธิรายบุคคล รายเดือน
                </h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                        <th className="py-2 px-2 sticky left-0 bg-white">พนักงาน</th>
                        {['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'].map(
                          (abbr) => (
                            <th key={abbr} className="py-2 px-2 text-right whitespace-nowrap">
                              {abbr}
                            </th>
                          )
                        )}
                        <th className="py-2 px-2 text-right font-bold text-slate-800">รวมปี</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {annualTableData.perEmployeeYearly.map(({ emp, perMonthNet, yearTotal }) => (
                        <tr key={emp.id} className="hover:bg-slate-50">
                          <td className="py-2 px-2 font-semibold text-slate-800 sticky left-0 bg-white whitespace-nowrap">
                            {emp.name}
                          </td>
                          {perMonthNet.map((val, idx) => (
                            <td key={idx} className="py-2 px-2 text-right text-slate-600 whitespace-nowrap">
                              {formatTHB(val)}
                            </td>
                          ))}
                          <td className="py-2 px-2 text-right font-bold text-emerald-700 whitespace-nowrap">
                            ฿{formatTHB(yearTotal)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {editingCalendarDay !== null && (
        <CalendarDayEditModal
          day={editingCalendarDay}
          monthName={THAI_MONTHS[selectedMonth]}
          year={YEAR}
          employee={employees.find((e) => e.id === calendarEmpId) || employees[0]}
          existing={
            logs[makeLogKey(calendarEmpId, formatDateStr(YEAR, selectedMonth, editingCalendarDay))]
          }
          onClose={() => setEditingCalendarDay(null)}
          onSave={async (newData) => {
            const dateStr = formatDateStr(YEAR, selectedMonth, editingCalendarDay);
            const ok = await persistLog(calendarEmpId, dateStr, newData);
            if (!ok) return;
            setEditingCalendarDay(null);
            notify(`บันทึกข้อมูลวันที่ ${editingCalendarDay} ${THAI_MONTHS[selectedMonth]} แล้ว`);
          }}
        />
      )}

      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-5 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h3 className="font-bold text-sm text-slate-900">เพิ่มพนักงานใหม่</h3>
              <button
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddEmployeeSubmit} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">รหัสพนักงาน</label>
                  <input
                    type="text"
                    required
                    value={newEmp.empCode}
                    onChange={(e) => setNewEmp({ ...newEmp, empCode: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ประเภท</label>
                  <select
                    value={newEmp.type}
                    onChange={(e) =>
                      setNewEmp({ ...newEmp, type: e.target.value as EmploymentType })
                    }
                    className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white"
                  >
                    <option value="monthly">รายเดือน</option>
                    <option value="daily">รายวัน</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">ชื่อ-นามสกุล</label>
                <input
                  type="text"
                  required
                  value={newEmp.name}
                  onChange={(e) => setNewEmp({ ...newEmp, name: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">แผนก</label>
                  <input
                    type="text"
                    value={newEmp.department}
                    onChange={(e) => setNewEmp({ ...newEmp, department: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">เงินเดือนฐาน/ค่าแรง</label>
                  <input
                    type="number"
                    required
                    value={newEmp.rate}
                    onChange={(e) => setNewEmp({ ...newEmp, rate: Number(e.target.value) || 0 })}
                    className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ช่องทางการจ่ายเงิน</label>
                  <select
                    value={newEmp.paymentChannel ?? 'bank_transfer'}
                    onChange={(e) => setNewEmp({ ...newEmp, paymentChannel: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
                  >
                    <option value="bank_transfer">โอนธนาคาร</option>
                    <option value="promptpay">พร้อมเพย์</option>
                    <option value="cash">เงินสด</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ธนาคาร</label>
                  <input
                    type="text"
                    value={newEmp.bankName ?? ''}
                    onChange={(e) => setNewEmp({ ...newEmp, bankName: e.target.value })}
                    placeholder="เช่น กสิกรไทย"
                    className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">เลขที่บัญชี</label>
                  <input
                    type="text"
                    value={newEmp.bankAccount ?? ''}
                    onChange={(e) => setNewEmp({ ...newEmp, bankAccount: e.target.value })}
                    placeholder="เลขบัญชี / พร้อมเพย์"
                    className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">เบี้ยขยัน</label>
                  <div className="flex items-center gap-2">
                    <select
                      value={(newEmp.diligenceBonus ?? 0) > 0 ? 'yes' : 'no'}
                      onChange={(e) =>
                        setNewEmp({
                          ...newEmp,
                          diligenceBonus:
                            e.target.value === 'yes'
                              ? newEmp.diligenceBonus && newEmp.diligenceBonus > 0
                                ? newEmp.diligenceBonus
                                : 500
                              : 0,
                        })
                      }
                      className="border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
                    >
                      <option value="yes">ได้เบี้ยขยัน</option>
                      <option value="no">ไม่ได้เบี้ยขยัน</option>
                    </select>
                    {(newEmp.diligenceBonus ?? 0) > 0 && (
                      <input
                        type="number"
                        value={newEmp.diligenceBonus ?? 500}
                        onChange={(e) =>
                          setNewEmp({
                            ...newEmp,
                            diligenceBonus: Number(e.target.value) || 0,
                          })
                        }
                        className="w-20 border border-slate-200 rounded-lg px-2 py-1.5"
                      />
                    )}
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ประกันสังคม</label>
                  <select
                    value={newEmp.ssoEnabled === false ? 'no' : 'yes'}
                    onChange={(e) =>
                      setNewEmp({ ...newEmp, ssoEnabled: e.target.value === 'yes' })
                    }
                    className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white"
                  >
                    <option value="yes">ประกันสังคม</option>
                    <option value="no">ไม่ประกันสังคม</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
                >
                  บันทึก
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editingEmp && (
        <div className="fixed inset-0 z-50 bg-slate-950/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-5 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h3 className="font-bold text-sm text-slate-900">แก้ไขข้อมูลพนักงาน</h3>
              <button
                onClick={() => setEditingEmp(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!editingEmp.name.trim()) return;
                const ok = await persistEmployee(editingEmp);
                if (ok) {
                  setEditingEmp(null);
                  notify(`บันทึกการแก้ไข ${editingEmp.name} เรียบร้อยแล้ว`);
                }
              }}
              className="space-y-3 text-xs"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">รหัสพนักงาน</label>
                  <input
                    type="text"
                    required
                    value={editingEmp.empCode}
                    onChange={(e) => setEditingEmp({ ...editingEmp, empCode: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ประเภท</label>
                  <select
                    value={editingEmp.type}
                    onChange={(e) =>
                      setEditingEmp({ ...editingEmp, type: e.target.value as EmploymentType })
                    }
                    className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white"
                  >
                    <option value="monthly">รายเดือน</option>
                    <option value="daily">รายวัน</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">ชื่อ-นามสกุล</label>
                <input
                  type="text"
                  required
                  value={editingEmp.name}
                  onChange={(e) => setEditingEmp({ ...editingEmp, name: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">แผนก</label>
                  <input
                    type="text"
                    value={editingEmp.department}
                    onChange={(e) => setEditingEmp({ ...editingEmp, department: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">เงินเดือนฐาน/ค่าแรง</label>
                  <input
                    type="number"
                    required
                    value={editingEmp.rate}
                    onChange={(e) =>
                      setEditingEmp({ ...editingEmp, rate: Number(e.target.value) || 0 })
                    }
                    className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ช่องทางการจ่ายเงิน</label>
                  <select
                    value={editingEmp.paymentChannel ?? 'bank_transfer'}
                    onChange={(e) =>
                      setEditingEmp({ ...editingEmp, paymentChannel: e.target.value })
                    }
                    className="w-full border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
                  >
                    <option value="bank_transfer">โอนธนาคาร</option>
                    <option value="promptpay">พร้อมเพย์</option>
                    <option value="cash">เงินสด</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ธนาคาร</label>
                  <input
                    type="text"
                    value={editingEmp.bankName ?? ''}
                    onChange={(e) => setEditingEmp({ ...editingEmp, bankName: e.target.value })}
                    placeholder="เช่น กสิกรไทย"
                    className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">เลขที่บัญชี</label>
                  <input
                    type="text"
                    value={editingEmp.bankAccount ?? ''}
                    onChange={(e) => setEditingEmp({ ...editingEmp, bankAccount: e.target.value })}
                    placeholder="เลขบัญชี / พร้อมเพย์"
                    className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">เบี้ยขยัน</label>
                  <div className="flex items-center gap-2">
                    <select
                      value={(editingEmp.diligenceBonus ?? 0) > 0 ? 'yes' : 'no'}
                      onChange={(e) =>
                        setEditingEmp({
                          ...editingEmp,
                          diligenceBonus:
                            e.target.value === 'yes'
                              ? editingEmp.diligenceBonus && editingEmp.diligenceBonus > 0
                                ? editingEmp.diligenceBonus
                                : 500
                              : 0,
                        })
                      }
                      className="border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
                    >
                      <option value="yes">ได้เบี้ยขยัน</option>
                      <option value="no">ไม่ได้เบี้ยขยัน</option>
                    </select>
                    {(editingEmp.diligenceBonus ?? 0) > 0 && (
                      <input
                        type="number"
                        value={editingEmp.diligenceBonus ?? 500}
                        onChange={(e) =>
                          setEditingEmp({
                            ...editingEmp,
                            diligenceBonus: Number(e.target.value) || 0,
                          })
                        }
                        className="w-20 border border-slate-200 rounded-lg px-2 py-1.5"
                      />
                    )}
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ประกันสังคม</label>
                  <select
                    value={editingEmp.ssoEnabled === false ? 'no' : 'yes'}
                    onChange={(e) =>
                      setEditingEmp({ ...editingEmp, ssoEnabled: e.target.value === 'yes' })
                    }
                    className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white"
                  >
                    <option value="yes">ประกันสังคม</option>
                    <option value="no">ไม่ประกันสังคม</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingEmp(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
                >
                  บันทึกการแก้ไข
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {payslipRow && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-5 shadow-xl border border-slate-200 space-y-4">
            <div id="payflow-slip-print" className="space-y-3 text-xs">
              <div className="flex justify-between items-center border-b pb-2">
                <div>
                  <div className="font-bold text-sm text-slate-900">ใบแจ้งเงินเดือน (PAYSLIP)</div>
                  <div className="text-slate-400">
                    งวด {THAI_MONTHS[selectedMonth]} {YEAR}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-bold text-slate-800">{payslipRow.employee.name}</div>
                  <div className="text-slate-400">
                    {payslipRow.employee.empCode} · {payslipRow.employee.department}
                  </div>
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between">
                  <span>รายได้ฐาน</span>
                  <span className="font-semibold">฿{formatTHB(payslipRow.basePay)}</span>
                </div>
                <div className="flex justify-between">
                  <span>เบี้ยขยัน</span>
                  <span className="font-semibold text-emerald-600">
                    +฿{formatTHB(payslipRow.diligenceEarned)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>หักขาด / สาย / ลา</span>
                  <span className="text-rose-500">
                    -฿
                    {formatTHB(
                      payslipRow.absentDeduction +
                      payslipRow.lateDeduction +
                      payslipRow.leaveDeduction
                    )}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>ประกันสังคม (5%)</span>
                  <span className="text-indigo-600">-฿{formatTHB(payslipRow.ssoDeduction)}</span>
                </div>
                <div className="flex justify-between">
                  <span>ภาษีหัก ณ ที่จ่าย</span>
                  <span className="text-purple-600">-฿{formatTHB(payslipRow.whtDeduction)}</span>
                </div>
              </div>
              <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 flex justify-between items-center font-bold text-emerald-800 text-sm">
                <span>รับสุทธิ (NET PAY)</span>
                <span>฿{formatTHB(payslipRow.netPay)}</span>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => setPayslipRow(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-600 cursor-pointer"
              >
                ปิด
              </button>
              <button
                onClick={() => window.print()}
                className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-emerald-400" />
                <span>พิมพ์สลิป</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CalendarDayEditModal({
  day,
  monthName,
  year,
  employee,
  existing,
  onClose,
  onSave,
}: {
  day: number;
  monthName: string;
  year: number;
  employee: Employee;
  existing?: DailyLog;
  onClose: () => void;
  onSave: (val: DailyLog | null) => void;
}) {
  type LeaveSubType = 'personal' | 'sick_nocert' | 'sick_cert' | 'vacation';
  type MainStatus = 'present' | 'late' | 'absent' | 'leave' | 'holiday';

  const initialIsLeave =
    existing?.status === 'personal' ||
    existing?.status === 'sick_nocert' ||
    existing?.status === 'sick_cert' ||
    existing?.status === 'vacation';

  const [mainStatus, setMainStatus] = useState<MainStatus>(
    initialIsLeave ? 'leave' : ((existing?.status as MainStatus) ?? 'present')
  );
  const [leaveType, setLeaveType] = useState<LeaveSubType>(
    initialIsLeave ? (existing?.status as LeaveSubType) : 'personal'
  );
  const [clockIn, setClockIn] = useState<string>(existing?.clockIn ?? '09:00');
  const [clockOut, setClockOut] = useState<string>(existing?.clockOut ?? '18:00');
  const [leaveHours, setLeaveHours] = useState<string>(
    existing?.leaveHours !== undefined ? String(existing.leaveHours) : '8'
  );
  const [note, setNote] = useState<string>(existing?.note ?? '');

  const isLeaveStatus = mainStatus === 'leave';
  const isUnpaidLeave = isLeaveStatus && (leaveType === 'personal' || leaveType === 'sick_nocert');
  const safeLeaveHrs = Math.min(8, Math.max(0.25, Number(leaveHours) || 0.25));
  const workedHrsPreview = Math.max(0, +(8 - safeLeaveHrs).toFixed(2));

  const dailyRatePreview = employee.type === 'monthly' ? employee.rate / 30 : employee.rate;
  const hourlyRatePreview = dailyRatePreview / 8;
  const leaveDeductPreview = isUnpaidLeave ? safeLeaveHrs * hourlyRatePreview : 0;

  const leaveOptions: { value: LeaveSubType; label: string; badge: string }[] = [
    { value: 'personal', label: 'ลากิจ (หักตามชั่วโมง)', badge: 'ลากิจ' },
    { value: 'sick_nocert', label: 'ลาป่วย ไม่มีใบรับรอง (หักตามชั่วโมง)', badge: 'ลาป่วย (ไม่มีใบ)' },
    { value: 'sick_cert', label: 'ลาป่วย มีใบรับรองแพทย์ (ไม่หัก)', badge: 'ลาป่วย' },
    { value: 'vacation', label: 'ลาพักร้อน (ไม่หัก)', badge: 'ลาพักร้อน' },
  ];

  const hourStepOptions = Array.from({ length: 32 }, (_, idx) => +((idx + 1) * 0.25).toFixed(2));

  const theme =
    mainStatus === 'late'
      ? {
        bar: 'from-amber-400 to-orange-500',
        badge: 'bg-amber-100 text-amber-800 border-amber-200',
        label: 'มาสาย',
        ring: 'focus:ring-amber-500/20 focus:border-amber-500',
        btn: 'bg-amber-500 hover:bg-amber-600 text-white',
      }
      : mainStatus === 'absent'
        ? {
          bar: 'from-rose-500 to-red-600',
          badge: 'bg-rose-100 text-rose-700 border-rose-200',
          label: 'ขาดงาน',
          ring: 'focus:ring-rose-500/20 focus:border-rose-500',
          btn: 'bg-rose-600 hover:bg-rose-700 text-white',
        }
        : mainStatus === 'holiday'
          ? {
            bar: 'from-slate-400 to-slate-500',
            badge: 'bg-slate-200 text-slate-700 border-slate-300',
            label: 'วันหยุด',
            ring: 'focus:ring-slate-400/20 focus:border-slate-400',
            btn: 'bg-slate-700 hover:bg-slate-800 text-white',
          }
          : mainStatus === 'present'
            ? {
              bar: 'from-emerald-500 to-teal-500',
              badge: 'bg-emerald-100 text-emerald-700 border-emerald-200',
              label: 'ปกติ',
              ring: 'focus:ring-emerald-500/20 focus:border-emerald-500',
              btn: 'bg-emerald-600 hover:bg-emerald-700 text-white',
            }
            : {
              bar: 'from-purple-500 to-violet-600',
              badge: 'bg-purple-100 text-purple-700 border-purple-200',
              label: `${leaveOptions.find((o) => o.value === leaveType)?.badge ?? 'ลา'} (${safeLeaveHrs} ชม.)`,
              ring: 'focus:ring-purple-500/20 focus:border-purple-500',
              btn: 'bg-purple-600 hover:bg-purple-700 text-white',
            };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-md w-full overflow-hidden shadow-2xl border border-slate-200/90 text-xs">
        <div className={`h-2 w-full bg-gradient-to-r ${theme.bar}`} />

        <div className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base text-slate-900">
                  วันที่ {day} {monthName} {year}
                </h3>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${theme.badge}`}>
                  {theme.label}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {employee.name} <span className="text-slate-400">({employee.empCode})</span>
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsedLate =
                mainStatus === 'absent' || mainStatus === 'holiday' || isLeaveStatus
                  ? 0
                  : parseLateMinutes(clockIn);

              const finalStatus: AttendanceStatus = isLeaveStatus
                ? leaveType
                : mainStatus === 'present' && parsedLate > 0
                  ? 'late'
                  : mainStatus;

              onSave({
                status: finalStatus,
                clockIn:
                  finalStatus === 'absent' || finalStatus === 'holiday' ? undefined : clockIn,
                clockOut:
                  finalStatus === 'absent' || finalStatus === 'holiday' ? undefined : clockOut,
                lateMinutes: parsedLate,
                leaveHours: isLeaveStatus ? safeLeaveHrs : undefined,
                note: note.trim() || undefined,
              });
            }}
            className="space-y-3.5"
          >
            <div>
              <label className="block font-semibold text-slate-700 mb-1.5">สถานะการทำงาน</label>
              <select
                value={mainStatus}
                onChange={(e) => setMainStatus(e.target.value as MainStatus)}
                className={`w-full border border-slate-200 bg-slate-50/60 focus:bg-white rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 transition ${theme.ring}`}
              >
                <option value="present">ปกติ (เข้างานตรงเวลา)</option>
                <option value="late">มาสาย</option>
                <option value="leave">ลา</option>
                <option value="absent">ขาดงาน</option>
                <option value="holiday">วันหยุด</option>
              </select>
            </div>

            {isLeaveStatus && (
              <div className="bg-purple-50/80 border border-purple-200 rounded-xl p-3.5 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-semibold text-purple-950 mb-1">
                      ประเภทการลา
                    </label>
                    <select
                      value={leaveType}
                      onChange={(e) => setLeaveType(e.target.value as LeaveSubType)}
                      className="w-full border border-purple-300 bg-white rounded-lg px-2.5 py-1.5 text-xs font-semibold text-purple-950 focus:outline-none focus:border-purple-500"
                    >
                      {leaveOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold text-purple-950 mb-1">
                      ชั่วโมงที่ลา
                    </label>
                    <select
                      value={String(safeLeaveHrs)}
                      onChange={(e) => setLeaveHours(e.target.value)}
                      className="w-full border border-purple-300 bg-white rounded-lg px-2.5 py-1.5 text-xs font-bold text-purple-950 focus:outline-none focus:border-purple-500"
                    >
                      {hourStepOptions.map((hrs) => (
                        <option key={hrs} value={String(hrs)}>
                          {hrs === 8
                            ? '8 ชม. (เต็มวัน)'
                            : hrs === 4
                              ? '4 ชม. (ครึ่งวัน)'
                              : `${hrs} ชม. (${hrs * 60} นาที)`}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="text-[11px] pt-2 border-t border-purple-200/70 flex items-center justify-between">
                  <span className="text-purple-900">
                    เวลาทำงานที่เหลือ: <strong>{workedHrsPreview} ชม.</strong>
                  </span>
                  <span
                    className={`font-bold ${leaveDeductPreview > 0 ? 'text-rose-600' : 'text-emerald-700'
                      }`}
                  >
                    {leaveDeductPreview > 0
                      ? `หัก -฿${formatTHB(leaveDeductPreview)}`
                      : 'ไม่หักเงิน (฿0)'}
                  </span>
                </div>
              </div>
            )}

            {mainStatus !== 'absent' && mainStatus !== 'holiday' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">เวลาเข้า</label>
                  <input
                    type="time"
                    value={clockIn}
                    onChange={(e) => {
                      const val = e.target.value;
                      setClockIn(val);
                      if (!isLeaveStatus) {
                        const mins = parseLateMinutes(val);
                        if (mins > 0 && mainStatus === 'present') {
                          setMainStatus('late');
                        } else if (mins === 0 && mainStatus === 'late') {
                          setMainStatus('present');
                        }
                      }
                    }}
                    className={`w-full border border-slate-200 bg-slate-50/60 focus:bg-white rounded-xl px-3 py-2 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 transition ${theme.ring}`}
                  />
                  {!isLeaveStatus && parseLateMinutes(clockIn) > 0 && (
                    <p className="text-[11px] mt-1 font-medium text-amber-600">
                      สาย {parseLateMinutes(clockIn)} นาที
                      {parseLateMinutes(clockIn) > 30
                        ? ' (เกิน 09:30 — หัก 2 ชม.)'
                        : ' (ไม่เกิน 09:30 — ยังไม่หักรายชั่วโมง)'}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">เวลาออก</label>
                  <input
                    type="time"
                    value={clockOut}
                    onChange={(e) => setClockOut(e.target.value)}
                    className={`w-full border border-slate-200 bg-slate-50/60 focus:bg-white rounded-xl px-3 py-2 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 transition ${theme.ring}`}
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block font-semibold text-slate-700 mb-1.5">หมายเหตุ</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="เช่น ลากิจช่วงเช้า 1.5 ชม., ป่วยไปหาหมอ..."
                className={`w-full border border-slate-200 bg-slate-50/60 focus:bg-white rounded-xl px-3 py-2 text-xs text-slate-800 focus:outline-none focus:ring-2 transition ${theme.ring}`}
              />
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100">
              {existing ? (
                <button
                  type="button"
                  onClick={() => onSave(null)}
                  className="text-rose-600 hover:text-rose-700 font-semibold px-2 py-1 rounded-lg hover:bg-rose-50 transition cursor-pointer"
                >
                  ล้างค่าวันนั้น
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-semibold transition cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className={`px-4 py-2 rounded-xl font-semibold shadow-sm transition cursor-pointer ${theme.btn}`}
                >
                  บันทึก
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}