import type { Role } from '../domain/types';
import type { Repository } from './ports';

// Business rules live in the Rules tab (名稱 / 數值). These are the defaults
// used when a row is missing; setupSheets writes them into the tab so the
// manager can see and change them.
export const RULE_DEFAULTS = {
  '期別天數': 42,
  '登記開放（期別第幾天）': 7,
  '登記截止（期別第幾天）': 21,
  '預定公佈（期別第幾天）': 28,
  '到時自動公佈': '是',
  '登記開放時間': '12:00',
  '每期指定休假上限': 6,
  '晚班人數上限': 4,
  '週末早班人數上限': 4,
  '週末晚班人數上限': 3,
  '年假季：初一前幾週': 6,
  '年假季：初一後幾週': 6,
  '每日休假上限：藥師': 1,
  '每日休假上限：助理平日': 2,
  '每日休假上限：助理週末': 3,
  '協調回覆時限（小時）': 24,
  '寄送協調 Email': '是',
  '每期單班休上限': 3,
  '單班休每日每班上限：藥師': 1,
  '單班休每日每班上限：助理': 2,
  '每期上班天數': 30,
  '每期上班天數：扣指定休假': '否',
  '顯示偏離說明': '否',
  '每週上班目標': 5,
  '每週上班下限': 4,
  '每週上班上限': 6,
  '連續上班上限': 6,
  '寄送 Email 通知': '否',
  '主管摘要時間': '08:00',
  '申請時限（小時）': 24,
  '店長本人（Staff id）': '',
  '休息（分鐘）': 30,
  '扣休息門檻（小時）': 4,
  '預存時數起算日': '2027-01-01',
  '預存時數提醒（分鐘）': 60,
  '請假一天（小時）': 8,
  '手機核准人（Staff id，逗號分隔）': '',
  '主管打卡 id': '',
  '請假預設：事假': '不給・扣',
  '請假預設：病假': '折半・扣',
  '請假預設：喪假': '發給・不扣',
  '請假預設：婚假': '發給・不扣',
  '請假預設：公假': '發給・不扣',
  '請假預設：公差': '發給・不扣',
  '請假預設：產假': '發給・不扣',
  '請假預設：特休': '發給・不扣',
  '請假預設：補休': '發給・不扣',
  '請假預設：家庭照顧假': '不給・不扣',
  '請假預設：生理假': '折半・不扣',
  '請假預設：公傷病假': '發給・不扣',
  '請假預設：產檢假': '發給・不扣',
  '請假預設：陪產檢及陪產假': '發給・不扣',
  '請假預設：安胎休養': '折半・不扣',
  '請假預設：其他': '',
  '證明照片保存（年）': 5,
  '員工可見班表起日': '2027-01-11',
  '員工可見請假起日': '2027-01-11',
  '主管姓名': '',
  '店長姓名': '',
} as const;

export type RuleName = keyof typeof RULE_DEFAULTS;

export const RULE_NOTES: Record<RuleName, string> = {
  '期別天數': '一期幾天（六週 = 42）',
  '登記開放（期別第幾天）': '本期第幾天開放下一期登記（第 2 週週一 = 7）',
  '登記截止（期別第幾天）': '本期第幾天截止下一期登記（第 4 週週一 = 21）',
  '預定公佈（期別第幾天）': '本期第幾天預定公佈下一期班表（第 5 週週一 = 28）',
  '到時自動公佈': '「是」（預設）＝預定公佈時間到了，系統自動公佈班表；「否」（或任何其他字）＝只由主管按「發佈」。有人排在已登記的休假日，或完全沒有班表時，不會自動公佈，排班頁會寫原因',
  '登記開放時間': '開放、截止、公佈的時刻（台北時間）',
  '每期指定休假上限': '超過的天數變成「待核准」',
  '晚班人數上限': '每天晚班（藥師＋助理合計，含加班報名）最多幾人；自動排班不會超過，手動超過會紅字警告，同事自己報名加班超過會被擋。正整數',
  '週末早班人數上限': '每個週六、週日早班（藥師＋助理合計，含加班報名）最多幾人（硬規則）；自動排班不會超過，手動超過會紅字警告，同事自己報名加班超過會被擋。只看日曆上的週六日（平日的國定假日不適用）。正整數',
  '週末晚班人數上限': '每個週六、週日晚班（藥師＋助理合計，含加班報名）最多幾人（硬規則），週六日用這個數字取代「晚班人數上限」。其他同上。正整數',
  '年假季：初一前幾週': '年假季從初一往前幾週算起（初一日期取自 SpecialDays 分頁，說明為「初一」的那天）；每人每季有 2 天可分配的年假。非負整數，預設 6',
  '年假季：初一後幾週': '年假季到初一往後幾週為止。非負整數，預設 6',
  '每日休假上限：藥師': '同一天最多幾位藥師休假（含特休、年假）',
  '每日休假上限：助理平日': '平日同一天最多幾位助理休假',
  '每日休假上限：助理週末': '週六日同一天最多幾位助理休假',
  '協調回覆時限（小時）': '額滿那天的「協調需求」，同事最多幾小時內要回覆；時間到或登記截止（先到者）還沒有人同意，就轉給店長／主管。正數，預設 24。改了只影響之後送出的需求',
  '寄送協調 Email': '只管一種信：額滿那天有人發「協調需求」時，寄給被詢問同事的詢問信。「是」（預設，沒有這一列也算）＝寄；「否」（或任何其他字）＝不寄，同事仍會在系統裡看到需求。和「寄送 Email 通知」互不影響：那一列是「否」，這封信照寄；這一列是「是」，也不會讓其他通知寄出',
  '每期單班休上限': '每人每期自己選「休早班」「休晚班」合計最多幾次（店長／主管在預排休頁設定的也算在內）。只擋同事自己新增，不擋店長／主管，也不影響已登記的。非負整數，0 = 不開放，預設 3',
  '單班休每日每班上限：藥師': '同一天同一班最多幾位藥師選擇不上（休早班、休晚班分開算，全天休假另外算）。只擋同事自己新增。非負整數，預設 1',
  '單班休每日每班上限：助理': '同一天同一班最多幾位助理選擇不上，算法同上一列。非負整數，預設 2',
  '每期上班天數': '六週（42 天）一期，每人要上的正規班天數（硬規則：不多排、不少排）；實際＝這個數字扣掉本期所有休假天數（指定休假、特休、年假）；本期有初一、初二時再固定扣 2 天（預設假日）。加班日（含初一、初二的加班）不算在內，可以超過。期別不是 42 天時按週數換算（5 天 × 週數）。正整數',
  '每期上班天數：扣指定休假': '「否」（預設）＝只扣特休、年假（#98 的做法）；「是」＝指定休假（預排休）也從每期上班天數扣掉（主管 2026-12-14 的字面說法：所有休假都扣，待主管確認後再開）。填其他值當作「否」',
  '每週上班目標': '排班時每人每週目標天數（扣特休、年假）',
  '每週上班下限': '每週正規班最少幾天（彈性範圍下限；上限＝每週上班上限）。每週在下限～上限之間可彈性調整，以每期上班天數為準；特休、年假的週同步降低。整數 0 ～ 每週上班目標',
  '每週上班上限': '每週最多上幾天',
  '連續上班上限': '最多連續上幾天（跨期也算）',
  '顯示偏離說明': '排班頁下方「每人每週天數偏離目標的說明」（含列印、下載圖片）：「是」才顯示；預設「否」＝先不顯示（主管 2026-12-21）。自動排班照樣把原因寫進 RosterNotes 分頁。填其他值當作「否」',
  '寄送 Email 通知': '「是」才真的寄信；其他值只記錄會寄什麼（試跑）。不管協調詢問信，那封看「寄送協調 Email」',
  '主管摘要時間': '每天幾點起寄主管每日摘要（待核准請假單、前一天核准的出勤異常；沒有內容不寄）',
  '申請時限（小時）': '出勤異常／請假在開始後超過幾小時才送出，標記「逾期申請」（不擋）',
  '店長本人（Staff id）': '店長本人在 Staff 分頁的 id（例 s03）：他的申請單直接送主管核准',
  '休息（分鐘）': '每班休息幾分鐘（各時段組相同；預存時數計算用）',
  '扣休息門檻（小時）': '當天工時超過幾小時才扣休息（不到不扣）',
  '預存時數起算日': '打卡資料從這天起才計入預存時數（之前用紙本）',
  '預存時數提醒（分鐘）': '預存時數餘額低於幾分鐘，提醒本人與店長安排補班',
  '請假一天（小時）': '請假單的部分時數換算天數：時數 ÷ 這個數（勞基法 8 小時）',
  '手機核准人（Staff id，逗號分隔）': '手機核准頁：誰可以核准打卡手機（打卡系統的核准人 id，例 s06,T01）；空白＝沒有人可以核准。店長用「店長本人」的 id，主管用下一列的 id',
  '主管打卡 id': '主管在打卡系統的核准人 id（例 T01）；主管不在 Staff 分頁，寫進手機核准決定時用這個 id。換手機只有主管可以核准',
  '請假預設：事假': '主管核准時帶入的工資給付・全勤預設（發給／折半／不給・扣／不扣）',
  '請假預設：病假': '主管核准時帶入的工資給付・全勤預設（發給／折半／不給・扣／不扣）',
  '請假預設：喪假': '主管核准時帶入的工資給付・全勤預設（發給／折半／不給・扣／不扣）',
  '請假預設：婚假': '主管核准時帶入的工資給付・全勤預設（發給／折半／不給・扣／不扣）',
  '請假預設：公假': '主管核准時帶入的工資給付・全勤預設（發給／折半／不給・扣／不扣）',
  '請假預設：公差': '主管核准時帶入的工資給付・全勤預設（發給／折半／不給・扣／不扣）',
  '請假預設：產假': '主管核准時帶入的工資給付・全勤預設（發給／折半／不給・扣／不扣）',
  '請假預設：特休': '主管核准時帶入的工資給付・全勤預設（發給／折半／不給・扣／不扣）',
  '請假預設：補休': '主管核准時帶入的工資給付・全勤預設（發給／折半／不給・扣／不扣）',
  '請假預設：家庭照顧假': '主管核准時帶入的工資給付預設；依法不扣全勤。可請小時，計入事假 14 日，全年 7 日為限',
  '請假預設：生理假': '主管核准時帶入的工資給付預設；依法不扣全勤。每月 1 日',
  '請假預設：公傷病假': '主管核准時帶入的工資給付預設；依法不扣全勤',
  '請假預設：產檢假': '主管核准時帶入的工資給付預設；依法不扣全勤。共 7 日',
  '請假預設：陪產檢及陪產假': '主管核准時帶入的工資給付預設；依法不扣全勤。共 14 日',
  '請假預設：安胎休養': '主管核准時帶入的工資給付預設；依法不扣全勤',
  '請假預設：其他': '主管核准時帶入的工資給付・全勤預設；空白＝主管逐張選',
  '員工可見班表起日': '同事（非店長、主管）只看得到這天（含）以後的班表、統計、預存時數明細；店長與主管不受限制。格式 YYYY-MM-DD',
  '員工可見請假起日': '同事只看得到這天（含）以後的休假、請假單、出勤異常；班表上這天以前不顯示任何人的休假標記。與上一列各自獨立。格式 YYYY-MM-DD',
  '證明照片保存（年）': '證明照片上傳後保存幾年，到期自動刪除（申請單文字永久保留）',
  '主管姓名': '畫面、Email、列印上「主管」改顯示這個名字；列印的簽核紀錄也印它（空白＝照舊顯示「主管」）',
  '店長姓名': '畫面、Email、列印上「店長」改顯示這個名字（空白＝店長本人在 Staff 的姓名；兩者都空白＝照舊顯示「店長」）',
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

/** 協調回覆時限: a positive number of hours, otherwise the default. */
export function coordinationHours(rules: Rules): number {
  const v = rules.num('協調回覆時限（小時）');
  return v > 0 ? v : RULE_DEFAULTS['協調回覆時限（小時）'];
}

/** Caps on a colleague's own 休早班 / 休晚班: non-negative whole numbers, otherwise the default. */
export function shiftOffCaps(rules: Rules): { perPeriod: number; perDay: Record<Role, number> } {
  const pick = (name: '每期單班休上限' | '單班休每日每班上限：藥師' | '單班休每日每班上限：助理') => {
    const v = rules.num(name);
    return Number.isInteger(v) && v >= 0 ? v : RULE_DEFAULTS[name];
  };
  return { perPeriod: pick('每期單班休上限'), perDay: { pharmacist: pick('單班休每日每班上限：藥師'), assistant: pick('單班休每日每班上限：助理') } };
}

/** 週末早／晚班人數上限: a positive whole number, otherwise the default (same convention as 晚班人數上限). */
export function weekendShiftCaps(rules: Rules): { early: number; late: number } {
  const pick = (name: '週末早班人數上限' | '週末晚班人數上限') => {
    const v = rules.num(name);
    return Number.isInteger(v) && v >= 1 ? v : RULE_DEFAULTS[name];
  };
  return { early: pick('週末早班人數上限'), late: pick('週末晚班人數上限') };
}

/** 晚班人數上限: a positive whole number, otherwise the default (a typo in the sheet must never lift the ceiling). */
export function lateShiftCap(rules: Rules): number {
  const v = rules.num('晚班人數上限');
  return Number.isInteger(v) && v >= 1 ? v : RULE_DEFAULTS['晚班人數上限'];
}

/**
 * 每期上班天數 for a period of `days` days: the rule's value is for six weeks (42 days) and scales with the
 * number of weeks (5 × weeks by default). A bad value (not a positive whole number) falls back to the default,
 * so a typo in the sheet can never lift the rule.
 */
export function periodWorkDays(rules: Rules, days: number): number {
  const v = rules.num('每期上班天數');
  const base = Number.isInteger(v) && v >= 1 ? v : RULE_DEFAULTS['每期上班天數'];
  return Math.round((base * days) / 42);
}

/** 每週上班下限: a whole number from 0 to the weekly target, otherwise the default (capped at the target). */
export function weekMinDays(rules: Rules): number {
  const v = rules.num('每週上班下限');
  const target = rules.num('每週上班目標');
  const base = Number.isInteger(v) && v >= 0 ? v : RULE_DEFAULTS['每週上班下限'];
  return Math.min(base, target);
}

/** A 年假季 week count: a non-negative whole number, otherwise the default 6 (a typo must not move the season). */
export function annualSeasonWeeks(rules: Rules): { before: number; after: number } {
  const pick = (name: '年假季：初一前幾週' | '年假季：初一後幾週') => {
    const v = rules.num(name);
    return Number.isInteger(v) && v >= 0 ? v : RULE_DEFAULTS[name];
  };
  return { before: pick('年假季：初一前幾週'), after: pick('年假季：初一後幾週') };
}

/** 顯示偏離說明: only the literal 是 shows the week notes on the 排班 page, print and images (default 否). */
export function showWeekNotes(rules: Rules): boolean {
  return rules.text('顯示偏離說明') === '是';
}

/** 到時自動公佈: default 是 (also without the row); any other text turns it off, so a typo never publishes. */
export function autoPublishOn(rules: Rules): boolean {
  return rules.text('到時自動公佈') === '是';
}

/** 寄送協調 Email: default 是 (also without the row); any other text turns it off. Independent of 寄送 Email 通知. */
export function coordinationMailOn(rules: Rules): boolean {
  return rules.text('寄送協調 Email') === '是';
}

/** 每期上班天數：扣指定休假: only the literal 是 deducts 指定休假 (default 否 = the #98 reading until the owner confirms). */
export function periodDeductsDesignated(rules: Rules): boolean {
  return rules.text('每期上班天數：扣指定休假') === '是';
}
