// 日付の扱い。日付は 'YYYY-MM-DD'、月は 'YYYY-MM' の文字列。時刻の基準は日本時間。

const JST_OFFSET_MS = 9 * 3600 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

// 今日(日本時間)の日付
export function todayJst(now: Date): string {
  const d = new Date(now.getTime() + JST_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
}

// b − a の日数
export function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

export function formatMonthJa(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${y}年${m}月`;
}

export function formatDateJa(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  return `${m}/${d}`;
}

// 2026/12/10
export function formatDateFullJa(date: string): string {
  return date.replace(/-/g, '/');
}

// ISO 日時を日本時間の「12/10 15:04」にする
export function formatDateTimeJa(iso: string): string {
  const d = new Date(Date.parse(iso) + JST_OFFSET_MS);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

// ISO 日時を日本時間の日付(YYYY-MM-DD)にする
export function dateOfIso(iso: string): string {
  return todayJst(new Date(iso));
}

function toHalfWidth(s: string): string {
  return s.replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

function validDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1) return null;
  const month = `${y}-${pad2(m)}`;
  if (d > daysInMonth(month)) return null;
  return `${month}-${pad2(d)}`;
}

// 人が入れた日付を解釈する。年なし(12/10)は今年、全角は半角に直す。読めなければ null。
export function parseDateInput(input: string, today: string): string | null {
  const s = toHalfWidth(input).trim().replace(/[年月／.\-]/g, '/').replace(/日$/, '');
  if (!s) return null;
  const full = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (full) return validDate(Number(full[1]), Number(full[2]), Number(full[3]));
  const short = s.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (short) return validDate(Number(today.slice(0, 4)), Number(short[1]), Number(short[2]));
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) return validDate(Number(compact[1]), Number(compact[2]), Number(compact[3]));
  return null;
}
