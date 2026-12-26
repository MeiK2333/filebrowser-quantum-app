export interface ServerProfile {
  id: string;
  name: string;
  url: string;
  username: string;
  password: string;
  savePassword: boolean;
}

export interface ScopePermissions {
  view: boolean;
  download: boolean;
  modify: boolean;
  delete: boolean;
  create: boolean;
}

export interface ScopeInfo {
  name: string;
  scope: string;
  permissions: ScopePermissions;
}

export interface UserPermissions {
  api: boolean;
  admin: boolean;
  share: boolean;
  realtime?: boolean;
}

export interface UserInfo {
  username: string;
  scopes: ScopeInfo[];
  permissions: UserPermissions;
  darkMode?: boolean;
  locale?: string;
  showHidden?: boolean;
}

export interface ResourceItem {
  name: string;
  size: number;
  created?: string;
  modified?: string;
  type: string;
  hidden?: boolean;
  hasPreview?: boolean;
  isShared?: boolean;
  viewToken?: string;
  path?: string;
  source?: string;
  content?: string;
  isDir?: boolean;
}

export interface DirectoryInfo extends ResourceItem {
  path: string;
  source: string;
  folders?: ResourceItem[];
  files?: ResourceItem[];
}

export interface SearchResult {
  path: string;
  type: string;
  size: number;
  modified?: string;
  created?: string;
  hasPreview?: boolean;
  source: string;
}

export interface MoveCopyItem {
  fromSource: string;
  fromPath: string;
  toSource: string;
  toPath: string;
  message?: string;
}

export interface MoveCopyResponse {
  succeeded?: MoveCopyItem[];
  failed?: MoveCopyItem[];
}

export interface BulkDeleteItem {
  source: string;
  path: string;
  message?: string;
}

export interface BulkDeleteResponse {
  succeeded?: BulkDeleteItem[];
  failed?: BulkDeleteItem[];
}

export interface ShareLink {
  hash: string;
  path: string;
  source: string;
  shareURL?: string;
  downloadURL?: string;
  expire?: number;
  hasPassword?: boolean;
  downloads?: number;
  downloadsLimit?: number;
  singleFileShare?: boolean;
  title?: string;
}

/** Metadata attached to an activity event returned by `/api/tools/activity`. */
export interface ActivityEventDetails {
  targetUsername?: string;
  path?: string;
  targetPath?: string;
  loginMethod?: string;
  bytes?: number;
}

/** One server-side activity log entry (timestamps in Unix seconds). */
export interface ActivityEvent {
  id: number;
  createdAt: number;
  username: string;
  eventType: string;
  source?: string;
  path?: string;
  targetPath?: string;
  shareHash?: string;
  tokenName?: string;
  authMethod?: string;
  ipAddress?: string;
  details?: ActivityEventDetails;
}

/** Paginated response from `GET /api/tools/activity`. */
export interface ActivityListResponse {
  items: ActivityEvent[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/** One aggregated bucket from `GET /api/tools/activity/grouped`. */
export interface ActivityStatsBucket {
  bucket: number;
  seriesKey: string;
  seriesLabel?: string;
  count: number;
  eventType?: string;
}

/** Response from `GET /api/tools/activity/grouped`. */
export interface ActivityGroupedResponse {
  buckets: ActivityStatsBucket[];
}

export type SortKey = "name" | "size" | "modified" | "type";
export type SortDir = "asc" | "desc";
export type ViewMode = "list" | "grid";
export type ThemeScheme = "system" | "light" | "dark";

export interface AppPreferences {
  sortKey: SortKey;
  sortDir: SortDir;
  viewMode: ViewMode;
  showHidden: boolean;
  themeScheme: ThemeScheme;
  maxConcurrentDownloads: number;
}

export interface SavedSession {
  profileId: string;
  url: string;
  username: string;
  token: string;
  lastSource?: string;
  lastPath?: string;
}

export type FileCategory =
  | "folder"
  | "image"
  | "video"
  | "audio"
  | "text"
  | "archive"
  | "pdf"
  | "other";
