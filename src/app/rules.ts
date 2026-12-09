import type { Repository } from './ports';

// Business rules live in the Rules tab (名稱 / 數值). These are the defaults
// used when a row is missing; setupSheets writes them into the tab so the
// manager can see and change them.
export const RULE_DEFAULTS = {
  '期別天數': 42,
  '登記開放（期別第幾天）': 7,
  '登記截止（期別第幾天）': 21,
  '預定公佈（期別第幾天）': 28,
  '登記開放時間': '12:00',
  '每期指定休假上限': 6,
  '每日休假上限：藥師': 1,
  '每日休假上限：助理平日': 2,
  '每日休假上限：助理週末': 3,
  '每週上班目標': 5,
  '每週上班上限': 6,
  '連續上班上限': 6,
  '寄送 Email 通知': '否',
  '申請時限（小時）': 24,
  '店長本人（Staff id）': '',
  '休息（分鐘）': 30,
  '扣休息門檻（小時）': 4,
  '預存時數起算日': '2027-01-01',
  '預存時數提醒（分鐘）': 60,
  '請假一天（小時）': 8,
} as const;

export type RuleName = keyof typeof RULE_DEFAULTS;

export const RULE_NOTES: Record<RuleName, string> = {
  '期別天數': '一期幾天（六週 = 42）',
  '登記開放（期別第幾天）': '本期第幾天開放下一期登記（第 2 週週一 = 7）',
  '登記截止（期別第幾天）': '本期第幾天截止下一期登記（第 4 週週一 = 21）',
  '預定公佈（期別第幾天）': '本期第幾天預定公佈下一期班表（第 5 週週一 = 28）',
  '登記開放時間': '開放、截止、公佈的時刻（台北時間）',
  '每期指定休假上限': '超過的天數變成「待核准」',
  '每日休假上限：藥師': '同一天最多幾位藥師休假（含特休、年假）',
  '每日休假上限：助理平日': '平日同一天最多幾位助理休假',
  '每日休假上限：助理週末': '週六日同一天最多幾位助理休假',
  '每週上班目標': '排班時每人每週目標天數（扣特休、年假）',
  '每週上班上限': '每週最多上幾天',
  '連續上班上限': '最多連續上幾天（跨期也算）',
  '寄送 Email 通知': '「是」才真的寄信；其他值只記錄會寄什麼（試跑）',
  '申請時限（小時）': '出勤異常／請假在開始後超過幾小時才送出，標記「逾期申請」（不擋）',
  '店長本人（Staff id）': '店長本人在 Staff 分頁的 id（例 s03）：他的申請單直接送主管核准',
  '休息（分鐘）': '每班休息幾分鐘（各時段組相同；預存時數計算用）',
  '扣休息門檻（小時）': '當天工時超過幾小時才扣休息（不到不扣）',
  '預存時數起算日': '打卡資料從這天起才計入預存時數（之前用紙本）',
  '預存時數提醒（分鐘）': '預存時數餘額低於幾分鐘，提醒本人與店長安排補班',
  '請假一天（小時）': '請假單的部分時數換算天數：時數 ÷ 這個數（勞基法 8 小時）',
};

export interface Rules {
  num(name: RuleName): number;
  text(name: RuleName): string;
}

export function loadRules(repo: Repository): Rules {
  const raw = repo.getRules();
  return {
    num(name) {
      const v = Number(raw[name]);
      return Number.isFinite(v) && raw[name] !== undefined && raw[name] !== '' ? v : Number(RULE_DEFAULTS[name]);
    },
    text(name) {
      return (raw[name] ?? '').trim() || String(RULE_DEFAULTS[name]);
    },
  };
}
