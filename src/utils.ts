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

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/** Maximum single-file size supported by NSH `fs/promises.readFile` (64 MiB). */
export const MAX_LOCAL_READ_BYTES = 64 * 1024 * 1024;

const EXT_TO_MIME: Record<string, string> = {
  // Images
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  heic: "image/heic",
  heif: "image/heif",
  avif: "image/avif",
  ico: "image/x-icon",
  // Videos
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  webm: "video/webm",
  avi: "video/x-msvideo",
  "3gp": "video/3gpp",
  flv: "video/x-flv",
  ts: "video/mp2t",
  wmv: "video/x-ms-wmv",
  // Audio
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  flac: "audio/flac",
  m4a: "audio/mp4",
  aac: "audio/aac",
  opus: "audio/opus",
  wma: "audio/x-ms-wma",
  // Documents & archives
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  json: "application/json",
  xml: "application/xml",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  csv: "text/csv",
  zip: "application/zip",
  gz: "application/gzip",
  tar: "application/x-tar",
  rar: "application/vnd.rar",
  "7z": "application/x-7z-compressed",
};

/** Infers a MIME type from a file name or path extension. */
export function inferMimeType(name: string): string {
  const ext = fileExtension(name);
  if (!ext) return "application/octet-stream";
  return EXT_TO_MIME[ext] ?? "application/octet-stream";
}
