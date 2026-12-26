import { describe, expect, test } from "nsh/test";
import {
  formatBytes,
  formatDuration,
  getFileCategory,
  inferMimeType,
  joinPath,
  normalizeBaseUrl,
  normalizePath,
  parentPath,
  sortResourceItems,
  splitBreadcrumbs,
} from "./utils";

describe("utils pure functions", () => {
  test("normalizes URLs and paths deterministically", () => {
    expect(normalizeBaseUrl("192.168.1.2:8080/")).toBe("http://192.168.1.2:8080");
    expect(normalizeBaseUrl("https://files.example.com///")).toBe("https://files.example.com");
    expect(normalizePath("")).toBe("/");
    expect(normalizePath("a//b\\c/")).toBe("/a/b/c");
    expect(joinPath("/", "docs")).toBe("/docs");
    expect(joinPath("/docs/", "/a.txt")).toBe("/docs/a.txt");
    expect(parentPath("/")).toBe("/");
    expect(parentPath("/docs")).toBe("/");
    expect(parentPath("/docs/sub")).toBe("/docs");
  });

  test("splits breadcrumbs from root", () => {
    expect(splitBreadcrumbs("/a/b", "ROMS")).toEqual([
      { label: "ROMS", path: "/" },
      { label: "a", path: "/a" },
      { label: "b", path: "/a/b" },
    ]);
  });

  test("formats byte sizes and media durations", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.50 KB");
    expect(formatDuration(0)).toBe("00:00");
    expect(formatDuration(125)).toBe("02:05");
  });

  test("classifies file categories and sorts folders before files", () => {
    expect(getFileCategory({ name: "pic.webp", type: "" })).toBe("image");
    expect(getFileCategory({ name: "clip.mp4", type: "" })).toBe("video");
    expect(getFileCategory({ name: "song.flac", type: "" })).toBe("audio");
    expect(getFileCategory({ name: "notes.md", type: "" })).toBe("text");
    expect(getFileCategory({ name: "bundle.tar.gz", type: "" })).toBe("archive");
    expect(getFileCategory({ name: "report.pdf", type: "" })).toBe("pdf");

    const sorted = sortResourceItems(
      [
        { name: "z.txt", size: 10, type: "text/plain" },
        { name: "folderB", size: 0, type: "directory", isDir: true },
        { name: "a.txt", size: 5, type: "text/plain" },
        { name: "folderA", size: 0, type: "directory", isDir: true },
      ],
      "name",
      "asc",
    );
    expect(sorted.map((i) => i.name)).toEqual(["folderA", "folderB", "a.txt", "z.txt"]);
  });

  test("infers MIME types from file extensions", () => {
    expect(inferMimeType("photo.JPG")).toBe("image/jpeg");
    expect(inferMimeType("clip.mp4")).toBe("video/mp4");
    expect(inferMimeType("voice.ogg")).toBe("audio/ogg");
    expect(inferMimeType("doc.pdf")).toBe("application/pdf");
    expect(inferMimeType("noext")).toBe("application/octet-stream");
  });
});
