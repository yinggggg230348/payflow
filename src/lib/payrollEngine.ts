export interface Employee {
  id: string;
  emp_code: string;
  full_name: string;
  department: string;
  emp_type: 'MONTHLY' | 'DAILY';
  base_rate: number;
  diligence_allowance: number;
  has_sso: boolean;
  tax_withholding: number;
  bank_name: string;
  bank_account: string;
  payment_channel: 'CASH' | 'COMPANY_ACC' | 'BOSS_ACC';
}

export type LeaveOrWorkStatus =
  | 'PRESENT'
  | 'LATE'
  | 'SICK_DEDUCT'   // ลาป่วยหักเงิน
  | 'SICK_PAID'     // ลาป่วยไม่หักเงิน
  | 'PERSONAL'      // ลากิจ
  | 'VACATION'      // ลาพักร้อน
  | 'ABSENT'        // ขาดงาน
  | 'HOLIDAY';      // วันหยุด

export interface AttendanceLog {
  employee_id: string;
  work_date: string;
  status: LeaveOrWorkStatus;
  late_minutes: number;
  leave_hours: number; // รองรับทศนิยมชั่วโมง เช่น 0.25, 0.5, 0.75
  leave_days?: number;
}

const WORK_DAYS_PER_MONTH = 30;
const WORK_HOURS_PER_DAY = 8;
const LATE_GRACE_MINUTES = 30;          // สาย 1 - 30 นาที ยังไม่หักเงิน
const LATE_OVER_30_DEDUCT_HOURS = 2;     // สายเกิน 30 นาที หัก 2 ชั่วโมง (0.25 วัน บนฐาน 8 ชม.)
const SSO_RATE = 0.05;
const SSO_MAX_DEDUCTION = 875;           // เพดานสูงสุดปี 2569 (ฐาน 17,500 บาท x 5%)

// คืนค่าจำนวนชั่วโมงที่หัก และสัดส่วนวัน (2 ชม. / 8 ชม. = 0.25 วัน)
function getLateDeduction(lateMinutes: number, workHoursPerDay: number) {
  const mins = Number(lateMinutes) || 0;
  if (mins <= LATE_GRACE_MINUTES) {
    return { hours: 0, dayFraction: 0 };
  }
  return {
    hours: LATE_OVER_30_DEDUCT_HOURS,
    dayFraction: Number((LATE_OVER_30_DEDUCT_HOURS / workHoursPerDay).toFixed(4)),
  };
}

export function calculateEmployeePayroll(emp: Employee, logs: AttendanceLog[]) {
  const dailyRate =
    emp.emp_type === 'MONTHLY'
      ? emp.base_rate / WORK_DAYS_PER_MONTH
      : emp.base_rate;
  const hourlyRate = dailyRate / WORK_HOURS_PER_DAY;

  let presentDays = 0;
  let totalLateHoursDeducted = 0;
  let totalLateDayFraction = 0;
  let totalDeductDays = 0;
  let hasDisqualifiedDiligence = false;

  for (const log of logs) {
    const hoursAsDays = (Number(log.leave_hours) || 0) / WORK_HOURS_PER_DAY;
    const explicitDays = Number(log.leave_days) || 0;
    const totalLeaveUnitsInDay = explicitDays + hoursAsDays;
    const mins = Number(log.late_minutes) || 0;

    if (log.status === 'PRESENT' || log.status === 'HOLIDAY') {
      presentDays += 1;
    } else if (log.status === 'LATE') {
      presentDays += 1;
      if (mins > 0) {
        hasDisqualifiedDiligence = true; // มาสายแค่นาทีเดียวก็ไม่ได้เบี้ยขยัน
        const latePenalty = getLateDeduction(mins, WORK_HOURS_PER_DAY);
        totalLateHoursDeducted += latePenalty.hours;
        totalLateDayFraction += latePenalty.dayFraction;
      }
    } else if (log.status === 'SICK_PAID') {
      if (emp.emp_type === 'DAILY') {
        presentDays += Math.max(0, 1 - totalLeaveUnitsInDay);
      }
    } else if (log.status === 'VACATION') {
      if (emp.emp_type === 'DAILY') {
        presentDays += Math.max(0, 1 - totalLeaveUnitsInDay);
      }
    } else if (log.status === 'SICK_DEDUCT') {
      const units = totalLeaveUnitsInDay > 0 ? totalLeaveUnitsInDay : 1;
      if (emp.emp_type === 'DAILY') {
        presentDays += Math.max(0, 1 - units);
      }
      totalDeductDays += units;
      hasDisqualifiedDiligence = true;
    } else if (log.status === 'PERSONAL') {
      const units = totalLeaveUnitsInDay > 0 ? totalLeaveUnitsInDay : 1;
      if (emp.emp_type === 'DAILY') {
        presentDays += Math.max(0, 1 - units);
      }
      totalDeductDays += units;
      hasDisqualifiedDiligence = true;
    } else if (log.status === 'ABSENT') {
      const units = totalLeaveUnitsInDay > 0 ? totalLeaveUnitsInDay : 1;
      totalDeductDays += units;
      hasDisqualifiedDiligence = true;
    }
  }

  // 1. รายได้ฐาน
  const baseIncome =
    emp.emp_type === 'MONTHLY'
      ? emp.base_rate
      : Number((presentDays * dailyRate).toFixed(2));

  // 2. เบี้ยขยัน
  const diligenceBonus = hasDisqualifiedDiligence ? 0 : emp.diligence_allowance;

  // 3. ยอดหัก ขาด / ลาแบบหักเงิน / สาย (สายเกิน 30 นาที หัก 2 ชม. = 0.25 วัน)
  const lateDeduction = totalLateHoursDeducted * hourlyRate;

  const leaveAndAbsentDeduction =
    emp.emp_type === 'MONTHLY' ? totalDeductDays * dailyRate : 0;

  const deductLateLeave = Number(
    (lateDeduction + leaveAndAbsentDeduction).toFixed(2)
  );

  // 4. ประกันสังคม (5% สูงสุด 875 บาท)
  let deductSso = 0;
  if (emp.has_sso) {
    const ssoBase = Math.max(0, baseIncome - deductLateLeave);
    deductSso = Math.min(
      SSO_MAX_DEDUCTION,
      Number((ssoBase * SSO_RATE).toFixed(2))
    );
  }

  // 5. ภาษีและยอดรับสุทธิ
  const deductTax = Number(emp.tax_withholding || 0);
  const netPay = Number(
    Math.max(
      0,
      baseIncome + diligenceBonus - deductLateLeave - deductSso - deductTax
    ).toFixed(2)
  );

  return {
    work_days:
      emp.emp_type === 'MONTHLY'
        ? Number((WORK_DAYS_PER_MONTH - totalDeductDays).toFixed(4))
        : Number(presentDays.toFixed(4)),
    late_deduct_hours: totalLateHoursDeducted,
    late_deduct_days: Number(totalLateDayFraction.toFixed(4)),
    base_income: baseIncome,
    diligence_bonus: diligenceBonus,
    deduct_late_leave: deductLateLeave,
    deduct_sso: deductSso,
    deduct_tax: deductTax,
    net_pay: netPay,
  };
}