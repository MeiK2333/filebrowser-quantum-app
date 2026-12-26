import { computed, effect } from "nsh";
import type { FileBrowserClient } from "../api";
import {
  cachedThumbnailUrl,
  isThumbnailFailed,
  requestThumbnail,
  thumbnailCacheKey,
} from "../thumbnails";
import type { ResourceItem } from "../types";
import { CategoryThumbnail, type ThumbnailSize } from "../ui";
import { getFileCategory, isDirItem, joinPath, normalizePath } from "../utils";

export interface ResourceThumbnailProps {
  /** Reactive item getter (list cells pass their recycled item accessor). */
  item: () => ResourceItem;
  /** Reactive source name getter. */
  source: () => string;
  /** Reactive directory path getter used when the item has no absolute `path`. */
  dirPath: () => string;
  /** FileBrowser HTTP client (provides base URL and Bearer token). */
  client: () => FileBrowserClient;
  /** Thumbnail size slot. */
  size?: ThumbnailSize;
  /** Stable test identifier forwarded to the thumbnail surface. */
  testID?: string;
}

/**
 * List/grid thumbnail backed by native cached downloads for previewable images and videos.
 * The image URL is derived directly from the shared cache so recycled list cells never show
 * another row's thumbnail while a fetch is pending.
 */
export function ResourceThumbnail(props: ResourceThumbnailProps) {
  const entry = computed(() => {
    const item = props.item();
    const cat = getFileCategory(item);
    if (isDirItem(item) || !item.hasPreview || (cat !== "image" && cat !== "video")) {
      return null;
    }
    const cli = props.client();
    const source = props.source();
    const path = item.path
      ? normalizePath(item.path)
      : joinPath(props.dirPath(), item.name);
    return {
      key: thumbnailCacheKey(source, path, item, "small"),
      url: cli.previewUrl(source, path, "small"),
      token: cli.token,
    };
  });

  effect(() => {
    const e = entry();
    if (!e || isThumbnailFailed(e.key)) return;
    requestThumbnail({ key: e.key, url: e.url, authToken: e.token });
  });

  const previewUrl = () => {
    const e = entry();
    return e ? cachedThumbnailUrl(e.key) : null;
  };

  return (
    <CategoryThumbnail
      category={getFileCategory(props.item())}
      name={props.item().name}
      previewUrl={previewUrl()}
      size={props.size}
      testID={props.testID}
    />
  );
}
