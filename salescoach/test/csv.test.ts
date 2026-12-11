import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCsv, parseCsv, csvHeaders, customersToCsv, csvToCustomers } from '../src/csv.ts';
import { defaultLabels } from '../src/labels.ts';
import type { Customer } from '../src/types.ts';

const today = '2026-12-10';
const ins = defaultLabels('insurance');
const re = defaultLabels('realestate');

function customer(p: Partial<Customer>): Customer {
  return {
    id: 1, user_id: 1, name: '山田 太郎', referrer: '鈴木', company: '株式会社A', income: '800', age: '35', memo: '状況メモ', next_action: '電話',
    met_at: '2026-12-01', is_target: 1, target_at: '2026-12-01', approach_planned: 1, approach_at: '2026-12-05', meeting_at: null,
    close_at: null, close2_at: null, archived: 0, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-05T00:00:00Z',
    ...p,
  };
}

test('toCsv は BOM 付き CRLF で、必要な欄だけ引用する', () => {
  const s = toCsv([['a', 'b,c', 'd"e', 'f\ng'], ['1', '', ' x', '2']]);
  assert.equal(s, '﻿a,"b,c","d""e","f\ng"\r\n1,, x,2\r\n');
});

test('parseCsv は引用・改行・CRLF・BOM・空行を扱う', () => {
  const rows = parseCsv('﻿a,"b,c","d""e","f\ng"\r\n\r\n1,,x,2\n');
  assert.deepEqual(rows, [['a', 'b,c', 'd"e', 'f\ng'], ['1', '', 'x', '2']]);
});

test('見出しはラベルに合わせる', () => {
  assert.deepEqual(csvHeaders(ins, true), ['名前', '紹介者', '会社名', '年収', '年齢', '出会った日', 'ターゲット', 'アプローチ予定', 'アプローチ日', '商談日', '申込日', '成立日', '状況', 'ネクストアクション', 'ステージ']);
  assert.deepEqual(csvHeaders(re, false), ['名前', '紹介者', '会社名', '年収', '年齢', '出会った日', 'ターゲット', 'アプローチ予定', 'アプローチ日', '商談日', '契約日', '状況', 'ネクストアクション', 'ステージ']);
});

test('書き出して読み戻すと同じになる', () => {
  const list = [
    customer({}),
    customer({ id: 2, name: '佐藤, 花子', memo: '「引用」と\n改行', meeting_at: '2026-12-08', close_at: '2026-12-09', close2_at: '2026-12-10', is_target: 0, approach_planned: 0 }),
  ];
  const text = customersToCsv(list, ins, true);
  const lines = text.split('\r\n');
  assert.equal(lines[0], '﻿' + csvHeaders(ins, true).join(','));
  assert.match(lines[1], /^山田 太郎,鈴木,株式会社A,800,35,2026\/12\/01,はい,はい,2026\/12\/05,,,,状況メモ,電話,アプローチ済$/);

  const { rows, errors } = csvToCustomers(text, ins, today);
  assert.deepEqual(errors, []);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    name: '山田 太郎', referrer: '鈴木', company: '株式会社A', income: '800', age: '35', memo: '状況メモ', next_action: '電話',
    met_at: '2026-12-01', is_target: 1, approach_planned: 1, approach_at: '2026-12-05', meeting_at: null, close_at: null, close2_at: null,
  });
  assert.equal(rows[1].name, '佐藤, 花子');
  assert.equal(rows[1].memo, '「引用」と\n改行');
  assert.equal(rows[1].close_at, '2026-12-09');
  assert.equal(rows[1].close2_at, '2026-12-10');
  assert.equal(rows[1].is_target, 0);
});

test('不動産の見出し(契約日・決済日)でも、保険の見出しでも読める', () => {
  const text = '名前,契約日,決済日\n田中,12/1,２０２６/１２/５\n';
  const { rows, errors } = csvToCustomers(text, re, today);
  assert.deepEqual(errors, []);
  assert.equal(rows[0].close_at, '2026-12-01');
  assert.equal(rows[0].close2_at, '2026-12-05');
  // 保険ラベルの利用者が不動産の見出しのファイルを読んでも同じ
  const r2 = csvToCustomers(text, ins, today);
  assert.equal(r2.rows[0].close_at, '2026-12-01');
});

test('見出しの順が違っても名前で対応し、真偽は 1/はい/✅/☑️/TRUE を受け付ける', () => {
  const text = 'ターゲット,名前,アプローチ予定\n1,A,✅\nはい,B,☑️\nTRUE,C,\n,D,いいえ\n';
  const { rows, errors } = csvToCustomers(text, ins, today);
  assert.deepEqual(errors, []);
  assert.deepEqual(rows.map((r) => [r.name, r.is_target, r.approach_planned]), [['A', 1, 1], ['B', 1, 1], ['C', 1, 0], ['D', 0, 0]]);
});

test('「名前」の見出しが無いと取り込まない', () => {
  const { rows, errors } = csvToCustomers('会社名,年齢\nA,30\n', ins, today);
  assert.equal(rows.length, 0);
  // 「氏名」は「名前」の別名として受け付ける
  assert.equal(csvToCustomers('氏名,会社名\n山田,A\n', ins, today).rows[0].name, '山田');
  assert.deepEqual(errors, ['見出し「名前」が見つかりません。1行目に「名前」を含む見出しを入れてください。']);
});

test('名前が空の行と日付が読めない行は飛ばして理由を返す', () => {
  const text = '名前,出会った日\n,12/1\n山田,abc\n佐藤,12/2\n\n';
  const { rows, errors } = csvToCustomers(text, ins, today);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, '佐藤');
  assert.deepEqual(errors, ['2行目: 名前が空です。', '3行目: 出会った日「abc」が日付として読めません。']);
});

test('空のファイルや見出しだけのファイル', () => {
  assert.deepEqual(csvToCustomers('', ins, today).errors, ['ファイルが空です。']);
  const r = csvToCustomers('名前,会社名\n', ins, today);
  assert.equal(r.rows.length, 0);
  assert.deepEqual(r.errors, []);
});
