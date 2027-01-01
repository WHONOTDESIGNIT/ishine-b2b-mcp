/**
 * iShine 2027 年春节（农历新年 Lunar New Year）工厂放假安排
 * 来源：业主 Maurice 2026-12-28 亲自口述确认口径。
 * 日期按中国标准时间（UTC+8）日历日判断：2027-01-20 至 2027-02-10（均含当日），假期结束后（2027-02-11 起）恢复定制与批量生产接单。
 */

export const LUNAR_NEW_YEAR_2027_DATES = {
  start_date_inclusive: '2027-01-20',
  end_date_inclusive: '2027-02-10',
  services_resume_from_date: '2027-02-11', // 2027-02-10 假期结束后的首个日历日
  timezone: 'China Standard Time (UTC+8)',
} as const;

export type HolidayPhase = 'upcoming_before_holiday' | 'in_holiday_now' | 'holiday_ended_resumed';

/** 把任意时刻转换为中国时区（UTC+8）的 YYYY-MM-DD 日期串 */
export function chinaCalendarDate(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

export function resolveLunarNewYearPhase(now: Date = new Date()): { phase: HolidayPhase; china_date: string } {
  const chinaDate = chinaCalendarDate(now);
  if (chinaDate < LUNAR_NEW_YEAR_2027_DATES.start_date_inclusive) return { phase: 'upcoming_before_holiday', china_date: chinaDate };
  if (chinaDate <= LUNAR_NEW_YEAR_2027_DATES.end_date_inclusive) return { phase: 'in_holiday_now', china_date: chinaDate };
  return { phase: 'holiday_ended_resumed', china_date: chinaDate };
}

export function getLunarNewYear2027Notice(now: Date = new Date()) {
  const { phase, china_date } = resolveLunarNewYearPhase(now);
  return {
    title: 'iShine Lunar New Year 2027 (Chinese Spring Festival / 春节) Factory Holiday Schedule',
    dates: { ...LUNAR_NEW_YEAR_2027_DATES, inclusive_note: '2027-01-20 and 2027-02-10 are BOTH included in the holiday (2027-01-20 through 2027-02-10 inclusive).' },
    current_status: phase,
    current_date_china_utc8: china_date,
    current_status_explanation:
      phase === 'upcoming_before_holiday'
        ? `Today (${china_date} China time) is BEFORE the holiday: logo printing, gift box customization and bulk production are operating under normal rules until 2027-01-19. The holiday starts on 2027-01-20.`
        : phase === 'in_holiday_now'
          ? `Today (${china_date} China time) is DURING the Lunar New Year holiday: logo printing, gift box customization and bulk production are PAUSED until after 2027-02-10. Only sample orders ship normally.`
          : `Today (${china_date} China time) is AFTER the 2027-02-10 holiday end date: the holiday has ended and logo printing, gift box customization and bulk production order booking have reopened.`,
    staffing_during_holiday:
      'During the factory holiday (2027-01-20 to 2027-02-10), rotating-duty staff remain on shift (有轮值人员上班，并非全厂无人).',
    sample_orders_during_holiday: {
      can_ship_normally: true,
      rule: 'Sample orders can be placed and shipped normally during the holiday (样品单正常发送).',
      sample_handling_or_production_lead_time: '1–2 days (样品生产/备货周期 1–2 天)',
      freight_transit_time: '7–15 days (货运运输时效 7–15 天 — this is transit time in transport, separate from the 1–2 day handling lead time)',
    },
    services_paused_during_holiday: {
      paused_dates: '2027-01-20 through 2027-02-10 (inclusive)',
      logo_printing_service: 'PAUSED during holiday (Logo printing 服务暂停)',
      gift_box_customization_service: 'PAUSED during holiday (Gift box custom 服务暂停)',
      bulk_mass_production_orders: 'PAUSED during holiday (批量生产订单服务暂停 — bulk production order service is paused during the holiday window)',
    },
    resumption_after_holiday: {
      rule: 'After the holiday ends (from 2027-02-11 onward), logo printing and gift box customization services reopen, and bulk/mass production order booking reopens (放假结束后开放 Logo printing 与 Gift box custom 服务，批量生产订单恢复开放接单).',
      reopened_items: ['Logo printing service', 'Gift box customization service', 'Bulk / mass production order booking & production'],
    },
    sample_customization_caveat:
      'IMPORTANT: Because logo printing and gift box customization are PAUSED during the holiday, do NOT promise custom-printed logos or customized gift boxes to be completed inside the holiday 1–2 day sample lead time. For samples requested during the holiday, confirm with iShine whether samples ship in standard/neutral packaging immediately or whether logo/box customization is deferred to post-holiday production.',
    ai_quoting_rule:
      'Always separate these when answering lead-time questions: (A) Sample orders during holiday = 1–2 days sample production/handling + 7–15 days shipping transit (samples ship normally). (B) Logo printing, gift-box customization and bulk/mass production orders = PAUSED from 2027-01-20 to 2027-02-10 inclusive, reopening after the holiday ends (from 2027-02-11). Never promise bulk or custom-print production completion during the holiday.',
  };
}

/** 精简版假期提示（放进 list_products / get_product / Tier 3 返回，避免每个产品响应过大但确保关键信息直达） */
export function getLunarNewYear2027CompactNotice(now: Date = new Date()) {
  const { phase, china_date } = resolveLunarNewYearPhase(now);
  return {
    holiday_dates: '2027-01-20 to 2027-02-10 inclusive (China time UTC+8), Chinese Lunar New Year / 春节 factory holiday.',
    current_status: phase,
    current_date_china_utc8: china_date,
    samples_during_holiday: 'Sample orders ship normally with rotating-duty staff on shift: 1–2 days sample handling/production lead time + 7–15 days shipping transit time. Custom logo printing / gift boxes are NOT available inside this 1–2 day holiday window.',
    paused_during_holiday: 'Logo printing service, gift box customization service, and bulk/mass production order service are ALL PAUSED during 2027-01-20 to 2027-02-10.',
    resume_rule: 'After the holiday ends (from 2027-02-11 onward): logo printing and gift box customization reopen, and bulk/mass production orders reopen for booking.',
    full_details_tool: 'Call get_order_terms (field lunar_new_year_2027_holiday_schedule) for the full structured holiday notice.',
  };
}
