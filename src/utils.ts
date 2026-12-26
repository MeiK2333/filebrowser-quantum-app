import type { FileCategory, ResourceItem, SortDir, SortKey } from "./types";

export function normalizeBaseUrl(raw: string): string {
  let trimmed = raw.trim();
  if (!trimmed) return "";
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = "http://" + trimmed;
  }
  return trimmed.replace(/\/+$/, "");
}

export function normalizePath(path: string): string {
  if (!path || path === "/") return "/";
  let cleaned = path.replace(/\\/g, "/").replace(/\/+/g, "/");
  if (!cleaned.startsWith("/")) cleaned = "/" + cleaned;
  if (cleaned.length > 1 && cleaned.endsWith("/")) {
    cleaned = cleaned.slice(0, -1);
  }
  return cleaned;
}

export function joinPath(dir: string, name: string): string {
  const base = normalizePath(dir);
  const child = name.replace(/^\/+/, "").replace(/\/+$/, "");
  if (!child) return base;
  return base === "/" ? `/${child}` : `${base}/${child}`;
}

export function parentPath(path: string): string {
  const norm = normalizePath(path);
  if (norm === "/") return "/";
  const idx = norm.lastIndexOf("/");
  if (idx <= 0) return "/";
  return norm.slice(0, idx);
}

export function fileName(path: string): string {
  const norm = normalizePath(path);
  if (norm === "/") return "/";
  const idx = norm.lastIndexOf("/");
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

export function fileExtension(name: string): string {
  const base = fileName(name);
  const idx = base.lastIndexOf(".");
  if (idx <= 0 || idx === base.length - 1) return "";
  return base.slice(idx + 1).toLowerCase();
}

export interface BreadcrumbPart {
  label: string;
  path: string;
}

export function splitBreadcrumbs(path: string, rootLabel: string): BreadcrumbPart[] {
  const norm = normalizePath(path);
  const parts: BreadcrumbPart[] = [{ label: rootLabel || "/", path: "/" }];
  if (norm === "/") return parts;
  const segments = norm.slice(1).split("/");
  let current = "";
  for (const seg of segments) {
    current += "/" + seg;
    parts.push({ label: seg, path: current });
  }
  return parts;
}

export function formatBytes(bytes: number | undefined | null): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes) || bytes < 0) {
    return "0 B";
  }
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${i === 0 ? Math.round(value) : value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[i]}`;
}

export function formatDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

const IMAGE_EXTS = new Set([
  "jpg", "jpeg", "png", "gif", "webp", "bmp", "svg", "heic", "heif", "avif", "ico",
]);
const VIDEO_EXTS = new Set([
  "mp4", "mkv", "mov", "webm", "avi", "m4v", "3gp", "flv", "ts", "wmv",
]);
const AUDIO_EXTS = new Set([
  "mp3", "wav", "ogg", "flac", "m4a", "aac", "opus", "wma",
]);
const ARCHIVE_EXTS = new Set([
  "zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar",
]);
const TEXT_EXTS = new Set([
  "txt", "md", "markdown", "json", "yaml", "yml", "xml", "html", "htm", "css",
  "scss", "less", "js", "jsx", "ts", "tsx", "mjs", "cjs", "py", "rb", "go",
  "rs", "java", "kt", "kts", "c", "h", "cpp", "hpp", "cs", "php", "sh", "bash",
  "zsh", "ps1", "bat", "cmd", "ini", "cfg", "conf", "toml", "env", "log", "csv",
  "tsv", "sql", "graphql", "dockerfile", "makefile", "gitignore", "properties",
]);

export function isDirItem(item: Pick<ResourceItem, "type" | "isDir">): boolean {
  return Boolean(item.isDir || item.type === "directory");
}

export function getFileCategory(item: Pick<ResourceItem, "name" | "type" | "isDir">): FileCategory {
  if (isDirItem(item)) return "folder";
  const mime = (item.type || "").toLowerCase();
  const ext = fileExtension(item.name);

  if (mime.startsWith("image/") || IMAGE_EXTS.has(ext)) return "image";
  if (mime.startsWith("video/") || VIDEO_EXTS.has(ext)) return "video";
  if (mime.startsWith("audio/") || AUDIO_EXTS.has(ext)) return "audio";
  if (mime === "application/pdf" || ext === "pdf") return "pdf";
  if (
    ARCHIVE_EXTS.has(ext) ||
    mime.includes("zip") ||
    mime.includes("tar") ||
    mime.includes("gzip") ||
    mime.includes("compressed")
  ) {
    return "archive";
  }
  if (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml" ||
    mime === "application/javascript" ||
    mime === "application/x-yaml" ||
    TEXT_EXTS.has(ext)
  ) {
    return "text";
  }
  return "other";
}

export function isExtractableArchive(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.endsWith(".zip") ||
    lower.endsWith(".tar.gz") ||
    lower.endsWith(".tgz") ||
    lower.endsWith(".tar")
  );
}

export function getCategoryVisual(category: FileCategory, name: string): {
  tag: string;
  bgClass: string;
  textClass: string;
} {
  switch (category) {
    case "folder":
      return { tag: "DIR", bgClass: "bg-amber-500/15", textClass: "text-amber-600 dark:text-amber-400" };
    case "image":
      return { tag: "IMG", bgClass: "bg-emerald-500/15", textClass: "text-emerald-600 dark:text-emerald-400" };
    case "video":
      return { tag: "VID", bgClass: "bg-purple-500/15", textClass: "text-purple-600 dark:text-purple-400" };
    case "audio":
      return { tag: "AUD", bgClass: "bg-pink-500/15", textClass: "text-pink-600 dark:text-pink-400" };
    case "text": {
      const ext = fileExtension(name).toUpperCase().slice(0, 4) || "TXT";
      return { tag: ext, bgClass: "bg-sky-500/15", textClass: "text-sky-600 dark:text-sky-400" };
    }
    case "archive":
      return { tag: "ZIP", bgClass: "bg-orange-500/15", textClass: "text-orange-600 dark:text-orange-400" };
    case "pdf":
      return { tag: "PDF", bgClass: "bg-red-500/15", textClass: "text-red-600 dark:text-red-400" };
    default: {
      const ext = fileExtension(name).toUpperCase().slice(0, 4) || "FILE";
      return { tag: ext, bgClass: "bg-muted", textClass: "text-muted-foreground" };
    }
  }
}

export function sortResourceItems(
  items: ResourceItem[],
  sortKey: SortKey,
  sortDir: SortDir,
): ResourceItem[] {
  const dir = sortDir === "asc" ? 1 : -1;
  return [...items].sort((a, b) => {
    const aDir = isDirItem(a);
    const bDir = isDirItem(b);
    if (aDir !== bDir) return aDir ? -1 : 1;

    let cmp = 0;
    switch (sortKey) {
      case "name":
        cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
        break;
      case "size":
        cmp = (a.size || 0) - (b.size || 0);
        break;
      case "modified": {
        const at = a.modified ? Date.parse(a.modified) : 0;
        const bt = b.modified ? Date.parse(b.modified) : 0;
        cmp = at - bt;
        break;
      }
      case "type":
        cmp = (a.type || "").localeCompare(b.type || "");
        break;
    }
    if (cmp === 0) {
      cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    }
    return cmp * dir;
  });
}

export function chunkPairs<T>(items: T[], cols: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += cols) {
    rows.push(items.slice(i, i + cols));
  }
  return rows;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
