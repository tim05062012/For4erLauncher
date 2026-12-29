export type LoaderType = 'vanilla' | 'fabric' | 'quilt' | 'forge' | 'neoforge';
export type ModSource = 'modrinth' | 'curseforge';
export type ContentType = 'mod' | 'resourcepack' | 'shader' | 'world';
export type ContentSort = 'relevance' | 'downloads' | 'updated' | 'newest';

export interface AccountPublic {
  id: string;
  type: 'offline' | 'microsoft';
  name: string;
  uuid: string;
  skinUrl?: string;
  expiresAt?: number;
}

export interface Settings {
  memoryMb: number;
  javaPath: string;
  curseforgeApiKey: string;
  msaClientId: string;
  showConsole: boolean;
  autoUpdate: boolean;
  minecraftDir: string;
  themeAccent: string;
  themeAccent2: string;
  themeBg: string;
}

export interface PathsInfo {
  dataDir: string;
  mcDir: string;
  instancesDir: string;
  defaultMcDir: string;
  defaultInstancesDir: string;
  customRoot: string;
  isCustom: boolean;
}

export interface MigrationInfo {
  movedItems?: string[];
  movedCount?: number;
  skippedExisting?: string[];
  warnings?: string[];
  bytes?: number;
  totalBytes?: number;
}

export interface UpdateProgress {
  done: number;
  total: number;
  percent: number | null;
}

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'latest'
  | 'downloading'
  | 'ready'
  | 'restarting'
  | 'error';

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  kind: 'portable' | 'unpacked' | 'dev' | string;
  canSelfUpdate: boolean;
  available: boolean;
  version: string | null;
  notes: string;
  publishedAt: string;
  releaseUrl: string;
  assetUrl: string;
  error: string;
  progress: UpdateProgress | null;
  checkedAt: number;
  logPath?: string;
}

export interface LoaderInfo {
  type: LoaderType;
  version: string;
}

export interface InstanceMeta {
  id: string;
  name: string;
  mcVersion: string;
  loader: LoaderInfo | null;
  createdAt: number;
}

export interface GameState {
  running: boolean;
  instanceId: string | null;
  pid: number | null;
}

export interface Snapshot {
  settings: Settings;
  accounts: AccountPublic[];
  selectedAccountId: string | null;
  selectedInstanceId: string | null;
  game: GameState;
  paths?: PathsInfo;
}

export interface AppInfo {
  appName: string;
  version: string;
  electron: string;
  dataDir: string;
  platform: string;
}

export interface TaskState {
  taskId: string | null;
  channel: string;
  active: boolean;
  title: string;
  detail: string;
  bytesDone: number;
  bytesTotal: number;
  current: number;
  total: number;
  error?: string;
  ok?: boolean;
}

export interface TaskEvent {
  type: 'start' | 'progress' | 'log' | 'end';
  taskId: string;
  channel: string;
  title?: string;
  detail?: string;
  bytesDone?: number;
  bytesTotal?: number;
  current?: number;
  total?: number;
  line?: string;
  ok?: boolean;
  error?: string;
}

export interface AuthState {
  phase: 'idle' | 'code' | 'exchanging' | 'success' | 'error';
  userCode?: string;
  verificationUri?: string;
  expiresIn?: number;
  error?: string;
  account?: AccountPublic;
}

export interface AuthEvent {
  state: 'waiting' | 'exchanging' | 'success' | 'error' | 'cancelled';
  message?: string;
  account?: AccountPublic;
}

export interface McVersion {
  id: string;
  type: 'release' | 'snapshot' | 'old_beta' | 'old_alpha' | string;
  releaseTime: string;
}

export interface VersionList {
  latest: { release?: string; snapshot?: string };
  versions: McVersion[];
}

export interface LoaderVersionOption {
  version: string;
  label: string;
  stable: boolean;
  loaderVersion?: string;
}

export interface LoaderAvailability {
  ok: boolean;
  versions: LoaderVersionOption[];
  error?: string;
}

export type LoadersMap = Record<LoaderType, LoaderAvailability>;

export interface ModSearchItem {
  id: string | number;
  source: ModSource;
  contentType?: ContentType;
  title: string;
  author: string;
  description: string;
  iconUrl: string;
  downloads: number;
  categories: string[];
  projectUrl: string;
  installed: boolean;
}

export interface ModSearchResult {
  items: ModSearchItem[];
  total: number;
  offset: number;
  source: ModSource;
  contentType?: ContentType;
  needKey?: boolean;
  unsupported?: boolean;
  note?: string;
}

export interface InstalledMod {
  fileName: string;
  baseName: string;
  displayName: string;
  size: number;
  disabled: boolean;
  kind?: 'file' | 'dir';
  toggleable?: boolean;
  contentType?: ContentType;
}

export interface ModInstallResult {
  installed: { title: string; fileName: string; version?: string; projectId: string | number; source: ModSource; contentType?: ContentType }[];
  warnings: string[];
  list: InstalledMod[];
}

export interface FilterCategory {
  value: string;
  label: string;
}

export interface FilterGroup {
  header: string;
  categories: FilterCategory[];
}

export interface ContentCategories {
  source: ModSource;
  contentType: ContentType;
  groups: FilterGroup[];
  multiple?: boolean;
  needKey?: boolean;
  unsupported?: boolean;
  note?: string;
}

export interface Toast {
  id: number;
  text: string;
  kind: 'ok' | 'error' | 'info';
}
