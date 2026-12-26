import { signal, untracked } from "nsh";
import { LocalFiles } from "fbq-downloader";
import type { ResourceItem } from "./types";

const _resolved = signal<Record<string, string>>({});
const _failed = signal<ReadonlySet<string>>(new Set());
const _inFlight = new Map<string, Promise<void>>();

/** Cache key that changes whenever the remote file content, name, or size changes. */
export function thumbnailCacheKey(
  source: string,
  path: string,
  item: Pick<ResourceItem, "size" | "modified">,
  size: "small" | "large" = "small",
): string {
  return `v1|${source}|${path}|${item.size ?? 0}|${item.modified ?? ""}|${size}`;
}

/** Reactive lookup of an already resolved local `file://` thumbnail URL. */
export function cachedThumbnailUrl(key: string): string | null {
  return _resolved()[key] ?? null;
}

/** Reactive lookup of whether this thumbnail failed since the last refresh. */
export function isThumbnailFailed(key: string): boolean {
  return _failed().has(key);
}

function markFailed(key: string): void {
  if (untracked(() => _failed().has(key))) return;
  _failed.update((prev) => new Set(prev).add(key));
}

/**
 * Starts a native Bearer-authenticated thumbnail download once per key. Concurrent requests
 * for the same key are deduplicated; failures are skipped until `clearThumbnailFailures`.
 */
export function requestThumbnail(input: {
  key: string;
  url: string;
  authToken: string;
}): void {
  const { key, url, authToken } = input;
  if (!key || !url) return;
  if (untracked(() => Boolean(_resolved()[key]))) return;
  if (untracked(() => _failed().has(key))) return;
  if (_inFlight.has(key)) return;

  const task = Promise.resolve(
    LocalFiles.fetchThumbnail({
      url,
      authToken: authToken || null,
      cacheKey: key,
    }),
  )
    .then((res) => {
      if (res && res.ok && res.fileUrl) {
        const fileUrl = res.fileUrl;
        _resolved.update((prev) =>
          prev[key] === fileUrl ? prev : { ...prev, [key]: fileUrl },
        );
      } else {
        markFailed(key);
      }
    })
    .catch(() => {
      markFailed(key);
    })
    .finally(() => {
      _inFlight.delete(key);
    });

  _inFlight.set(key, task);
}

/** Clears session-level failure marks so pull-to-refresh retries failed thumbnails. */
export function clearThumbnailFailures(): void {
  _failed.set(new Set());
}
