import type { LeaveKind } from './types';

/** 請假單 假別 as written on the form, in lists and on LeavePayroll. */
export const LEAVE_KIND_LABEL: Record<LeaveKind, string> = {
  business: '公差',
  official: '公假',
  personal: '事假',
  sick: '病假',
  bereavement: '喪假',
  marriage: '婚假',
  maternity: '產假',
  compTime: '補休',
  special: '特休',
  familyCare: '家庭照顧假',
  menstrual: '生理假',
  occupational: '公傷病假',
  prenatal: '產檢假',
  paternity: '陪產檢及陪產假',
  pregnancyRest: '安胎休養',
  other: '其他',
};

/** The one character a roster cell has room for; every kind its own. 特休 has the colour of the registered 特休 instead. */
export const LEAVE_KIND_CHAR: Record<Exclude<LeaveKind, 'special'>, string> = {
  business: '差',
  official: '公',
  personal: '事',
  sick: '病',
  bereavement: '喪',
  marriage: '婚',
  maternity: '產',
  compTime: '補',
  familyCare: '家',
  menstrual: '生',
  occupational: '傷',
  prenatal: '檢',
  paternity: '陪',
  pregnancyRest: '安',
  other: '他',
};
