// 集計の項目(キー)、業種テンプレート、ラベルとヒントの既定値、ステージの判定。
import type { Customer, Hints, Industry, KpiKey, Labels, Stage, User } from './types.ts';

// 優先順位の順(Next View で合意した順)
export const KPI_KEYS: readonly KpiKey[] = ['activity', 'list', 'target', 'approach', 'meeting', 'close', 'close2'];

// 設定画面で「どの項目の名前か」を示す、業種に依らない呼び名
export const KPI_KIND_JA: Record<KpiKey, string> = {
  activity: '活動(1番目)', list: 'リスト(2番目)', target: 'ターゲット(3番目)', approach: 'アプローチ(4番目)',
  meeting: '商談(5番目)', close: '契約・申込(6番目)', close2: '決済・成立(7番目)',
};

export const INDUSTRIES: { key: Industry; name: string }[] = [
  { key: 'insurance', name: '保険' },
  { key: 'realestate', name: '不動産' },
  { key: 'other', name: 'その他' },
];

export function industryName(key: Industry): string {
  return INDUSTRIES.find((i) => i.key === key)?.name ?? key;
}

export function defaultLabels(industry: Industry): Labels {
  const common = { activity: '活動(飲み会・交流会)', list: 'リスト', target: 'ターゲット', approach: 'アプローチ', meeting: '商談' };
  switch (industry) {
    case 'insurance':
      return { ...common, close: '申込', close2: '成立' };
    case 'realestate':
      return { ...common, close: '契約', close2: '決済' };
    default:
      return { ...common, activity: '活動', close: '契約', close2: '' };
  }
}

export function defaultHints(): Hints {
  return {
    activity: '飲み会・紹介依頼・交流の場に顔を出し、新しい人と会う予定を入れる。',
    list: '会った人をその日のうちに登録する。紹介者に次の紹介をお願いする。',
    target: 'リストの中から見込みのある人を選び、ターゲットにする。',
    approach: 'ターゲットに連絡してアポを打診する。返信がない人は紹介者経由で再アプローチ。',
    meeting: 'アポが取れた人に商談の日程を具体的に提案する(候補日を2つ出す)。',
    close: '商談済みの人のクロージングと書類回収を進める。',
    close2: '申込済みの人の手続きを追い、抜け漏れをなくす。',
  };
}

function parseJson<T>(s: string | null): Partial<T> {
  if (!s) return {};
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' ? (v as Partial<T>) : {};
  } catch {
    return {};
  }
}

// 利用者の設定からラベルを得る(欠けている項目はテンプレートで補う)
export function labelsOf(user: Pick<User, 'industry' | 'labels_json'>): Labels {
  const base = defaultLabels(user.industry);
  const saved = parseJson<Labels>(user.labels_json);
  const out = { ...base };
  for (const k of KPI_KEYS) {
    const v = saved[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  }
  return out;
}

export function hintsOf(user: Pick<User, 'hints_json'>): Hints {
  const base = defaultHints();
  const saved = parseJson<Hints>(user.hints_json);
  const out = { ...base };
  for (const k of KPI_KEYS) {
    const v = saved[k];
    if (typeof v === 'string') out[k] = v.trim();
  }
  return out;
}

// 上から順に強い
export const STAGES: readonly Stage[] = ['close2', 'close', 'meeting', 'approach', 'approach_planned', 'target', 'list'];

type StageInput = Pick<Customer, 'is_target' | 'approach_planned' | 'approach_at' | 'meeting_at' | 'close_at' | 'close2_at'>;

export function stageOf(c: StageInput, useClose2: boolean): Stage {
  if (useClose2 && c.close2_at) return 'close2';
  if (c.close_at) return 'close';
  if (c.meeting_at) return 'meeting';
  if (c.approach_at) return 'approach';
  if (c.approach_planned) return 'approach_planned';
  if (c.is_target) return 'target';
  return 'list';
}

export function stageLabel(labels: Labels, stage: Stage): string {
  switch (stage) {
    case 'approach_planned':
      return labels.approach + '予定';
    case 'approach':
      return labels.approach + '済';
    default:
      return labels[stage];
  }
}

// ターゲット以上(集計用)。Next View の数字3以上に合わせ、アプローチ予定だけの人は含めない。
export function isTargetOrAbove(c: StageInput): boolean {
  return Boolean(c.is_target || c.approach_at || c.meeting_at || c.close_at || c.close2_at);
}
