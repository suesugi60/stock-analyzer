// CSV の読み書き。UTF-8(BOM 付き)、見出しは名前で対応する。
import { parseDateInput } from './dates.ts';
import { stageLabel, stageOf } from './labels.ts';
import type { Customer, Labels, NewCustomer } from './types.ts';

const BOM = '﻿';

function quote(v: string): string {
  if (/[",\r\n]/.test(v)) return '"' + v.replace(/"/g, '""') + '"';
  return v;
}

export function toCsv(rows: string[][]): string {
  return BOM + rows.map((r) => r.map(quote).join(',')).join('\r\n') + '\r\n';
}

export function parseCsv(text: string): string[][] {
  const s = text.startsWith(BOM) ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  const endRow = () => {
    row.push(field);
    field = '';
    if (row.some((v) => v !== '')) rows.push(row);
    row = [];
  };
  while (i < s.length) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      field += ch; i++; continue;
    }
    if (ch === '"') { quoted = true; i++; continue; }
    if (ch === ',') { row.push(field); field = ''; i++; continue; }
    if (ch === '\r') { i++; continue; }
    if (ch === '\n') { endRow(); i++; continue; }
    field += ch; i++;
  }
  if (field !== '' || row.length > 0) endRow();
  return rows;
}

export function csvHeaders(labels: Labels, useClose2: boolean): string[] {
  const h = ['名前', '紹介者', '会社名', '年収', '年齢', '出会った日', 'ターゲット', 'アプローチ予定', 'アプローチ日', '商談日', labels.close + '日'];
  if (useClose2) h.push(labels.close2 + '日');
  h.push('状況', 'ネクストアクション', 'ステージ');
  return h;
}

function dateOut(d: string | null): string {
  return d ? d.replace(/-/g, '/') : '';
}

function flag(v: number): string {
  return v ? 'はい' : '';
}

export function customersToCsv(customers: Customer[], labels: Labels, useClose2: boolean): string {
  const rows: string[][] = [csvHeaders(labels, useClose2)];
  for (const c of customers) {
    const r = [c.name, c.referrer, c.company, c.income, c.age, dateOut(c.met_at), flag(c.is_target), flag(c.approach_planned),
      dateOut(c.approach_at), dateOut(c.meeting_at), dateOut(c.close_at)];
    if (useClose2) r.push(dateOut(c.close2_at));
    r.push(c.memo, c.next_action, stageLabel(labels, stageOf(c, useClose2)));
    rows.push(r);
  }
  return toCsv(rows);
}

// 見出しの別名(どの業種のラベルで書き出した CSV でも読めるように)
const ALIASES: Record<string, string[]> = {
  name: ['名前', '氏名'],
  referrer: ['紹介者', '紹介元'],
  company: ['会社名', '勤務先', '会社'],
  income: ['年収'],
  age: ['年齢'],
  met_at: ['出会った日', '出会い日', '初回接触日'],
  is_target: ['ターゲット'],
  approach_planned: ['アプローチ予定', 'AP予定'],
  approach_at: ['アプローチ日', 'AP日', 'アプローチ実施日'],
  meeting_at: ['商談日'],
  close_at: ['申込日', '契約日', '成約日'],
  close2_at: ['成立日', '決済日'],
  memo: ['状況', 'メモ', '状況メモ'],
  next_action: ['ネクストアクション', '次の行動'],
};

const TRUTHY = new Set(['1', 'はい', '✅', '☑️', '☑', '✔', '✔️', 'true', 'yes', '○', '〇', '●', 'y']);

function truthy(v: string): number {
  return TRUTHY.has(v.trim().toLowerCase()) ? 1 : 0;
}

export function csvToCustomers(text: string, labels: Labels, today: string): { rows: NewCustomer[]; errors: string[] } {
  const errors: string[] = [];
  const table = parseCsv(text);
  if (table.length === 0) return { rows: [], errors: ['ファイルが空です。'] };

  const header = table[0].map((h) => h.trim());
  const col: Partial<Record<keyof typeof ALIASES, number>> = {};
  // ラベルに合わせた見出しも別名に加える
  const aliases: Record<string, string[]> = {
    ...ALIASES,
    close_at: [...ALIASES.close_at, labels.close + '日'],
    close2_at: [...ALIASES.close2_at, labels.close2 + '日'],
  };
  for (const [key, names] of Object.entries(aliases)) {
    const idx = header.findIndex((h) => names.includes(h));
    if (idx >= 0) col[key as keyof typeof ALIASES] = idx;
  }
  if (col.name === undefined) {
    return { rows: [], errors: ['見出し「名前」が見つかりません。1行目に「名前」を含む見出しを入れてください。'] };
  }

  const rows: NewCustomer[] = [];
  const dateKeys = [
    ['met_at', '出会った日'], ['approach_at', 'アプローチ日'], ['meeting_at', '商談日'], ['close_at', labels.close + '日'], ['close2_at', labels.close2 + '日'],
  ] as const;

  for (let r = 1; r < table.length; r++) {
    const line = table[r];
    const get = (key: keyof typeof ALIASES) => (col[key] === undefined ? '' : (line[col[key]!] ?? '').trim());
    const name = get('name');
    if (!name) { errors.push(`${r + 1}行目: 名前が空です。`); continue; }
    const dates: Record<string, string | null> = {};
    let bad = false;
    for (const [key, label] of dateKeys) {
      const raw = get(key);
      if (!raw) { dates[key] = null; continue; }
      const d = parseDateInput(raw, today);
      if (!d) { errors.push(`${r + 1}行目: ${label}「${raw}」が日付として読めません。`); bad = true; break; }
      dates[key] = d;
    }
    if (bad) continue;
    rows.push({
      name,
      referrer: get('referrer'),
      company: get('company'),
      income: get('income'),
      age: get('age'),
      memo: get('memo'),
      next_action: get('next_action'),
      met_at: dates.met_at,
      is_target: truthy(get('is_target')),
      approach_planned: truthy(get('approach_planned')),
      approach_at: dates.approach_at,
      meeting_at: dates.meeting_at,
      close_at: dates.close_at,
      close2_at: dates.close2_at,
    });
  }
  return { rows, errors };
}
