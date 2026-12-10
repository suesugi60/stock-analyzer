// アプリ全体で使う型。

export type Env = {
  ORG: DurableObjectNamespace;
  ASSETS: Fetcher;
  // テストで「今」を固定するための ISO 日時(任意)
  FAKE_NOW?: string;
  // コンサルが1人だけでパスワードを忘れたときの非常手段(任意)
  RECOVERY_KEY?: string;
};

export type Role = 'consultant' | 'member';
export type Industry = 'insurance' | 'realestate' | 'other';

// 集計の項目(優先順位の順)
export type KpiKey = 'activity' | 'list' | 'target' | 'approach' | 'meeting' | 'close' | 'close2';
export type Labels = Record<KpiKey, string>;
export type Hints = Record<KpiKey, string>;

// 見込み客のステージ(上から順に強い)
export type Stage = 'close2' | 'close' | 'meeting' | 'approach' | 'approach_planned' | 'target' | 'list';

export type User = {
  id: number;
  email: string;
  name: string;
  role: Role;
  password_hash: string;
  industry: Industry;
  labels_json: string | null;
  use_close2: number;
  hints_json: string | null;
  disabled: number;
  created_at: string;
  last_login_at: string | null;
};

export type Customer = {
  id: number;
  user_id: number;
  name: string;
  referrer: string;
  company: string;
  income: string;
  age: string;
  memo: string;
  next_action: string;
  met_at: string | null;
  is_target: number;
  target_at: string | null;
  approach_planned: number;
  approach_at: string | null;
  meeting_at: string | null;
  close_at: string | null;
  close2_at: string | null;
  archived: number;
  created_at: string;
  updated_at: string;
};

// 画面や CSV から受け取る、保存前の見込み客
export type NewCustomer = Omit<Customer, 'id' | 'user_id' | 'target_at' | 'archived' | 'created_at' | 'updated_at'>;

export type Activity = {
  id: number;
  user_id: number;
  date: string;
  label: string;
  note: string;
  created_at: string;
};

export type Task = {
  id: number;
  user_id: number;
  title: string;
  due_date: string | null;
  done_at: string | null;
  created_at: string;
};

export type Invite = {
  id: number;
  token_hash: string;
  email: string;
  name: string;
  role: Role;
  user_id: number | null;
  created_by: number;
  expires_at: string;
  accepted_at: string | null;
  created_at: string;
};
