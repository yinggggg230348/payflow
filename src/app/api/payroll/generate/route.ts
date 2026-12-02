import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { calculateEmployeePayroll } from '@/lib/payrollEngine';

export async function POST(request: Request) {
  try {
    const { periodMonth } = await request.json();
    if (!periodMonth) {
      return NextResponse.json({ error: 'กรุณาระบุเดือนที่ต้องการคำนวณ' }, { status: 400 });
    }

    const [yearStr, monthStr] = periodMonth.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    const lastDay = new Date(year, month, 0).getDate();
    const startDate = `${periodMonth}-01`;
    const endDate = `${periodMonth}-${String(lastDay).padStart(2, '0')}`;

    const { data: employees, error: empErr } = await supabase
      .from('employees')
      .select('*')
      .eq('is_active', true);
    if (empErr) throw empErr;

    const { data: logs, error: logErr } = await supabase
      .from('attendance_logs')
      .select('*')
      .gte('work_date', startDate)
      .lte('work_date', endDate);
    if (logErr) throw logErr;

    const { data: payrollRun, error: runErr } = await supabase
      .from('payroll_runs')
      .upsert({ period_month: periodMonth, status: 'DRAFT' }, { onConflict: 'period_month' })
      .select()
      .single();
    if (runErr) throw runErr;

    let totalPayout = 0;
    const payrollItems = (employees || []).map((emp) => {
      const empLogs = (logs || []).filter((l) => l.employee_id === emp.id);
      const calc = calculateEmployeePayroll(emp, empLogs);
      totalPayout += calc.net_pay;

      return {
        payroll_run_id: payrollRun.id,
        employee_id: emp.id,
        work_days: calc.work_days,
        base_income: calc.base_income,
        diligence_bonus: calc.diligence_bonus,
        deduct_late_leave: calc.deduct_late_leave,
        deduct_sso: calc.deduct_sso,
        deduct_tax: calc.deduct_tax,
        net_pay: calc.net_pay,
        payment_channel: emp.payment_channel,
      };
    });

    const { error: itemErr } = await supabase
      .from('payroll_items')
      .upsert(payrollItems, { onConflict: 'payroll_run_id,employee_id' });
    if (itemErr) throw itemErr;

    await supabase
      .from('payroll_runs')
      .update({ total_payout: totalPayout })
      .eq('id', payrollRun.id);

    return NextResponse.json({ success: true, totalPayout, count: payrollItems.length });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}