import { describe, expect, test } from "nsh/test";
import { ApiError, FileBrowserClient } from "./api";

const BASE = "http://nas.example.test:8080";
const TOKEN = "secret.jwt.token";

describe("FileBrowserClient URL and auth contracts", () => {
  test("native helper URLs never embed tokens in query strings", () => {
    const c = new FileBrowserClient(BASE, TOKEN);
    const dl = c.downloadRequestUrl("ROMS", ["/docs/a b.txt"]);
    const u = new URL(dl);
    expect(u.pathname).toBe("/api/resources/download");
    expect(u.searchParams.get("auth")).toBeNull();
    expect(u.searchParams.get("viewToken")).toBeNull();
    expect(dl.includes(TOKEN)).toBe(false);
    expect(u.searchParams.get("file")).toBe("/docs/a b.txt");

    const multi = new URL(c.downloadRequestUrl("ROMS", ["/a.txt", "/b.txt"], "tar.gz"));
    expect(multi.searchParams.getAll("file")).toEqual(["/a.txt", "/b.txt"]);
    expect(multi.searchParams.get("algo")).toBe("tar.gz");
    expect(multi.searchParams.get("auth")).toBeNull();

    const prev = c.previewUrl("ROMS", "pics/cat.png");
    const pu = new URL(prev);
    expect(pu.pathname).toBe("/api/resources/preview");
    expect(pu.searchParams.get("path")).toBe("/pics/cat.png");
    expect(pu.searchParams.get("size")).toBe("small");
    expect(pu.searchParams.get("auth")).toBeNull();
    expect(prev.includes(TOKEN)).toBe(false);

    const up = c.uploadUrl("ROMS", "docs/", false);
    const uu = new URL(up);
    expect(uu.searchParams.get("path")).toBe("/docs");
    expect(uu.searchParams.get("override")).toBe("false");
    expect(up.includes(TOKEN)).toBe(false);
  });

  test("streamUrl keeps download endpoint for native players (416 non-Range constraint)", () => {
    const c = new FileBrowserClient(BASE, TOKEN);
    const s = new URL(c.streamUrl("ROMS", "/movies/a.mp4"));
    expect(s.pathname).toBe("/api/resources/download");
    expect(s.pathname.includes("/api/media/stream")).toBe(false);
    // Native <Video>/<AudioPlayer> cannot attach Authorization headers, so media URLs carry auth.
    expect(s.searchParams.get("auth")).toBe(TOKEN);
    expect(s.searchParams.get("file")).toBe("/movies/a.mp4");
  });

  test("media view/download URLs carry auth while viewToken variant includes both", () => {
    const c = new FileBrowserClient(BASE, TOKEN);
    const dl = new URL(c.downloadUrl("ROMS", ["/a.txt", "/b.txt"], true));
    expect(dl.searchParams.get("auth")).toBe(TOKEN);
    expect(dl.searchParams.get("inline")).toBe("true");
    expect(dl.searchParams.getAll("file")).toEqual(["/a.txt", "/b.txt"]);

    const v = new URL(c.viewUrl("ROMS", "/a.txt", "vt-1"));
    expect(v.pathname).toBe("/api/resources/view");
    expect(v.searchParams.get("viewToken")).toBe("vt-1");
    expect(v.searchParams.get("auth")).toBe(TOKEN);

    const fallback = new URL(c.viewUrl("ROMS", "/a.txt"));
    expect(fallback.pathname).toBe("/api/resources/download");
    expect(fallback.searchParams.get("inline")).toBe("true");
  });

  test("fullShareUrl handles absolute, relative and missing shareURL", () => {
    const c = new FileBrowserClient(BASE + "/", TOKEN);
    expect(c.fullShareUrl({ hash: "h1", path: "/a", source: "ROMS", shareURL: "https://cdn.example.com/s/h1" })).toBe(
      "https://cdn.example.com/s/h1",
    );
    expect(c.fullShareUrl({ hash: "h1", path: "/a", source: "ROMS", shareURL: "/s/h1" })).toBe(BASE + "/s/h1");
    expect(c.fullShareUrl({ hash: "h1", path: "/a", source: "ROMS", shareURL: "s/h1" })).toBe(BASE + "/s/h1");
    expect(c.fullShareUrl({ hash: "h1", path: "/a", source: "ROMS" })).toBe(BASE + "/public/share/h1");
  });

  test("login encodes password and TOTP headers and sets Bearer token for API calls", async () => {
    const c = new FileBrowserClient(BASE, "");
    const prev = globalThis.fetch;
    const calls: { url: string; init?: RequestInit }[] = [];
    try {
      globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        if (calls.length === 1) {
          return new Response('"jwt-123"\n', { status: 200 });
        }
        return new Response(JSON.stringify({ path: "/", source: "ROMS", name: "ROMS" }), { status: 200 });
      }) as typeof fetch;

      const token = await c.login(" admin ", "p@ss 密码&=", " 654321 ");
      expect(token).toBe("jwt-123");
      expect(calls[0].url).toBe(`${BASE}/api/auth/login?username=admin`);
      expect(calls[0].init?.method).toBe("POST");
      const h1 = calls[0].init?.headers as Record<string, string>;
      expect(h1["X-Password"]).toBe(encodeURIComponent("p@ss 密码&="));
      expect(h1["X-Secret"]).toBe("654321");

      await c.getResource("ROMS", "docs/");
      expect(calls[1].url).toBe(`${BASE}/api/resources?source=ROMS&path=%2Fdocs`);
      const h2 = calls[1].init?.headers as Record<string, string>;
      expect(h2.Authorization).toBe("Bearer jwt-123");
    } finally {
      globalThis.fetch = prev;
    }
  });

  test("login omits blank TOTP and throws ApiError with server message on 401", async () => {
    const c = new FileBrowserClient(BASE, "");
    const prev = globalThis.fetch;
    let lastHeaders: Record<string, string> = {};
    try {
      globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
        lastHeaders = (init?.headers as Record<string, string>) || {};
        return new Response(JSON.stringify({ message: "用户名或密码错误" }), { status: 401 });
      }) as typeof fetch;

      let caught: unknown = null;
      try {
        await c.login("admin", "bad", "   ");
      } catch (err) {
        caught = err;
      }
      expect(caught instanceof ApiError).toBe(true);
      expect((caught as ApiError).status).toBe(401);
      expect((caught as ApiError).message).toBe("用户名或密码错误");
      expect("X-Secret" in lastHeaders).toBe(false);
    } finally {
      globalThis.fetch = prev;
    }
  });
});
