// 日時の計算・文面づくり・入力チェック(Google に依存しない部分)のテスト。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const C = createRequire(import.meta.url)('../src/core.js');

// 日本時間の「年月日 時:分」を、世界共通の時刻(ミリ秒)にする。テスト側で独立に計算する。
const jst = (y, mo, d, h, mi = 0) => Date.UTC(y, mo - 1, d, h - 9, mi);

// ---------- 日時の変換と表示 ----------
test('toMs: 日本時間の文字列を時刻にする', () => {
  assert.equal(C.toMs('2026-12-24T10:00'), jst(2026, 12, 24, 10));
  assert.equal(C.toMs('2026-12-25T00:30'), jst(2026, 12, 25, 0, 30));
});

test('toMs: 存在しない日時や形の違う文字列は NaN', () => {
  for (const bad of ['2026-13-01T10:00', '2026-02-30T10:00', '2026-12-24T24:00', '2026-12-24T10:60', '2026-12-24', 'abc', '', null, undefined, 5]) {
    assert.ok(Number.isNaN(C.toMs(bad)), String(bad));
  }
});

test('toLocal: 時刻を日本時間の文字列に戻す(日付をまたぐ時刻でも日本の日付)', () => {
  assert.equal(C.toLocal(jst(2026, 12, 24, 10)), '2026-12-24T10:00');
  assert.equal(C.toLocal(jst(2026, 12, 25, 0, 30)), '2026-12-25T00:30'); // UTC では前日の 15:30
});

test('fmtDay / fmtTime / fmtSpan: 文面に出す形', () => {
  assert.equal(C.fmtDay(jst(2026, 12, 24, 10)), '12月24日(木)');
  assert.equal(C.fmtDay(jst(2027, 1, 3, 0, 30)), '1月3日(日)');
  assert.equal(C.fmtTime(jst(2026, 12, 24, 9, 5)), '9:05');
  assert.equal(C.fmtSpan(jst(2026, 12, 24, 10), jst(2026, 12, 24, 11, 30)), '12月24日(木) 10:00〜11:30');
});

test('durLabel: 所要時間の表示', () => {
  assert.equal(C.durLabel(30), '30分');
  assert.equal(C.durLabel(60), '1時間');
  assert.equal(C.durLabel(90), '1時間30分');
  assert.equal(C.durLabel(120), '2時間');
});

// ---------- 空いている時間帯の整理 ----------
test('cleanRanges: 早い順に並べ、重なる・つながる時間帯は1つにまとめる', () => {
  const r = C.cleanRanges([
    { d: '2026-12-24', f: '14:00', t: '16:00' },
    { d: '2026-12-24', f: '10:00', t: '12:00' },
    { d: '2026-12-24', f: '11:00', t: '13:00' },
    { d: '2026-12-25', f: '09:00', t: '10:00' },
    { d: '2026-12-25', f: '10:00', t: '11:00' },
  ], 60);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.ranges, [
    { s: '2026-12-24T10:00', e: '2026-12-24T13:00' },
    { s: '2026-12-24T14:00', e: '2026-12-24T16:00' },
    { s: '2026-12-25T09:00', e: '2026-12-25T11:00' },
  ]);
});

test('cleanRanges: 終わりが始まりより前・所要時間より短い・日付がおかしい・空・多すぎ は受け付けない', () => {
  assert.ok(C.cleanRanges([{ d: '2026-12-24', f: '12:00', t: '10:00' }], 60).error);
  assert.ok(C.cleanRanges([{ d: '2026-12-24', f: '10:00', t: '10:00' }], 60).error);
  assert.ok(C.cleanRanges([{ d: '2026-12-24', f: '10:00', t: '10:30' }], 60).error);
  assert.ok(C.cleanRanges([{ d: '2026-02-30', f: '10:00', t: '12:00' }], 60).error);
  assert.ok(C.cleanRanges([], 60).error);
  assert.ok(C.cleanRanges(null, 60).error);
  const many = Array.from({ length: 31 }, (_, i) => ({ d: '2027-01-' + String(i + 1).padStart(2, '0'), f: '10:00', t: '12:00' }));
  assert.ok(C.cleanRanges(many, 60).error);
  assert.equal(C.cleanRanges(many.slice(0, 30), 60).ranges.length, 30);
});

test('cleanRanges: 所要時間に足りるかどうかは、つなげたあとの長さで決める', () => {
  const joined = C.cleanRanges([{ d: '2026-12-24', f: '10:00', t: '10:30' }, { d: '2026-12-24', f: '10:30', t: '11:00' }], 60);
  assert.deepEqual(joined.ranges, [{ s: '2026-12-24T10:00', e: '2026-12-24T11:00' }]); // 30分 + 30分 = 1時間
  assert.ok(C.cleanRanges([{ d: '2026-12-24', f: '10:00', t: '10:30' }, { d: '2026-12-24', f: '11:00', t: '11:30' }], 60).error); // 離れていれば足りない
});

// ---------- 選べる開始時刻 ----------
const R = (s, e) => ({ s, e });
const day = (h, mi = 0) => jst(2026, 12, 24, h, mi);
const before = jst(2026, 12, 1, 0);

test('openStarts: 時間帯の中を30分きざみで、終わりまでに収まる開始時刻だけ出す', () => {
  assert.deepEqual(C.openStarts([R('2026-12-24T10:00', '2026-12-24T12:00')], 60, [], before), [day(10), day(10, 30), day(11)]);
  assert.deepEqual(C.openStarts([R('2026-12-24T10:00', '2026-12-24T12:00')], 45, [], before), [day(10), day(10, 30), day(11)]);
  assert.deepEqual(C.openStarts([R('2026-12-24T10:00', '2026-12-24T11:00')], 60, [], before), [day(10)]);
  assert.deepEqual(C.openStarts([R('2026-12-24T10:00', '2026-12-24T10:30')], 60, [], before), []);
});

test('openStarts: カレンダーの予定と少しでも重なる開始時刻は出さない', () => {
  const busy = [{ s: day(10, 30), e: day(11) }];
  assert.deepEqual(C.openStarts([R('2026-12-24T10:00', '2026-12-24T12:00')], 60, busy, before), [day(11)]);
});

test('openStarts: 予定とぴったり隣り合うだけなら選べる', () => {
  const busy = [{ s: day(9), e: day(10) }, { s: day(11), e: day(12) }];
  assert.deepEqual(C.openStarts([R('2026-12-24T10:00', '2026-12-24T12:00')], 60, busy, before), [day(10)]);
});

test('openStarts: もう始まった時刻・ちょうど今の時刻は出さない', () => {
  const ranges = [R('2026-12-24T10:00', '2026-12-24T12:00')];
  assert.deepEqual(C.openStarts(ranges, 60, [], day(10, 15)), [day(10, 30), day(11)]);
  assert.deepEqual(C.openStarts(ranges, 60, [], day(10, 30)), [day(11)]);
  assert.deepEqual(C.openStarts(ranges, 60, [], day(13)), []);
});

test('openStarts: 複数の時間帯は早い順にまとめて出す', () => {
  const got = C.openStarts([R('2026-12-25T13:00', '2026-12-25T14:00'), R('2026-12-24T10:00', '2026-12-24T11:00')], 60, [], before);
  assert.deepEqual(got, [day(10), jst(2026, 12, 25, 13)]);
});

test('openStarts: 所要時間が15分のときは、15分きざみで出す', () => {
  assert.deepEqual(C.openStarts([R('2026-12-24T10:00', '2026-12-24T11:00')], 15, [], before), [day(10), day(10, 15), day(10, 30), day(10, 45)]);
});

// ---------- 文面 ----------
test('windowsOf: 続いている開始時刻を「何時〜何時」の時間帯にまとめる', () => {
  const starts = [day(10), day(10, 30), day(11), day(14)];
  assert.deepEqual(C.windowsOf(starts, 60), [{ s: day(10), e: day(12) }, { s: day(14), e: day(15) }]);
  assert.deepEqual(C.windowsOf([], 60), []);
});

test('windowsOf: あいだに選べない時間があれば、つなげない(ふさがっている時間を空いているように見せない)', () => {
  const busy = [{ s: day(10, 15), e: day(10, 30) }];
  const starts = C.openStarts([R('2026-12-24T10:00', '2026-12-24T11:00')], 15, busy, before);
  assert.deepEqual(starts, [day(10), day(10, 30), day(10, 45)]);
  assert.deepEqual(C.windowsOf(starts, 15), [{ s: day(10), e: day(10, 15) }, { s: day(10, 30), e: day(11) }]);
  assert.deepEqual(C.windowsOf([day(10), day(10, 30)], 45), [{ s: day(10), e: day(11, 15) }]); // 重なっていればつなげる
});

test('candidateLines: 日ごとに1行、同じ日の時間帯は「、」でつなぐ', () => {
  const wins = [{ s: day(10), e: day(12) }, { s: day(14), e: day(15) }, { s: jst(2026, 12, 25, 13), e: jst(2026, 12, 25, 14) }];
  assert.deepEqual(C.candidateLines(wins), ['・12月24日(木) 10:00〜12:00、14:00〜15:00', '・12月25日(金) 13:00〜14:00']);
});

test('buildMessage: ひな形の { } を置き換える', () => {
  const text = C.buildMessage('{件名}の件\n{候補日時}\n所要時間:{所要時間}\n{URL}\n{名前}', {
    件名: 'お打ち合わせ', 候補日時: '・12月24日(木) 10:00〜12:00', 所要時間: '1時間', URL: 'https://example.com/x?id=1', 名前: '上杉',
  });
  assert.equal(text, 'お打ち合わせの件\n・12月24日(木) 10:00〜12:00\n所要時間:1時間\nhttps://example.com/x?id=1\n上杉');
});

test('buildMessage: 中身が空の項目を含む行は、行ごと消す(「場所:」だけ残らない)', () => {
  const text = C.buildMessage('こんにちは\n場所:{場所}\n{URL}\n\n{名前}', { 場所: '', URL: 'https://example.com', 名前: '' });
  assert.equal(text, 'こんにちは\nhttps://example.com');
});

test('buildMessage: {URL} の入った行は、同じ行のほかの項目が空でも消さない(URLのない文面を送ってしまうのを防ぐ)', () => {
  assert.equal(C.buildMessage('場所:{場所} / {URL}\nよろしく', { 場所: '', URL: 'https://example.com' }), '場所: / https://example.com\nよろしく');
});

test('buildMessage: 置き換える中身に { } が入っていても、もう一度は置き換えない', () => {
  assert.equal(C.buildMessage('{件名} {URL}', { 件名: '{URL}の話', URL: 'https://example.com' }), '{URL}の話 https://example.com');
});

// ---------- 入力チェック ----------
test('checkBooking: 前後の空白を取り、名前は必須', () => {
  const ok = C.checkBooking({ name: '  山田 太郎 ', company: ' ABC ', email: ' taro@example.com ', memo: ' よろしく ' });
  assert.deepEqual(ok.value, { name: '山田 太郎', company: 'ABC', email: 'taro@example.com', memo: 'よろしく' });
  assert.ok(C.checkBooking({ name: '   ' }).error);
  assert.ok(C.checkBooking(null).error);
});

test('checkBooking: 名前や会社名の途中の改行・連続した空白は、空白1つにまとめる(メールの件名や予定名が崩れないように)', () => {
  const r = C.checkBooking({ name: '山田\n太郎', company: 'ABC\r\n  株式会社', memo: '1行目\n2行目' });
  assert.deepEqual(r.value, { name: '山田 太郎', company: 'ABC 株式会社', email: '', memo: '1行目\n2行目' });
});

test('checkBooking: メールは空でもよいが、入れるなら正しい形。カンマ区切りで複数は受け付けない', () => {
  assert.equal(C.checkBooking({ name: '山田' }).value.email, '');
  for (const bad of ['taro', 'taro@', '@example.com', 'a@b', 'a@example.com,b@example.com', 'a b@example.com', 'a@example.com\nBcc: x@example.com']) {
    assert.ok(C.checkBooking({ name: '山田', email: bad }).error, bad);
  }
});

test('checkBooking: メールは、点が続く・点で始まる/終わる・全角文字が入る なども受け付けない(カレンダーの招待で失敗する形)', () => {
  for (const bad of ['a@b..c', '.a@example.com', 'a.@example.com', 'a..b@example.com', 'a@example.com.', 'a@.example.com', '山田@example.jp', 'a@例え.jp', 'a\u200b@example.com', 'a@-example.com']) {
    assert.ok(C.checkBooking({ name: '山田', email: bad }).error, bad);
  }
  for (const good of ['taro@example.com', 'taro.yamada+work@mail.example.co.jp', 'T_aro-1@sub-domain.example.com']) {
    assert.equal(C.checkBooking({ name: '山田', email: good }).value.email, good);
  }
});

test('checkBooking: メッセージの改行は \\n にそろえる', () => {
  assert.equal(C.checkBooking({ name: '山田', memo: '1行目\r\n2行目\r3行目' }).value.memo, '1行目\n2行目\n3行目');
});

test('checkBooking: 長すぎる入力は受け付けない', () => {
  assert.ok(C.checkBooking({ name: 'あ'.repeat(61) }).error);
  assert.ok(C.checkBooking({ name: '山田', company: 'あ'.repeat(81) }).error);
  assert.ok(C.checkBooking({ name: '山田', memo: 'あ'.repeat(501) }).error);
  assert.equal(C.checkBooking({ name: 'あ'.repeat(60), memo: 'あ'.repeat(500) }).error, undefined);
});

const pollInput = (over = {}) => ({
  title: ' お打ち合わせ ', duration: 60, place: ' オンライン ', mode: 'single',
  ranges: [{ d: '2026-12-24', f: '10:00', t: '12:00' }], ...over,
});

test('checkPoll: 正しい入力を整えて返す', () => {
  const r = C.checkPoll(pollInput(), before);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.value, {
    title: 'お打ち合わせ', duration: 60, place: 'オンライン', mode: 'single',
    ranges: [{ s: '2026-12-24T10:00', e: '2026-12-24T12:00' }],
  });
});

test('checkPoll: 件名や場所の途中の改行は、空白1つにまとめる', () => {
  const r = C.checkPoll(pollInput({ title: 'お打ち合わせ\n(第2回)', place: '東京\n本社' }), before);
  assert.equal(r.value.title, 'お打ち合わせ (第2回)');
  assert.equal(r.value.place, '東京 本社');
});

test('checkPoll: 件名なし・決まった長さ以外の所要時間・知らない使い方 は受け付けない', () => {
  assert.ok(C.checkPoll(pollInput({ title: '  ' }), before).error);
  assert.ok(C.checkPoll(pollInput({ title: 'あ'.repeat(81) }), before).error);
  assert.ok(C.checkPoll(pollInput({ duration: 7 }), before).error);
  assert.ok(C.checkPoll(pollInput({ duration: '60' }), before).error);
  assert.ok(C.checkPoll(pollInput({ mode: 'everyone' }), before).error);
  assert.equal(C.checkPoll(pollInput({ mode: 'multi' }), before).value.mode, 'multi');
});

test('checkPoll: 選べる時刻が1つも残らない(すべて過去)なら受け付けない', () => {
  assert.ok(C.checkPoll(pollInput(), day(11, 30)).error); // 11:00 開始がもう過ぎている
  assert.equal(C.checkPoll(pollInput(), day(10, 45)).error, undefined); // 11:00 開始がまだ選べる
});

// ---------- 状態・予定の題名・相手用のカレンダー追加リンク ----------
test('pollStatus: 受付中 / 確定(1人用で予約あり) / 終了(選べる時刻がもう無い)', () => {
  const poll = { mode: 'single', duration: 60, ranges: [R('2026-12-24T10:00', '2026-12-24T12:00')] };
  assert.equal(C.pollStatus(poll, 0, before), 'open');
  assert.equal(C.pollStatus(poll, 1, before), 'booked');
  assert.equal(C.pollStatus({ ...poll, mode: 'multi' }, 3, before), 'open');
  assert.equal(C.pollStatus(poll, 0, day(11)), 'expired');
  assert.equal(C.pollStatus(poll, 1, day(11)), 'booked'); // 確定した記録は、時間が過ぎても確定のまま
});

test('eventTitle: カレンダーに入れる予定の題名', () => {
  assert.equal(C.eventTitle('お打ち合わせ', { name: '山田 太郎', company: '' }), 'お打ち合わせ(山田 太郎様)');
  assert.equal(C.eventTitle('お打ち合わせ', { name: '山田 太郎', company: 'ABC株式会社' }), 'お打ち合わせ(ABC株式会社 山田 太郎様)');
});

test('gcalLink: 相手が自分のGoogleカレンダーに追加するためのリンク', () => {
  const link = C.gcalLink('お打ち合わせ', day(10), day(11), 'オンライン');
  const u = new URL(link);
  assert.equal(u.origin + u.pathname, 'https://calendar.google.com/calendar/render');
  assert.equal(u.searchParams.get('action'), 'TEMPLATE');
  assert.equal(u.searchParams.get('text'), 'お打ち合わせ');
  assert.equal(u.searchParams.get('dates'), '20261224T010000Z/20261224T020000Z'); // 日本時間 10:00〜11:00
  assert.equal(u.searchParams.get('location'), 'オンライン');
});

test('daysOf: 相手の画面用に、開始時刻を日ごとにまとめる', () => {
  assert.deepEqual(C.daysOf([day(10), day(10, 30), jst(2026, 12, 25, 13)]), [
    { label: '12月24日(木)', times: [{ v: '2026-12-24T10:00', t: '10:00' }, { v: '2026-12-24T10:30', t: '10:30' }] },
    { label: '12月25日(金)', times: [{ v: '2026-12-25T13:00', t: '13:00' }] },
  ]);
});


// ---------- ウェブアプリのURL ----------
test('webAppUrl: 貼り付けられたウェブアプリのURLを整える(うしろの ? 以降と、アカウントの番号 /u/1 を取り除く)', () => {
  const U = 'https://script.google.com/macros/s/AKfycbx_abc-123/exec';
  assert.equal(C.webAppUrl(U), U);
  assert.equal(C.webAppUrl('  ' + U + '?admin=abc#x  '), U);
  assert.equal(C.webAppUrl('https://script.google.com/macros/u/1/s/AKfycbx_abc-123/exec'), U);
  const work = 'https://script.google.com/a/macros/example.co.jp/s/AKfycbx_abc-123/exec'; // 会社・学校のアカウントの形
  assert.equal(C.webAppUrl(work), work);
  // URLではなく「デプロイID」だけを貼り付けた場合も、URLに直して受け付ける
  assert.equal(C.webAppUrl('AKfycbx_abc-1234567890123456789012345'), 'https://script.google.com/macros/s/AKfycbx_abc-1234567890123456789012345/exec');
});

test('webAppUrl: ウェブアプリのURLでないもの(/dev・編集画面・ほかのサイト・http など)は受け付けない', () => {
  for (const bad of [
    'https://script.google.com/macros/s/AKfycbx_abc-123/dev', 'https://script.google.com/home/projects/1abc/edit',
    'https://example.com/macros/s/AKfycbx/exec', 'http://script.google.com/macros/s/AKfycbx/exec',
    'https://script.google.com/macros/s/AKfycbx/exec/extra', 'https://script.google.com.evil.example/macros/s/AKfycbx/exec',
    'abc', '', null, undefined, 5,
  ]) assert.equal(C.webAppUrl(bad), '', String(bad));
});

// ---------- 相手に送るURL ----------
test('shareUrl: 相手用ページ(Google の外に置いたページ)があれば、そこに「デプロイの番号」と「日程調整の番号」を付けたURLにする', () => {
  const page = 'https://example.github.io/schedule/';
  assert.equal(C.shareUrl('https://script.google.com/macros/s/AKfycbx_abc-123/exec', page, '0123456789abcdef'),
    'https://example.github.io/schedule/?d=AKfycbx_abc-123&id=0123456789abcdef');
  // 会社・学校のアカウントの形のURLでも、番号だけを取り出す
  assert.equal(C.shareUrl('https://script.google.com/a/macros/example.co.jp/s/AKfycbx_abc-123/exec', page, '0123456789abcdef'),
    'https://example.github.io/schedule/?d=AKfycbx_abc-123&id=0123456789abcdef');
});

test('shareUrl: 相手用ページが無い・ウェブアプリのURLから番号を取り出せない ときは、Google のページのURLにする', () => {
  const U = 'https://script.google.com/macros/s/AKfycbx_abc-123/exec';
  assert.equal(C.shareUrl(U, '', '0123456789abcdef'), U + '?id=0123456789abcdef');
  assert.equal(C.shareUrl('https://example.com/cal', 'https://example.github.io/schedule/', '0123456789abcdef'), 'https://example.com/cal?id=0123456789abcdef');
  assert.equal(C.shareUrl('http://127.0.0.1:8787/exec', 'https://example.github.io/schedule/', '0123456789abcdef'), 'http://127.0.0.1:8787/exec?id=0123456789abcdef');
});

// ---------- 管理ページのURL ----------
test('adminUrl: 管理ページも Google の外に置いたページにする。鍵は # のうしろに付ける(サーバーに送られず、記録にも残らない場所)', () => {
  const key = 'a'.repeat(64);
  assert.equal(C.adminUrl('https://script.google.com/macros/s/AKfycbx_abc-123/exec', 'https://example.github.io/schedule/', key),
    'https://example.github.io/schedule/admin.html#d=AKfycbx_abc-123&k=' + key);
});

test('adminUrl: 外のページが無い・ウェブアプリのURLから番号を取り出せない ときは、Google のページのURLにする', () => {
  const key = 'a'.repeat(64);
  assert.equal(C.adminUrl('https://script.google.com/macros/s/AKfycbx_abc-123/exec', '', key), 'https://script.google.com/macros/s/AKfycbx_abc-123/exec?admin=' + key);
  assert.equal(C.adminUrl('http://127.0.0.1:8787/exec', 'https://example.github.io/schedule/', key), 'http://127.0.0.1:8787/exec?admin=' + key);
});
