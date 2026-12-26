import { describe, expect, open, test, type StubRequest, type StubResponse } from "nsh/test";

const MOCK_USER = {
  username: "admin",
  scopes: [
    {
      name: "ROMS",
      scope: "/",
      permissions: {
        view: true,
        download: true,
        modify: true,
        delete: true,
        create: true,
      },
    },
  ],
  permissions: { api: true, admin: true, share: true },
};

type OpenedApp = Awaited<ReturnType<typeof open>>;
type MockNetworkMap = Record<
  string,
  StubResponse | ((req: StubRequest) => StubResponse)
>;

function baseMockNetwork(resourcesBody?: Record<string, unknown>): MockNetworkMap {
  return {
    "POST http://192.168.3.10:8080/api/auth/login*": {
      status: 200,
      body: "mock-jwt-token",
    },
    "GET http://192.168.3.10:8080/api/users*": {
      status: 200,
      body: MOCK_USER,
    },
    "GET http://192.168.3.10:8080/api/resources*": {
      status: 200,
      body: resourcesBody ?? {
        name: "ROMS",
        path: "/",
        source: "ROMS",
        type: "directory",
        size: 4096,
        folders: [
          { name: "IMGS", size: 4096, type: "directory", modified: "2026-12-25T04:09:16+08:00" },
        ],
        files: [],
      },
    },
  };
}

async function loginWithMock(app: OpenedApp): Promise<void> {
  await app.waitFor("id:login-screen");
  await app.type("id:login-url-input", "http://192.168.3.10:8080");
  await app.type("id:login-username-input", "admin");
  await app.type("id:login-password-input", "admin");
  await app.press("id:login-connect-btn");
}

describe("FileBrowser Quantum Android App (Mocked)", () => {
  test("connects, lists folders, creates folder, renames, uploads, edits, and deletes", async () => {
    const folders: { name: string; size: number; type: string; modified: string }[] = [
      { name: "IMGS", size: 4096, type: "directory", modified: "2026-12-25T04:09:16+08:00" },
    ];
    const files: { name: string; size: number; type: string; content?: string; modified: string }[] = [
      {
        name: "readme.txt",
        size: 12,
        type: "text/plain",
        content: "hello world",
        modified: "2026-12-25T04:09:16+08:00",
      },
    ];

    const app = await open("./App.tsx", {
      platform: "android",
      network: {
        "POST http://192.168.3.10:8080/api/auth/login*": (req) => {
          expect(req.url).toContain("username=admin");
          return { status: 200, body: "mock-jwt-token" };
        },
        "GET http://192.168.3.10:8080/api/users*": {
          status: 200,
          body: MOCK_USER,
        },
        "GET http://192.168.3.10:8080/api/resources*": (req) => {
          if (req.url.includes("content=true")) {
            const match = files.find((f) => req.url.includes(encodeURIComponent(f.name)));
            return {
              status: 200,
              body: {
                ...(match || files[0]),
                path: `/${(match || files[0]).name}`,
                source: "ROMS",
              },
            };
          }
          return {
            status: 200,
            body: {
              name: "ROMS",
              path: "/",
              source: "ROMS",
              type: "directory",
              size: 4096,
              folders,
              files,
            },
          };
        },
        "POST http://192.168.3.10:8080/api/resources*": (req) => {
          const url = new URL(req.url);
          const p = url.searchParams.get("path") || "";
          const name = p.replace(/^\/+/, "");
          if (url.searchParams.get("isDir") === "true") {
            folders.push({
              name,
              size: 4096,
              type: "directory",
              modified: "2026-12-26T18:00:00+08:00",
            });
          } else {
            files.push({
              name,
              size: (req.body || "").length,
              type: "text/plain",
              content: req.body || "",
              modified: "2026-12-26T18:00:00+08:00",
            });
          }
          return { status: 200, body: "ok" };
        },
        "PUT http://192.168.3.10:8080/api/resources*": (req) => {
          const url = new URL(req.url);
          const name = (url.searchParams.get("path") || "").replace(/^\/+/, "");
          const target = files.find((f) => f.name === name);
          if (target) target.content = req.body || "";
          return { status: 200, body: "ok" };
        },
        "PATCH http://192.168.3.10:8080/api/resources": (req) => {
          const payload = JSON.parse(req.body || "{}");
          const item = payload.items?.[0];
          if (item) {
            const oldName = String(item.fromPath).replace(/^\/+/, "");
            const newName = String(item.toPath).replace(/^\/+/, "");
            const f = folders.find((x) => x.name === oldName);
            if (f) f.name = newName;
          }
          return { status: 200, body: { succeeded: payload.items || [], failed: [] } };
        },
        "DELETE http://192.168.3.10:8080/api/resources*": (req) => {
          const url = new URL(req.url);
          const name = (url.searchParams.get("path") || "").replace(/^\/+/, "");
          const fi = folders.findIndex((x) => x.name === name);
          if (fi >= 0) folders.splice(fi, 1);
          const f2 = files.findIndex((x) => x.name === name);
          if (f2 >= 0) files.splice(f2, 1);
          return { status: 200, body: "ok" };
        },
        "GET http://192.168.3.10:8080/api/tools/search*": {
          status: 200,
          body: [
            {
              path: "/readme.txt",
              type: "text/plain",
              size: 12,
              source: "ROMS",
            },
          ],
        },
      },
    });

    // 1. First launch starts with empty fields (no hardcoded credentials)
    await app.waitFor("id:login-screen");
    expect(app.value("id:login-url-input")).toBe("");
    expect(app.value("id:login-username-input")).toBe("");
    expect(app.value("id:login-password-input")).toBe("");

    // 2. Fill server URL & credentials and connect
    await app.type("id:login-url-input", "http://192.168.3.10:8080");
    await app.type("id:login-username-input", "admin");
    await app.type("id:login-password-input", "admin");
    await app.press("id:login-connect-btn");
    await app.waitFor("id:browser-screen");
    await app.waitFor("text:IMGS");
    expect(app.texts()).toContain("IMGS");
    expect(app.texts()).toContain("readme.txt");

    // 3. Toggle grid view and back to list view
    await app.press("id:toggle-view-btn");
    await app.waitFor("id:file-grid");
    await app.press("id:toggle-view-btn");
    await app.waitFor("id:file-list");

    // 4. Search files
    await app.press("id:toggle-search-btn");
    await app.waitFor("id:search-input");
    await app.type("id:search-input", "readme");
    await app.press("id:search-submit-btn");
    await app.waitFor("text:readme.txt");
    await app.press("id:toggle-search-btn");
    await app.waitFor("id:file-list");

    // 5. Create new folder via top "+" menu (and verify InputDialog is centered in viewport)
    await app.press("id:top-create-btn");
    await app.waitFor("id:create-mkdir-btn");
    await app.press("id:create-mkdir-btn");
    await app.waitFor("id:input-dialog");
    const dlgField = app.layout("id:input-dialog-field")!;
    const screenBox = app.layout("id:browser-screen")!;
    expect(dlgField.y).toBeGreaterThan(screenBox.height * 0.25);
    expect(dlgField.y + dlgField.height).toBeLessThan(screenBox.height * 0.75);
    expect(dlgField.x).toBeGreaterThan(16);
    await app.type("id:input-dialog-field", "MyDocs");
    await app.press("id:input-dialog-confirm");
    await app.waitFor("text:MyDocs");
    expect(app.texts()).toContain("MyDocs");

    // 6. Rename folder via item action sheet
    await app.press("id:item-more-MyDocs");
    await app.waitFor("id:sheet-rename-btn");
    await app.press("id:sheet-rename-btn");
    await app.waitFor("id:input-dialog");
    await app.clear("id:input-dialog-field");
    await app.type("id:input-dialog-field", "RenamedDocs");
    await app.press("id:input-dialog-confirm");
    await app.waitFor("text:RenamedDocs");
    expect(app.texts()).toContain("RenamedDocs");

    // 7. Upload a file via top "+" menu -> system Picker, and verify it appears in Uploads tab
    app.onPick(() => [
      {
        name: "uploaded.txt",
        type: "text/plain",
        data: new TextEncoder().encode("uploaded bytes"),
      },
    ]);
    await app.press("id:top-create-btn");
    await app.waitFor("id:create-upload-file-btn");
    await app.press("id:create-upload-file-btn");
    await app.waitFor("text:uploaded.txt");
    expect(app.texts()).toContain("uploaded.txt");

    // Verify upload record in Uploads bottom tab
    await app.press("id:nav-tab-uploads");
    await app.waitFor("id:uploads-view");
    expect(app.texts()).toContain("uploaded.txt");
    await app.press("id:nav-tab-home");
    await app.waitFor("id:file-list");

    // 8. Preview & edit text file
    await app.press("text:readme.txt");
    await app.waitFor("id:text-editor-input");
    expect(app.value("id:text-editor-input")).toBe("hello world");
    await app.type("id:text-editor-input", "!");
    await app.press("id:preview-save-btn");
    await app.waitFor("text:已保存");
    await app.press("id:preview-close-btn");
    await app.waitFor("id:browser-screen");

    // 9. Delete folder with AlertDialog confirmation
    app.onDialog(() => "删除");
    await app.press("id:item-more-RenamedDocs");
    await app.waitFor("id:sheet-delete-btn");
    await app.press("id:sheet-delete-btn");
    await app.waitUntil(() => !app.texts().includes("RenamedDocs"));
    expect(app.texts()).not.toContain("RenamedDocs");
  });

  test("shows clear error message on 401 unauthorized login", async () => {
    const app = await open("./App.tsx", {
      platform: "android",
      network: {
        "POST http://192.168.3.10:8080/api/auth/login*": {
          status: 401,
          body: { status: 401, message: "user unauthorized" },
        },
      },
    });
    await app.waitFor("id:login-screen");
    await app.type("id:login-url-input", "http://192.168.3.10:8080");
    await app.type("id:login-username-input", "admin");
    await app.type("id:login-password-input", "wrong");
    await app.press("id:login-connect-btn");
    await app.waitFor("id:login-error");
    expect(app.texts("id:login-error")[0]).toContain("登录失败");
  });

  test("video preview uses in-modal controls and closes with a single back press", async () => {
    const app = await open("./App.tsx", {
      platform: "android",
      network: {
        "POST http://192.168.3.10:8080/api/auth/login*": {
          status: 200,
          body: "mock-jwt-token",
        },
        "GET http://192.168.3.10:8080/api/users*": {
          status: 200,
          body: MOCK_USER,
        },
        "GET http://192.168.3.10:8080/api/resources*": {
          status: 200,
          body: {
            name: "ROMS",
            path: "/",
            source: "ROMS",
            type: "directory",
            size: 4096,
            folders: [],
            files: [
              {
                name: "clip.mp4",
                path: "/clip.mp4",
                size: 12345,
                type: "video/mp4",
                modified: "2026-12-25T04:09:16+08:00",
              },
            ],
          },
        },
      },
    });
    await app.waitFor("id:login-screen");
    await app.type("id:login-url-input", "http://192.168.3.10:8080");
    await app.type("id:login-username-input", "admin");
    await app.type("id:login-password-input", "admin");
    await app.press("id:login-connect-btn");
    await app.waitFor("text:clip.mp4");
    await app.press("text:clip.mp4");
    await app.waitFor("id:video-seek-slider");
    await app.waitFor("id:video-play-toggle-btn");
    expect(app.shows("role:button[暂停视频]")).toBe(true);

    await app.press("id:video-play-toggle-btn");
    await app.waitFor("role:button[播放视频]");

    await app.back();
    await app.waitUntil(() => !app.shows("id:video-seek-slider"));
    expect(app.shows("id:preview-modal")).toBe(false);
  });

  test("renders bottom sheets with popup styling and opaque card background", async () => {
    const app = await open("./App.tsx", {
      platform: "android",
      colorScheme: "dark",
      network: {
        "POST http://192.168.3.10:8080/api/auth/login*": {
          status: 200,
          body: "mock-jwt-token",
        },
        "GET http://192.168.3.10:8080/api/users*": {
          status: 200,
          body: MOCK_USER,
        },
        "GET http://192.168.3.10:8080/api/resources*": {
          status: 200,
          body: {
            name: "ROMS",
            path: "/",
            source: "ROMS",
            type: "directory",
            size: 4096,
            folders: [
              { name: "IMGS", size: 4096, type: "directory", modified: "2026-12-25T04:09:16+08:00" },
            ],
            files: [],
          },
        },
      },
    });

    await app.waitFor("id:login-screen");
    await app.type("id:login-url-input", "http://192.168.3.10:8080");
    await app.type("id:login-username-input", "admin");
    await app.type("id:login-password-input", "admin");
    await app.press("id:login-connect-btn");
    await app.waitFor("text:IMGS");

    // Host Sheet placeholders should not receive panel styling
    expect(app.viewStyle("id:item-action-sheet")?.backgroundColor ?? null).toBeNull();
    expect(app.viewStyle("id:create-menu-sheet")?.backgroundColor ?? null).toBeNull();

    // 1. Item action sheet: popupClass applies px-4 padding (x >= 16)
    await app.press("id:item-more-IMGS");
    await app.waitFor("id:sheet-rename-btn");
    expect(app.layout("id:sheet-rename-btn")!.x).toBeGreaterThanOrEqual(16);
    await app.back();
    await app.waitUntil(() => !app.shows("id:sheet-rename-btn"));

    // 2. Create & upload menu sheet from top "+" button
    await app.press("id:top-create-btn");
    await app.waitFor("id:create-newfile-btn");
    expect(app.layout("id:create-newfile-btn")!.x).toBeGreaterThanOrEqual(16);
    await app.back();
    await app.waitUntil(() => !app.shows("id:create-newfile-btn"));

    // 3. Settings root lists entries; subpage back returns to root, then Home tab
    await app.press("id:nav-tab-settings");
    await app.waitFor("id:settings-view");
    await app.waitFor("id:settings-entry-account");
    await app.waitFor("id:settings-entry-general");
    await app.waitFor("id:settings-entry-download");
    expect(app.shows("id:logout-btn")).toBe(false);
    expect(app.shows("id:theme-dark")).toBe(false);
    expect(app.shows("id:concurrent-downloads-select")).toBe(false);
    expect(app.texts("id:settings-view").join("")).toContain("admin");
    expect(app.layout("id:settings-entry-account")!.y).toBeLessThan(
      app.layout("id:settings-entry-general")!.y,
    );
    expect(app.layout("id:settings-entry-general")!.y).toBeLessThan(
      app.layout("id:settings-entry-download")!.y,
    );
    await app.press("id:settings-entry-account");
    await app.waitFor("id:logout-btn");
    // Re-pressing the settings tab from a settings subpage pops back to settings root
    await app.press("id:nav-tab-settings");
    await app.waitFor("id:settings-entry-account");
    expect(app.shows("id:logout-btn")).toBe(false);
    await app.press("id:settings-entry-account");
    await app.waitFor("id:logout-btn");
    await app.back();
    await app.waitFor("id:settings-entry-general");
    expect(app.shows("id:logout-btn")).toBe(false);
    await app.back();
    await app.waitFor("id:home-view");
  });

  test("supports accessible labels, indeterminate select-all, home sort controls, and unsaved-edit guard", async () => {
    const app = await open("./App.tsx", {
      platform: "android",
      colorScheme: "dark",
      network: {
        "POST http://192.168.3.10:8080/api/auth/login*": {
          status: 200,
          body: "mock-jwt-token",
        },
        "GET http://192.168.3.10:8080/api/users*": {
          status: 200,
          body: MOCK_USER,
        },
        "GET http://192.168.3.10:8080/api/resources*": (req) => {
          if (req.url.includes("content=true")) {
            return {
              status: 200,
              body: {
                name: "notes.txt",
                size: 5,
                type: "text/plain",
                content: "hello",
                path: "/notes.txt",
                source: "ROMS",
              },
            };
          }
          return {
            status: 200,
            body: {
              name: "ROMS",
              path: "/",
              source: "ROMS",
              type: "directory",
              size: 4096,
              folders: [{ name: "Docs", size: 4096, type: "directory" }],
              files: [{ name: "notes.txt", size: 5, type: "text/plain" }],
            },
          };
        },
      },
    });

    await app.waitFor("id:login-screen");
    await app.type("id:login-url-input", "http://192.168.3.10:8080");
    await app.type("id:login-username-input", "admin");
    await app.type("id:login-password-input", "admin");
    await app.press("id:login-connect-btn");
    await app.waitFor("text:Docs");
    await app.waitFor("id:app-toast");

    // 1. Accessible button lookup by role & name (grid toggle and settings)
    await app.press("role:button[切换为网格视图]");
    await app.waitFor("id:file-grid");
    await app.press("role:button[切换为列表视图]");
    await app.waitFor("id:file-list");

    // 2. Multi-select partial -> all -> none via Checkbox
    await app.press("id:toggle-select-btn");
    await app.waitFor("id:batch-action-bar");
    await app.press("text:Docs");
    await app.waitFor("text:已选 1 / 2 项");
    await app.press("text:已选 1 / 2 项");
    await app.waitFor("text:已选 2 / 2 项");
    await app.press("id:toggle-select-btn");
    await app.waitUntil(() => !app.shows("id:batch-action-bar"));

    // 3. Unsaved edit confirmation guard in PreviewModal
    await app.press("text:notes.txt");
    await app.waitFor("id:text-editor-input");
    await app.type("id:text-editor-input", " world");
    app.onDialog(() => "继续编辑");
    await app.press("id:preview-close-btn");
    expect(app.shows("id:text-editor-input")).toBe(true);
    app.onDialog(() => "放弃修改");
    await app.press("id:preview-close-btn");
    await app.waitUntil(() => !app.shows("id:text-editor-input"));

    // 4. Sort & visibility controls live on the Home tab
    await app.press("id:home-sort-btn");
    await app.waitFor("id:home-sort-size");
    await app.press("id:home-sort-size");
    await app.press("id:home-sort-dir-btn");
    await app.press("id:home-show-hidden-switch");
    await app.waitUntil(
      () => JSON.parse(app.storage()["fbq.prefs.v1"] || "{}").showHidden === true,
    );
    await app.back();
    await app.waitUntil(() => !app.shows("id:home-sort-size"));

    // 5. Appearance selection in Settings -> 常规
    await app.press("id:nav-tab-settings");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-entry-general");
    await app.waitFor("id:theme-dark");
    await app.press("id:theme-dark");
    expect(app.accessibility("id:theme-dark")?.selected).toBe(true);
    await app.press("id:theme-system");
    expect(app.accessibility("id:theme-system")?.selected).toBe(true);
    await app.press("id:nav-tab-home");
    await app.waitFor("id:home-view");

    // 6. Verify only in-app download exists in item sheet, and Downloads tab works
    await app.press("id:item-more-notes.txt");
    await app.waitFor("id:sheet-download-btn");
    expect(app.shows("id:sheet-browser-download-btn")).toBe(false);
    expect(app.texts()).not.toContain("复制下载链接");
    await app.back();
    await app.waitUntil(() => !app.shows("id:sheet-download-btn"));

    await app.press("id:nav-tab-downloads");
    await app.waitFor("id:downloads-view");
    await app.waitFor("id:dl-filter-all");
    await app.press("id:dl-filter-completed");
    await app.press("id:dl-filter-all");
    await app.press("id:nav-tab-home");
    await app.waitFor("id:home-view");
  });

  test("manages accounts and download concurrency in settings and switches accounts", async () => {
    const dirBody = (folder: string) => ({
      name: folder,
      path: "/",
      source: "ROMS",
      type: "directory",
      size: 4096,
      folders: [{ name: folder, size: 4096, type: "directory" }],
      files: [],
    });
    const bobUser = { ...MOCK_USER, username: "bob" };
    let loginAttemptsB = 0;

    const app = await open("./App.tsx", {
      platform: "android",
      network: {
        "POST http://192.168.3.10:8080/api/auth/login*": {
          status: 200,
          body: "token-server-a",
        },
        "GET http://192.168.3.10:8080/api/users*": {
          status: 200,
          body: MOCK_USER,
        },
        "GET http://192.168.3.10:8080/api/resources*": {
          status: 200,
          body: dirBody("IMGS"),
        },
        "POST http://192.168.3.20:8080/api/auth/login*": (req) => {
          loginAttemptsB += 1;
          const u = new URL(req.url).searchParams.get("username");
          if (u === "wronguser") {
            return { status: 401, body: { message: "unauthorized" } };
          }
          return { status: 200, body: "token-server-b" };
        },
        "GET http://192.168.3.20:8080/api/users*": {
          status: 200,
          body: bobUser,
        },
        "GET http://192.168.3.20:8080/api/resources*": {
          status: 200,
          body: dirBody("DOCS"),
        },
      },
    });

    await app.waitFor("id:login-screen");
    await app.type("id:login-url-input", "http://192.168.3.10:8080");
    await app.type("id:login-username-input", "admin");
    await app.type("id:login-password-input", "admin");
    await app.press("id:login-connect-btn");
    await app.waitFor("text:IMGS");

    // 1. Settings root shows 账号 / 常规 / 下载 and the current username on 账号
    await app.press("id:nav-tab-settings");
    await app.waitFor("id:settings-view");
    const settingsText = () => app.texts("id:settings-view").join("");
    await app.waitFor("id:settings-entry-account");
    expect(app.texts("id:settings-view").join("")).toContain("admin");
    expect(settingsText()).not.toContain("用户：admin");
    expect(app.shows("id:concurrent-downloads-select")).toBe(false);
    expect(app.shows("id:account-add-btn")).toBe(false);
    expect(app.texts("role:header")).not.toContain("设置");

    // 2. Download subpage holds concurrency setting; system back returns to settings root
    await app.press("id:settings-entry-download");
    await app.waitFor("id:concurrent-downloads-select");
    await app.press("id:concurrent-downloads-select");
    await app.waitFor("text:10");
    await app.press("text:10");
    await app.waitUntil(
      () => (app.texts("id:concurrent-downloads-select")[0] ?? "").trim() === "10",
    );
    await app.waitUntil(
      () => JSON.parse(app.storage()["fbq.prefs.v1"] || "{}").maxConcurrentDownloads === 10,
    );
    await app.back();
    await app.waitFor("id:settings-entry-account");
    expect(app.shows("id:concurrent-downloads-select")).toBe(false);

    // 3. Account subpage shows current user, other accounts, then add row; add verifies before saving
    await app.press("id:settings-entry-account");
    await app.press("id:account-add-btn");
    await app.waitFor("id:account-dialog");
    await app.type("id:account-name-input", "第二台NAS");
    await app.type("id:account-url-input", "http://192.168.3.20:8080");
    await app.type("id:account-username-input", "wronguser");
    await app.type("id:account-password-input", "secret");
    // Simulate tapping save while the soft keyboard is still open on a phone
    await app.setKeyboardHeight(320);
    await app.press("id:account-dialog-confirm");
    await app.waitFor("id:account-dialog-error");
    expect(app.shows("id:account-dialog")).toBe(true);
    expect(app.layout("id:account-dialog-error")!.clipped).toBe(false);
    expect(app.texts().some((t) => t.includes("登录失败"))).toBe(true);
    const errBox = app.layout("id:account-dialog-error")!;
    const confirmBox = app.layout("id:account-dialog-confirm")!;
    expect(errBox.y + errBox.height).toBeLessThanOrEqual(confirmBox.y);
    expect(JSON.parse(app.storage()["fbq.profiles.v1"] || "[]").length).toBe(1);

    await app.clear("id:account-username-input");
    await app.type("id:account-username-input", "bob");
    await app.press("id:account-dialog-confirm");
    await app.waitUntil(() => !app.shows("id:account-dialog"));
    await app.waitUntil(
      () => (JSON.parse(app.storage()["fbq.profiles.v1"] || "[]") as unknown[]).length === 2,
    );
    expect(loginAttemptsB).toBeGreaterThanOrEqual(2);
    await app.waitUntil(() => app.texts().some((t) => t.includes("第二台NAS")));
    expect(app.shows("id:settings-view")).toBe(true);
    const bobSaved = (
      JSON.parse(app.storage()["fbq.profiles.v1"] || "[]") as { id: string; username: string }[]
    ).find((p) => p.username === "bob")!;
    expect(
      app.layout("id:settings-current-account")!.y,
    ).toBeLessThan(app.layout(`id:account-connect-${bobSaved.id}`)!.y);
    expect(
      app.layout(`id:account-connect-${bobSaved.id}`)!.y,
    ).toBeLessThan(app.layout("id:account-add-btn")!.y);

    // 3b. Duplicate add (same normalized URL + username) is rejected locally before login
    const loginCallsBeforeDup = loginAttemptsB;
    await app.press("id:account-add-btn");
    await app.waitFor("id:account-dialog");
    await app.type("id:account-name-input", "重复账号");
    await app.type("id:account-url-input", "http://192.168.3.20:8080/");
    await app.type("id:account-username-input", "bob");
    await app.type("id:account-password-input", "secret");
    await app.press("id:account-dialog-confirm");
    await app.waitFor("id:account-dialog-error");
    expect(app.layout("id:account-dialog-error")!.clipped).toBe(false);
    expect(app.texts().some((t) => t.includes("已存在"))).toBe(true);
    expect(JSON.parse(app.storage()["fbq.profiles.v1"] || "[]").length).toBe(2);
    expect(loginAttemptsB).toBe(loginCallsBeforeDup);
    await app.press("id:account-dialog-cancel");
    await app.waitUntil(() => !app.shows("id:account-dialog"));

    // 4. Edit saved account also checks duplicates and verifies credentials before saving
    await app.press("label:编辑账号 第二台NAS");
    await app.waitFor("id:account-dialog");
    await app.clear("id:account-url-input");
    await app.type("id:account-url-input", "http://192.168.3.10:8080");
    await app.clear("id:account-username-input");
    await app.type("id:account-username-input", "admin");
    await app.press("id:account-dialog-confirm");
    await app.waitFor("id:account-dialog-error");
    expect(app.texts().some((t) => t.includes("已存在"))).toBe(true);
    const profilesAfterDupEdit = JSON.parse(app.storage()["fbq.profiles.v1"] || "[]") as {
      url: string;
      username: string;
    }[];
    expect(profilesAfterDupEdit.some((p) => p.username === "bob" && p.url === "http://192.168.3.20:8080")).toBe(true);

    await app.clear("id:account-url-input");
    await app.type("id:account-url-input", "http://192.168.3.20:8080");
    await app.clear("id:account-username-input");
    await app.type("id:account-username-input", "wronguser");
    await app.press("id:account-dialog-confirm");
    await app.waitFor("id:account-dialog-error");
    expect(app.shows("id:account-dialog")).toBe(true);
    expect(app.layout("id:account-dialog-error")!.clipped).toBe(false);
    expect(app.texts().some((t) => t.includes("登录失败"))).toBe(true);
    const savedBeforeFix = JSON.parse(app.storage()["fbq.profiles.v1"] || "[]") as {
      username: string;
    }[];
    expect(savedBeforeFix.some((p) => p.username === "wronguser")).toBe(false);
    expect(savedBeforeFix.some((p) => p.username === "bob")).toBe(true);

    await app.clear("id:account-username-input");
    await app.type("id:account-username-input", "bob");
    await app.clear("id:account-name-input");
    await app.type("id:account-name-input", "媒体库服务器");
    await app.press("id:account-dialog-confirm");
    await app.waitUntil(() => !app.shows("id:account-dialog"));
    await app.waitUntil(() => app.texts().some((t) => t.includes("媒体库服务器")));

    // 5. Switch to the second account -> remounts browser on new server as bob
    await app.press("label:连接账号 媒体库服务器");
    await app.waitFor("id:home-view");
    await app.waitFor("text:DOCS");
    await app.waitUntil(() =>
      (app.storage()["fbq.session.v1"] || "").includes("192.168.3.20"),
    );

    // 6. Delete the non-current saved account from the account subpage
    await app.press("id:nav-tab-settings");
    await app.waitFor("id:settings-view");
    await app.press("id:settings-entry-account");
    await app.waitFor("id:account-add-btn");
    app.onDialog(() => "删除");
    await app.press("label:删除账号 192.168.3.10:8080");
    await app.waitUntil(
      () => (JSON.parse(app.storage()["fbq.profiles.v1"] || "[]") as unknown[]).length === 1,
    );
    expect(app.shows("label:删除账号 192.168.3.10:8080")).toBe(false);
    await app.waitFor("id:logout-btn");
  });

  test("receives shared media from external apps and uploads to chosen directory", async () => {
    const uploaded: { localPath: string; url: string; authToken?: string; contentType?: string }[] = [];
    const imgsFiles: { name: string; size: number; type: string; modified: string }[] = [];
    const iconUrl = new URL("./assets/icon.png", import.meta.url).href;

    const app = await open("./App.tsx", {
      platform: "android",
      urlScheme: iconUrl,
      modules: {
        "fbq-downloader": {
          "LocalFiles.statFile": () => ({ exists: true, isFile: true, size: 12345 }),
          "LocalFiles.uploadFile": (opts: {
            localPath: string;
            url: string;
            authToken?: string;
            contentType?: string;
          }) => {
            uploaded.push(opts);
            const url = new URL(opts.url);
            const p = url.searchParams.get("path") || "";
            const name = p.split("/").pop() || "icon.png";
            imgsFiles.push({
              name,
              size: 12345,
              type: opts.contentType || "image/png",
              modified: "2026-12-26T19:00:00+08:00",
            });
            return { ok: true, status: 200, message: null };
          },
        },
      },
      network: {
        "POST http://192.168.3.10:8080/api/auth/login*": {
          status: 200,
          body: "mock-jwt-token",
        },
        "GET http://192.168.3.10:8080/api/users*": {
          status: 200,
          body: MOCK_USER,
        },
        "GET http://192.168.3.10:8080/api/resources*": (req) => {
          const url = new URL(req.url);
          const p = url.searchParams.get("path") || "/";
          if (p === "/IMGS") {
            return {
              status: 200,
              body: {
                name: "IMGS",
                path: "/IMGS",
                source: "ROMS",
                type: "directory",
                size: 4096,
                folders: [],
                files: imgsFiles,
              },
            };
          }
          return {
            status: 200,
            body: {
              name: "ROMS",
              path: "/",
              source: "ROMS",
              type: "directory",
              size: 4096,
              folders: [
                { name: "IMGS", size: 4096, type: "directory", modified: "2026-12-25T04:09:16+08:00" },
              ],
              files: [],
            },
          };
        },
      },
    });

    // Before login, LoginScreen should show pending shared file notice
    await app.waitFor("id:login-screen");
    expect(app.texts().some((t) => t.includes("已收到 1 个分享文件"))).toBe(true);

    // Log in
    await app.type("id:login-url-input", "http://192.168.3.10:8080");
    await app.type("id:login-username-input", "admin");
    await app.type("id:login-password-input", "admin");
    await app.press("id:login-connect-btn");

    // ShareUploadModal should open automatically with icon.png
    await app.waitFor("id:share-upload-modal");
    expect(app.texts()).toContain("icon.png");

    // Navigate into IMGS folder inside ShareUploadModal and upload there
    await app.waitFor("id:share-upload-modal >> text:IMGS");
    await app.press("id:share-upload-modal >> text:IMGS");
    await app.waitFor("id:share-upload-modal >> text:返回上一级");
    await app.press("id:share-upload-confirm");

    // Modal closes and BrowserScreen navigates to /IMGS showing icon.png
    await app.waitUntil(() => !app.shows("id:share-upload-modal"));
    expect(uploaded.length).toBe(1);
    const reqUrl = new URL(uploaded[0].url);
    expect(reqUrl.searchParams.get("source")).toBe("ROMS");
    expect(reqUrl.searchParams.get("path")).toBe("/IMGS/icon.png");
    expect(reqUrl.searchParams.get("override")).toBe("true");
    expect(uploaded[0].authToken).toBe("mock-jwt-token");
    expect(uploaded[0].contentType).toBe("image/png");
    await app.waitFor("text:icon.png");

    // Verify shared upload is recorded in the Uploads management tab
    await app.press("id:nav-tab-uploads");
    await app.waitFor("id:uploads-view");
    expect(app.texts()).toContain("icon.png");
  });

  test("shows server activity statistics in stats tab placed before settings", async () => {
    const groupedQueries: URLSearchParams[] = [];
    let listCalls = 0;
    const nowSec = Math.floor(Date.now() / 1000);

    const app = await open("./App.tsx", {
      platform: "android",
      network: {
        "POST http://192.168.3.10:8080/api/auth/login*": {
          status: 200,
          body: "mock-jwt-token",
        },
        "GET http://192.168.3.10:8080/api/users*": {
          status: 200,
          body: MOCK_USER,
        },
        "GET http://192.168.3.10:8080/api/resources*": {
          status: 200,
          body: {
            name: "ROMS",
            path: "/",
            source: "ROMS",
            type: "directory",
            size: 4096,
            folders: [],
            files: [],
          },
        },
        "GET http://192.168.3.10:8080/api/tools/activity*": (req) => {
          const url = new URL(req.url);
          if (url.pathname.endsWith("/grouped")) {
            groupedQueries.push(url.searchParams);
            const interval = url.searchParams.get("interval");
            if (interval === "none") {
              return {
                status: 200,
                body: {
                  buckets: [
                    { bucket: 0, seriesKey: "download", eventType: "download", count: 12 },
                    { bucket: 0, seriesKey: "upload", eventType: "upload", count: 5 },
                    { bucket: 0, seriesKey: "login", eventType: "login", count: 3 },
                    { bucket: 0, seriesKey: "shareCreate", eventType: "shareCreate", count: 2 },
                  ],
                },
              };
            }
            const from = Number(url.searchParams.get("from")) || 0;
            const step = interval === "day" ? 86400 : 3600;
            const start = Math.floor(from / step) * step;
            const peak = interval === "day" ? 15 : 9;
            return {
              status: 200,
              body: {
                buckets: [
                  { bucket: start, seriesKey: "total", count: 4 },
                  { bucket: start + step, seriesKey: "total", count: peak },
                ],
              },
            };
          }
          listCalls += 1;
          return {
            status: 200,
            body: {
              items: [
                {
                  id: 101,
                  createdAt: nowSec - 60,
                  username: "admin",
                  eventType: "download",
                  source: "ROMS",
                  path: "/docs/report.pdf",
                },
                {
                  id: 102,
                  createdAt: nowSec - 120,
                  username: "admin",
                  eventType: "logout",
                },
              ],
              total: 22,
              page: 1,
              limit: 20,
              totalPages: 2,
            },
          };
        },
      },
    });

    await app.waitFor("id:login-screen");
    await app.type("id:login-url-input", "http://192.168.3.10:8080");
    await app.type("id:login-username-input", "admin");
    await app.type("id:login-password-input", "admin");
    await app.press("id:login-connect-btn");
    await app.waitFor("id:home-view");

    // 1. Bottom navigation order: 统计 sits between 下载 and 设置
    const tabLabels = ["首页", "上传", "下载", "统计", "设置"];
    expect(app.texts().filter((t) => tabLabels.includes(t))).toEqual(tabLabels);

    // 2. Entering stats loads summary buckets, time trend, and recent activity
    await app.press("id:nav-tab-stats");
    await app.waitFor("id:stats-view");
    await app.waitFor("text:单时段最高 9 次");
    expect(app.texts("id:stats-total-count").join("")).toBe("22");
    expect(app.texts("id:stats-count-upload").join("")).toBe("5");
    expect(app.texts("id:stats-count-download").join("")).toBe("12");
    expect(app.texts("id:stats-count-share").join("")).toBe("2");
    expect(app.texts("id:stats-count-login").join("")).toBe("3");

    const statsText = app.texts("id:stats-view").join("");
    expect(statsText).toContain("/docs/report.pdf");
    expect(statsText).toContain("数据源：ROMS");
    expect(statsText).toContain("退出登录");
    expect(statsText).toContain("全站记录");

    // Query parameters use Unix seconds and valid server groupings
    const summaryQuery = groupedQueries.find((q) => q.get("interval") === "none");
    const trendQuery = groupedQueries.find((q) => q.get("interval") === "hour");
    expect(summaryQuery?.get("splitBy")).toBe("eventType");
    expect(trendQuery?.get("splitBy")).toBe("none");
    expect(
      Number(summaryQuery?.get("to")) - Number(summaryQuery?.get("from")),
    ).toBe(86400);
    expect(Number(summaryQuery?.get("from"))).toBeLessThan(1e11);
    expect(listCalls).toBe(1);

    // 3. Switching to 7 days re-queries day buckets and updates the trend
    await app.press("id:stats-range-7d");
    await app.waitFor("text:单时段最高 15 次");
    const dayQuery = groupedQueries.find((q) => q.get("interval") === "day");
    expect(dayQuery?.get("splitBy")).toBe("none");
    expect(Number(dayQuery?.get("to")) - Number(dayQuery?.get("from"))).toBe(7 * 86400);
    expect(listCalls).toBe(2);

    // 4. Switching to settings and home hides stats cleanly
    await app.press("id:nav-tab-settings");
    await app.waitFor("id:settings-view");
    expect(app.shows("id:stats-view")).toBe(false);
    await app.press("id:nav-tab-home");
    await app.waitFor("id:home-view");
  });

  test("loads video and image thumbnails via native Bearer fetch with badges and fallbacks", async () => {
    const thumbCalls: { url: string; authToken?: string | null; cacheKey: string }[] = [];
    const thumbDataUri = `data:image/svg+xml,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="black"/></svg>',
    )}`;

    const app = await open("./App.tsx", {
      platform: "android",
      network: {
        "POST http://192.168.3.10:8080/api/auth/login*": {
          status: 200,
          body: "mock-jwt-token",
        },
        "GET http://192.168.3.10:8080/api/users*": {
          status: 200,
          body: MOCK_USER,
        },
        "GET http://192.168.3.10:8080/api/resources*": {
          status: 200,
          body: {
            name: "ROMS",
            path: "/",
            source: "ROMS",
            type: "directory",
            size: 4096,
            folders: [],
            files: [
              {
                name: "cover.mp4",
                path: "/cover.mp4",
                size: 2048,
                type: "video/mp4",
                hasPreview: true,
                modified: "2026-12-26T10:00:00+08:00",
              },
              {
                name: "plain.mp4",
                path: "/plain.mp4",
                size: 1024,
                type: "video/mp4",
                hasPreview: false,
                modified: "2026-12-26T10:01:00+08:00",
              },
              {
                name: "photo.jpg",
                path: "/photo.jpg",
                size: 512,
                type: "image/jpeg",
                hasPreview: true,
                modified: "2026-12-26T10:02:00+08:00",
              },
            ],
          },
        },
      },
      modules: {
        "fbq-downloader": {
          "LocalFiles.fetchThumbnail": (options: {
            url: string;
            authToken?: string | null;
            cacheKey: string;
          }) => {
            thumbCalls.push(options);
            return {
              ok: true,
              fileUrl: thumbDataUri,
              fromCache: false,
              message: null,
            };
          },
        },
      },
    });

    await app.waitFor("id:login-screen");
    await app.type("id:login-url-input", "http://192.168.3.10:8080");
    await app.type("id:login-username-input", "admin");
    await app.type("id:login-password-input", "admin");
    await app.press("id:login-connect-btn");
    await app.waitFor("text:cover.mp4");

    // Video with hasPreview=true resolves a local image and shows the corner play badge.
    await app.waitUntil(() => app.texts("id:item-thumb-cover.mp4").join("") === "");
    expect(app.shows("id:item-thumb-cover.mp4-badge")).toBe(true);
    const listThumbBox = app.layout("id:item-thumb-cover.mp4")!;
    const listBadgeBox = app.layout("id:item-thumb-cover.mp4-badge")!;
    expect(
      Math.abs(listThumbBox.x + listThumbBox.width - (listBadgeBox.x + listBadgeBox.width) - 8),
    ).toBeLessThan(1);
    expect(
      Math.abs(listThumbBox.y + listThumbBox.height - (listBadgeBox.y + listBadgeBox.height) - 8),
    ).toBeLessThan(1);

    // Video with hasPreview=false keeps the MP4 label and is never requested.
    expect(app.texts("id:item-thumb-plain.mp4").join("")).toBe("MP4");
    expect(app.shows("id:item-thumb-plain.mp4-badge")).toBe(false);

    // Image thumbnails go through the native Bearer helper too, without a video badge.
    await app.waitUntil(() => app.texts("id:item-thumb-photo.jpg").join("") === "");
    expect(app.shows("id:item-thumb-photo.jpg-badge")).toBe(false);

    expect(thumbCalls.length).toBe(2);
    expect(thumbCalls.some((c) => c.url.includes("cover.mp4"))).toBe(true);
    expect(thumbCalls.some((c) => c.url.includes("photo.jpg"))).toBe(true);
    expect(thumbCalls.some((c) => c.url.includes("plain.mp4"))).toBe(false);
    for (const call of thumbCalls) {
      expect(call.authToken).toBe("mock-jwt-token");
      expect(call.url).not.toContain("auth=");
      expect(call.url).toContain("/api/resources/preview?");
    }
    expect(app.requests().filter((r) => r.url.includes("/api/resources/preview")).length).toBe(0);

    // Switching to grid reuses resolved thumbnails and centers the video play badge.
    await app.press("id:toggle-view-btn");
    await app.waitFor("id:grid-thumb-cover.mp4");
    await app.waitUntil(() => app.texts("id:grid-thumb-cover.mp4").join("") === "");
    expect(app.shows("id:grid-thumb-cover.mp4-badge")).toBe(true);
    const gridThumbBox = app.layout("id:grid-thumb-cover.mp4")!;
    const gridBadgeBox = app.layout("id:grid-thumb-cover.mp4-badge")!;
    expect(
      Math.abs(
        gridBadgeBox.x + gridBadgeBox.width / 2 - (gridThumbBox.x + gridThumbBox.width / 2),
      ),
    ).toBeLessThan(1);
    expect(
      Math.abs(
        gridBadgeBox.y + gridBadgeBox.height / 2 - (gridThumbBox.y + gridThumbBox.height / 2),
      ),
    ).toBeLessThan(1);
    expect(app.texts("id:grid-thumb-plain.mp4").join("")).toBe("MP4");
    expect(thumbCalls.length).toBe(2);
  });

  test("keeps extension fallback on failed video thumbnails and retries on pull-to-refresh", async () => {
    let allowThumb = false;
    let thumbFetchCount = 0;
    const thumbDataUri = `data:image/svg+xml,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="black"/></svg>',
    )}`;

    const app = await open("./App.tsx", {
      platform: "android",
      network: {
        "POST http://192.168.3.10:8080/api/auth/login*": {
          status: 200,
          body: "mock-jwt-token",
        },
        "GET http://192.168.3.10:8080/api/users*": {
          status: 200,
          body: MOCK_USER,
        },
        "GET http://192.168.3.10:8080/api/resources*": {
          status: 200,
          body: {
            name: "ROMS",
            path: "/",
            source: "ROMS",
            type: "directory",
            size: 4096,
            folders: [],
            files: [
              {
                name: "retry.mp4",
                path: "/retry.mp4",
                size: 4096,
                type: "video/mp4",
                hasPreview: true,
                modified: "2026-12-26T11:00:00+08:00",
              },
            ],
          },
        },
      },
      modules: {
        "fbq-downloader": {
          "LocalFiles.fetchThumbnail": () => {
            thumbFetchCount += 1;
            if (!allowThumb) {
              return {
                ok: false,
                fileUrl: null,
                fromCache: false,
                message: "缩略图不可用 (HTTP 408)",
              };
            }
            return {
              ok: true,
              fileUrl: thumbDataUri,
              fromCache: false,
              message: null,
            };
          },
        },
      },
    });

    await app.waitFor("id:login-screen");
    await app.type("id:login-url-input", "http://192.168.3.10:8080");
    await app.type("id:login-username-input", "admin");
    await app.type("id:login-password-input", "admin");
    await app.press("id:login-connect-btn");
    await app.waitFor("id:item-thumb-retry.mp4");
    await app.waitUntil(() => thumbFetchCount === 1);
    expect(app.texts("id:item-thumb-retry.mp4").join("")).toBe("MP4");

    // Failure is cached for the session: view switches do not spam the server.
    await app.press("id:toggle-view-btn");
    await app.waitFor("id:grid-thumb-retry.mp4");
    await app.waitUntil(() => app.texts("id:grid-thumb-retry.mp4").join("") === "MP4");
    expect(thumbFetchCount).toBe(1);
    await app.press("id:toggle-view-btn");
    await app.waitFor("id:item-thumb-retry.mp4");
    expect(thumbFetchCount).toBe(1);

    // Pull-to-refresh clears the failure mark and reloads the thumbnail successfully.
    allowThumb = true;
    await app.drag("id:file-list", { y: 320 });
    await app.waitUntil(() => thumbFetchCount >= 2, { timeout: 5000 });
    await app.waitUntil(() => app.texts("id:item-thumb-retry.mp4").join("") === "", {
      timeout: 5000,
    });
    expect(app.shows("id:item-thumb-retry.mp4-badge")).toBe(true);
  });

  test("shows server thumbnails only for completed image uploads in the uploads tab", async () => {
    const thumbCalls: { url: string; authToken?: string | null; cacheKey: string }[] = [];
    const thumbDataUri = `data:image/svg+xml,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="black"/></svg>',
    )}`;

    const app = await open("./App.tsx", {
      platform: "android",
      network: {
        "POST http://192.168.3.10:8080/api/auth/login*": {
          status: 200,
          body: "mock-jwt-token",
        },
        "GET http://192.168.3.10:8080/api/users*": {
          status: 200,
          body: MOCK_USER,
        },
        "GET http://192.168.3.10:8080/api/resources*": {
          status: 200,
          body: {
            name: "ROMS",
            path: "/",
            source: "ROMS",
            type: "directory",
            size: 4096,
            folders: [],
            files: [],
          },
        },
        "POST http://192.168.3.10:8080/api/resources*": (req) => {
          if (decodeURIComponent(req.url).includes("fail.jpg")) {
            return { status: 500, body: { message: "upload rejected" } };
          }
          return { status: 200, body: "ok" };
        },
      },
      modules: {
        "fbq-downloader": {
          "LocalFiles.fetchThumbnail": (options: {
            url: string;
            authToken?: string | null;
            cacheKey: string;
          }) => {
            thumbCalls.push(options);
            return {
              ok: true,
              fileUrl: thumbDataUri,
              fromCache: false,
              message: null,
            };
          },
        },
      },
    });

    await app.waitFor("id:login-screen");
    await app.type("id:login-url-input", "http://192.168.3.10:8080");
    await app.type("id:login-username-input", "admin");
    await app.type("id:login-password-input", "admin");
    await app.press("id:login-connect-btn");
    await app.waitFor("id:browser-screen");

    // 1. Successful image upload -> server preview loads after completion.
    app.onPick(() => [
      {
        name: "shot.jpg",
        type: "image/jpeg",
        data: new TextEncoder().encode("fake-jpeg-bytes-for-upload-test"),
      },
    ]);
    await app.press("id:top-create-btn");
    await app.waitFor("id:create-upload-file-btn");
    await app.press("id:create-upload-file-btn");
    await app.press("id:nav-tab-uploads");
    await app.waitFor("id:ul-thumb-shot.jpg");
    await app.waitUntil(() => app.texts("id:ul-thumb-shot.jpg").join("") === "");
    expect(app.shows("id:ul-thumb-shot.jpg-badge")).toBe(false);
    expect(thumbCalls.length).toBe(1);
    expect(thumbCalls[0].url).toContain("shot.jpg");
    expect(thumbCalls[0].url).not.toContain("auth=");
    expect(thumbCalls[0].authToken).toBe("mock-jwt-token");

    // 2. Failed image upload and completed non-image upload keep labels without fetching.
    app.onPick(() => [
      {
        name: "fail.jpg",
        type: "image/jpeg",
        data: new TextEncoder().encode("will-fail-upload"),
      },
      {
        name: "notes.txt",
        type: "text/plain",
        data: new TextEncoder().encode("plain text upload"),
      },
    ]);
    await app.press("id:nav-tab-home");
    await app.waitFor("id:top-create-btn");
    await app.press("id:top-create-btn");
    await app.waitFor("id:create-upload-file-btn");
    await app.press("id:create-upload-file-btn");
    await app.press("id:nav-tab-uploads");
    await app.waitFor("id:ul-thumb-fail.jpg");
    await app.waitFor("id:ul-thumb-notes.txt");
    await app.waitUntil(() => app.texts("id:ul-item-fail.jpg").join("").includes("失败"));
    expect(app.texts("id:ul-thumb-fail.jpg").join("")).toBe("JPG");
    expect(app.texts("id:ul-thumb-notes.txt").join("")).toBe("TXT");
    expect(thumbCalls.length).toBe(1);
  });

  test("opens preview on completed upload row tap, guards incomplete and multi-select taps", async () => {
    const thumbDataUri = `data:image/svg+xml,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="black"/></svg>',
    )}`;

    const app = await open("./App.tsx", {
      platform: "android",
      network: {
        "POST http://192.168.3.10:8080/api/auth/login*": {
          status: 200,
          body: "mock-jwt-token",
        },
        "GET http://192.168.3.10:8080/api/users*": {
          status: 200,
          body: MOCK_USER,
        },
        "GET http://192.168.3.10:8080/api/resources*": (req) => {
          const url = new URL(req.url);
          const p = url.searchParams.get("path") || "/";
          if (url.searchParams.get("content") === "true") {
            return {
              status: 200,
              body: {
                name: p.replace(/^.*\//, ""),
                path: p,
                source: "ROMS",
                type: "text/plain",
                size: 20,
                content: "uploaded doc content",
              },
            };
          }
          return {
            status: 200,
            body: {
              name: "ROMS",
              path: "/",
              source: "ROMS",
              type: "directory",
              size: 4096,
              folders: [],
              files: [],
            },
          };
        },
        "POST http://192.168.3.10:8080/api/resources*": (req) => {
          if (decodeURIComponent(req.url).includes("fail.jpg")) {
            return { status: 500, body: { message: "upload rejected" } };
          }
          return { status: 200, body: "ok" };
        },
      },
      modules: {
        "fbq-downloader": {
          "LocalFiles.fetchThumbnail": () => ({
            ok: true,
            fileUrl: thumbDataUri,
            fromCache: false,
            message: null,
          }),
        },
      },
    });

    await app.waitFor("id:login-screen");
    await app.type("id:login-url-input", "http://192.168.3.10:8080");
    await app.type("id:login-username-input", "admin");
    await app.type("id:login-password-input", "admin");
    await app.press("id:login-connect-btn");
    await app.waitFor("id:browser-screen");

    const rowText = (name: string) => app.texts(`id:ul-item-${name}`).join("");
    const isSettled = (name: string) =>
      !rowText(name).includes("排队中") && !rowText(name).includes("上传中");

    // Batch 1: two completed images.
    app.onPick(() => [
      {
        name: "alpha.jpg",
        type: "image/jpeg",
        data: new TextEncoder().encode("alpha-jpeg-bytes"),
      },
      {
        name: "beta.jpg",
        type: "image/jpeg",
        data: new TextEncoder().encode("beta-jpeg-bytes"),
      },
    ]);
    await app.press("id:top-create-btn");
    await app.waitFor("id:create-upload-file-btn");
    await app.press("id:create-upload-file-btn");
    await app.press("id:nav-tab-uploads");
    await app.waitFor("id:ul-item-alpha.jpg");
    await app.waitUntil(() => isSettled("alpha.jpg") && isSettled("beta.jpg"));

    // Batch 2: one failed image and one completed text file.
    await app.press("id:nav-tab-home");
    await app.waitFor("id:top-create-btn");
    app.onPick(() => [
      {
        name: "fail.jpg",
        type: "image/jpeg",
        data: new TextEncoder().encode("fail-jpeg-bytes"),
      },
      {
        name: "doc.txt",
        type: "text/plain",
        data: new TextEncoder().encode("uploaded doc content"),
      },
    ]);
    await app.press("id:top-create-btn");
    await app.waitFor("id:create-upload-file-btn");
    await app.press("id:create-upload-file-btn");
    await app.press("id:nav-tab-uploads");
    await app.waitFor("id:ul-item-alpha.jpg");
    await app.waitFor("id:ul-item-fail.jpg");
    await app.waitFor("id:ul-item-doc.txt");
    await app.waitUntil(() => isSettled("fail.jpg") && isSettled("doc.txt"));
    expect(rowText("fail.jpg")).toContain("失败");

    // Tapping a failed task shows a toast and does not open the preview modal.
    await app.press("id:ul-item-fail.jpg");
    expect(app.shows("id:preview-modal")).toBe(false);
    expect(
      app.texts().some((t) => t.includes("文件尚未上传完成，完成后可预览")),
    ).toBe(true);

    // Tapping a completed image opens PreviewModal with only completed images as siblings (2, not 3).
    await app.press("id:ul-item-alpha.jpg");
    await app.waitFor("id:preview-modal");
    expect(app.texts().some((t) => t === "1 / 2" || t === "2 / 2")).toBe(true);
    const beforeCounter = app.texts().find((t) => t === "1 / 2" || t === "2 / 2");
    await app.press("上一张");
    await app.waitUntil(() => {
      const now = app.texts().find((t) => t === "1 / 2" || t === "2 / 2");
      return now !== undefined && now !== beforeCounter;
    });
    await app.press("id:preview-close-btn");
    await app.waitUntil(() => !app.shows("id:preview-modal"));

    // Completed text upload opens the editor with the server content.
    await app.press("id:ul-item-doc.txt");
    await app.waitFor("id:text-editor-input");
    expect(app.value("id:text-editor-input")).toBe("uploaded doc content");
    await app.press("id:preview-close-btn");
    await app.waitUntil(() => !app.shows("id:preview-modal"));

    // In multi-select mode, row taps toggle selection instead of opening preview.
    await app.longPress("id:ul-item-alpha.jpg");
    await app.waitFor("id:uploads-batch-bar");
    await app.press("id:ul-item-alpha.jpg");
    expect(app.shows("id:preview-modal")).toBe(false);
    await app.press("id:uploads-batch-cancel-btn");
  });

  test("opens UI gallery from settings root, exercises added components, and returns via back", async () => {
    const app = await open("./App.tsx", {
      platform: "android",
      colorScheme: "light",
      network: baseMockNetwork(),
    });

    await loginWithMock(app);
    await app.waitFor("id:home-view");
    await app.press("id:nav-tab-settings");
    await app.waitFor("id:settings-entry-download");
    await app.waitFor("id:open-ui-gallery-btn");
    expect(app.layout("id:settings-entry-download")!.y).toBeLessThan(
      app.layout("id:open-ui-gallery-btn")!.y,
    );

    await app.press("id:open-ui-gallery-btn");
    await app.waitFor("id:ui-gallery-modal");
    expect(app.shows("id:gallery-btn-danger-ghost")).toBe(true);
    expect(app.shows("id:gallery-btn-media")).toBe(true);
    expect(app.shows("id:gallery-textarea")).toBe(true);
    expect(app.shows("id:gallery-bottom-nav")).toBe(true);

    await app.type("id:gallery-textarea", " // edited");
    expect(app.value("id:gallery-textarea")).toContain("// edited");

    // Select trigger opens options and applies the picked label to the trigger.
    await app.press("id:gallery-select");
    await app.waitFor("text:选项 B");
    await app.press("text:选项 B");
    await app.waitUntil(() => app.texts("id:gallery-select").join("").includes("选项 B"));

    await app.press("id:gallery-nav-downloads");
    await app.waitUntil(() => app.accessibility("id:gallery-nav-downloads")?.selected === true);

    await app.press("id:gallery-pressable-row");
    await app.waitUntil(() =>
      app.texts().some((t) => t.includes("点击了 PressableRow")),
    );

    await app.press("id:gallery-selectable-card-row");
    await app.waitUntil(() =>
      app.texts().some((t) => t.includes("SelectableCard（未选中")),
    );

    const scrollToControl = async (selector: string) => {
      for (let i = 0; i < 16; i++) {
        const box = app.layout(selector);
        if (box && !box.clipped && box.y > 80 && box.y + box.height < 800) return;
        await app.drag("id:ui-gallery-scroll", { y: -300 }, { hold: 0 });
      }
      throw new Error(`Gallery control ${selector} did not scroll into view`);
    };

    // BottomSheet demo from gallery.
    await scrollToControl("id:gallery-open-sheet-btn");
    await app.press("id:gallery-open-sheet-btn");
    await app.waitFor("id:gallery-sheet-action");
    await app.press("id:gallery-sheet-action");
    await app.waitUntil(() => !app.shows("id:gallery-sheet-action"));
    await app.waitUntil(() =>
      app.texts().some((t) => t.includes("已触发 Sheet 普通操作")),
    );

    // Nested modal variant closes independently without dismissing the gallery.
    await scrollToControl("id:gallery-open-modal-btn");
    await app.press("id:gallery-open-modal-btn");
    await app.waitFor("id:gallery-sample-modal");
    await app.press("id:gallery-sample-modal-ok");
    await app.waitUntil(() => !app.shows("id:gallery-sample-modal"));
    expect(app.shows("id:ui-gallery-modal")).toBe(true);

    // confirmAction and chooseAction demos resolve with the chosen native dialog button.
    const dialogLog: { title?: string | null; buttons: string[] }[] = [];
    let reply: string | null = "取消";
    app.onDialog((d) => {
      dialogLog.push({ title: d.title, buttons: [...d.buttons] });
      return reply;
    });

    await scrollToControl("id:gallery-confirm-btn");
    await app.press("id:gallery-confirm-btn");
    await app.waitUntil(() => dialogLog.length === 1);
    expect(dialogLog[0].title).toBe("删除「notes.txt」？");
    expect(dialogLog[0].buttons.length).toBe(2);
    expect(dialogLog[0].buttons).toContain("取消");
    expect(dialogLog[0].buttons).toContain("删除");

    await scrollToControl("id:gallery-choose-btn");
    reply = "仅删记录";
    await app.press("id:gallery-choose-btn");
    await app.waitUntil(() => dialogLog.length === 2);
    expect(dialogLog[1].buttons.length).toBe(3);
    expect(dialogLog[1].buttons).toContain("取消");
    expect(dialogLog[1].buttons).toContain("仅删记录");
    expect(dialogLog[1].buttons).toContain("删除记录和文件");
    await app.waitUntil(() =>
      app.texts().some((t) => t.includes("已选择：仅删记录")),
    );

    // Android back closes only the gallery modal, leaving settings on its root page.
    await app.back();
    await app.waitUntil(() => !app.shows("id:ui-gallery-modal"));
    expect(app.shows("id:settings-view")).toBe(true);
    expect(app.shows("id:open-ui-gallery-btn")).toBe(true);
    expect(app.shows("id:logout-btn")).toBe(false);
  });

  test("asks for confirmation before deleting share links and only deletes after confirm", async () => {
    let sharesData = [
      {
        hash: "abc123",
        path: "/notes.txt",
        source: "ROMS",
        shareURL: "/public/share/abc123",
        expire: 0,
        hasPassword: false,
      },
    ];
    const deletedHashes: string[] = [];

    const app = await open("./App.tsx", {
      platform: "android",
      network: {
        ...baseMockNetwork({
          name: "ROMS",
          path: "/",
          source: "ROMS",
          type: "directory",
          size: 4096,
          folders: [],
          files: [
            { name: "notes.txt", size: 12, type: "text/plain", modified: "2026-12-25T04:09:16+08:00" },
          ],
        }),
        "GET http://192.168.3.10:8080/api/share*": () => ({
          status: 200,
          body: sharesData,
        }),
        "DELETE http://192.168.3.10:8080/api/share*": (req) => {
          const hash = new URL(req.url).searchParams.get("hash") ?? "";
          deletedHashes.push(hash);
          sharesData = sharesData.filter((s) => s.hash !== hash);
          return { status: 200, body: {} };
        },
      },
    });

    await loginWithMock(app);
    await app.waitFor("text:notes.txt");
    await app.press("id:item-more-notes.txt");
    await app.waitFor("id:sheet-share-link-btn");
    await app.press("id:sheet-share-link-btn");
    await app.waitFor("id:share-modal");
    await app.waitFor("id:share-item-abc123");
    await app.waitFor("id:delete-share-abc123");

    let dialogTitle: string | null | undefined;
    let dialogButtons: string[] = [];
    app.onDialog((d) => {
      dialogTitle = d.title;
      dialogButtons = d.buttons;
      return "取消";
    });

    // Cancel path: dialog names the file's share link, nothing is deleted.
    await app.press("id:delete-share-abc123");
    await app.waitUntil(() => dialogTitle !== undefined);
    expect(dialogTitle).toBe("删除「notes.txt」的分享链接？");
    expect(dialogButtons.length).toBe(2);
    expect(dialogButtons).toContain("取消");
    expect(dialogButtons).toContain("删除");
    expect(deletedHashes.length).toBe(0);
    expect(app.shows("id:share-item-abc123")).toBe(true);

    // Confirm path: DELETE /api/share runs once with the share hash and removes the row.
    app.onDialog(() => "删除");
    await app.press("id:delete-share-abc123");
    await app.waitUntil(() => deletedHashes.length === 1);
    expect(deletedHashes).toEqual(["abc123"]);
    await app.waitUntil(() => !app.shows("id:share-item-abc123"));
    expect(app.texts().some((t) => t.includes("暂无分享链接"))).toBe(true);

    await app.back();
    await app.waitUntil(() => !app.shows("id:share-modal"));
  });

  test("drives upload card selected styling through Card selected prop", async () => {
    const app = await open("./App.tsx", {
      platform: "android",
      network: {
        ...baseMockNetwork(),
        "POST http://192.168.3.10:8080/api/resources*": {
          status: 200,
          body: "ok",
        },
      },
    });

    await loginWithMock(app);
    await app.waitFor("id:top-create-btn");
    app.onPick(() => [
      {
        name: "alpha.txt",
        type: "text/plain",
        data: new TextEncoder().encode("alpha contents"),
      },
    ]);
    await app.press("id:top-create-btn");
    await app.waitFor("id:create-upload-file-btn");
    await app.press("id:create-upload-file-btn");
    await app.press("id:nav-tab-uploads");
    await app.waitFor("id:ul-card-alpha.txt");
    await app.waitFor("id:ul-remove-alpha.txt");

    const idleBorders = app.viewStyle("id:ul-card-alpha.txt")?.borderColors ?? null;

    await app.longPress("id:ul-item-alpha.txt");
    await app.waitFor("id:uploads-batch-bar");
    await app.waitUntil(() => app.accessibility("id:ul-item-alpha.txt")?.selected === true);
    await app.waitUntil(() => {
      const current = app.viewStyle("id:ul-card-alpha.txt")?.borderColors ?? null;
      return JSON.stringify(current) !== JSON.stringify(idleBorders);
    });
    expect(app.shows("id:bottom-nav-bar")).toBe(false);

    await app.press("id:uploads-batch-cancel-btn");
    await app.waitUntil(() => !app.shows("id:uploads-batch-bar"));
    await app.waitUntil(() => {
      const current = app.viewStyle("id:ul-card-alpha.txt")?.borderColors ?? null;
      return JSON.stringify(current) === JSON.stringify(idleBorders);
    });
    expect(app.shows("id:bottom-nav-bar")).toBe(true);
  });

  test("routes download delete confirmations through ui helpers for single and batch actions", async () => {
    type FakeTask = {
      id: string;
      fileName: string;
      localPath: string;
      url: string;
      source: string;
      remotePath: string;
      serverName: string;
      mimeType: string;
      status: string;
      downloadedBytes: number;
      totalBytes: number;
      speedBytesPerSec: number;
      resumable: boolean;
      error: string | null;
      fileMissing: boolean;
      createdAt: number;
      updatedAt: number;
      completedAt: number | null;
    };

    const makeTask = (id: string, fileName: string, status: string): FakeTask => ({
      id,
      fileName,
      localPath: `/mock/downloads/${fileName}`,
      url: `http://192.168.3.10:8080/api/resources/download?source=ROMS&file=${fileName}`,
      source: "ROMS",
      remotePath: `/${fileName}`,
      serverName: "Mock NAS",
      mimeType: status === "failed" ? "application/zip" : "text/plain",
      status,
      downloadedBytes: status === "completed" ? 10 : 0,
      totalBytes: status === "completed" ? 10 : 100,
      speedBytesPerSec: 0,
      resumable: true,
      error: status === "failed" ? "mock failure" : null,
      fileMissing: false,
      createdAt: 1,
      updatedAt: 1,
      completedAt: status === "completed" ? 1 : null,
    });

    // Value stand-ins keep sync `Downloader.list`/`storageStats` synchronous (JSON snapshot).
    const taskSnapshot: FakeTask[] = [
      makeTask("t-done", "keep.txt", "completed"),
      makeTask("t-fail", "broken.zip", "failed"),
      makeTask("t-extra", "extra.zip", "failed"),
    ];
    const singleRemoveCalls: { id: string; deleteFile: boolean }[] = [];
    const batchRemoveCalls: { ids: string[]; deleteFiles: boolean }[] = [];

    const app = await open("./App.tsx", {
      platform: "android",
      network: baseMockNetwork(),
      modules: {
        "fbq-downloader": {
          "Downloader.list": taskSnapshot,
          "Downloader.storageStats": {
            downloadsDir: "/mock/downloads",
            completedCount: 1,
            activeCount: 0,
            totalBytes: 100,
          },
          "Downloader.setMaxConcurrent": null,
          "Downloader.remove": (id: string, deleteFile: boolean) => {
            singleRemoveCalls.push({ id, deleteFile });
            return true;
          },
          "Downloader.removeBatch": (ids: string[], deleteFiles: boolean) => {
            batchRemoveCalls.push({ ids: [...ids], deleteFiles });
            return ids.length;
          },
        },
      },
    });

    await loginWithMock(app);
    await app.waitFor("id:home-view");
    await app.press("id:nav-tab-downloads");
    await app.waitFor("id:dl-more-keep.txt");
    await app.waitFor("id:dl-more-broken.zip");
    await app.waitFor("id:dl-more-extra.zip");

    const dialogLog: { title?: string | null; buttons: string[] }[] = [];
    let reply: string | null = "取消";
    app.onDialog((d) => {
      dialogLog.push({ title: d.title, buttons: [...d.buttons] });
      return reply;
    });

    const openAndDeleteSingle = async (moreTestID: string) => {
      const beforeDialogs = dialogLog.length;
      await app.press(`id:${moreTestID}`);
      await app.waitFor("id:dl-sheet-delete-btn");
      await app.press("id:dl-sheet-delete-btn");
      await app.waitUntil(() => dialogLog.length === beforeDialogs + 1);
      await app.waitUntil(() => !app.shows("id:dl-sheet-delete-btn"));
      return dialogLog.at(-1)!;
    };

    // 1. Completed task three-way choice (cancel + 仅删记录 + 删除记录和文件) via chooseAction.
    reply = "取消";
    const firstCancel = await openAndDeleteSingle("dl-more-keep.txt");
    expect(firstCancel.title).toBe("删除「keep.txt」？");
    expect(firstCancel.buttons.length).toBe(3);
    expect(firstCancel.buttons).toContain("取消");
    expect(firstCancel.buttons).toContain("仅删记录");
    expect(firstCancel.buttons).toContain("删除记录和文件");
    expect(singleRemoveCalls.length).toBe(0);

    // Record-only choice calls Downloader.remove with deleteFile=false.
    reply = "仅删记录";
    await openAndDeleteSingle("dl-more-keep.txt");
    await app.waitUntil(() => singleRemoveCalls.length === 1);
    expect(singleRemoveCalls[0]).toEqual({ id: "t-done", deleteFile: false });

    // Destructive choice calls Downloader.remove with deleteFile=true.
    reply = "删除记录和文件";
    await openAndDeleteSingle("dl-more-keep.txt");
    await app.waitUntil(() => singleRemoveCalls.length === 2);
    expect(singleRemoveCalls[1]).toEqual({ id: "t-done", deleteFile: true });

    // 2. Non-completed single delete uses two-option confirmAction.
    reply = "取消";
    const secondCancel = await openAndDeleteSingle("dl-more-broken.zip");
    expect(secondCancel.title).toBe("删除下载任务「broken.zip」？");
    expect(secondCancel.buttons.length).toBe(2);
    expect(secondCancel.buttons).toContain("取消");
    expect(secondCancel.buttons).toContain("删除");
    expect(singleRemoveCalls.length).toBe(2);

    reply = "删除";
    await openAndDeleteSingle("dl-more-broken.zip");
    await app.waitUntil(() => singleRemoveCalls.length === 3);
    expect(singleRemoveCalls[2]).toEqual({ id: "t-fail", deleteFile: true });

    // 3. Batch record-only delete also uses two-option confirmAction and Card selected state.
    const idleCardBorders = app.viewStyle("id:dl-card-extra.zip")?.borderColors ?? null;
    await app.longPress("label:extra.zip");
    await app.waitFor("id:downloads-batch-bar");
    await app.waitUntil(() => {
      const current = app.viewStyle("id:dl-card-extra.zip")?.borderColors ?? null;
      return JSON.stringify(current) !== JSON.stringify(idleCardBorders);
    });

    reply = "仅删记录";
    await app.press("id:downloads-batch-delete-records-btn");
    await app.waitUntil(() => batchRemoveCalls.length === 1);
    expect(batchRemoveCalls[0]).toEqual({ ids: ["t-extra"], deleteFiles: false });
    await app.waitUntil(() => !app.shows("id:downloads-batch-bar"));
    expect(dialogLog.at(-1)?.title).toBe("移除选中的 1 条下载记录？");
    expect(dialogLog.at(-1)?.buttons.length).toBe(2);
    expect(dialogLog.at(-1)?.buttons).toContain("仅删记录");
  });
});

describe("FileBrowser Quantum Live Integration (192.168.3.10:8080)", () => {
  test("logs in, browses IMGS, creates folder & file, edits, renames, and cleans up", async () => {
    const testDirName = `_nsh_e2e_${Date.now()}`;
    const app = await open("./App.tsx", {
      platform: "android",
      network: "live",
    });

    await app.waitFor("id:login-screen");
    await app.type("id:login-url-input", "http://192.168.3.10:8080");
    await app.type("id:login-username-input", "admin");
    await app.type("id:login-password-input", "admin");
    await app.press("id:login-connect-btn");
    await app.waitFor("id:browser-screen", { timeout: 8000 });
    await app.waitFor("text:IMGS", { timeout: 8000 });

    // Navigate into IMGS and back up
    await app.press("text:IMGS");
    await app.waitFor("id:go-parent-btn", { timeout: 8000 });
    await app.press("id:go-parent-btn");
    await app.waitFor("text:IMGS", { timeout: 8000 });

    // Create a temporary directory on live server via top "+" menu
    await app.press("id:top-create-btn");
    await app.waitFor("id:create-mkdir-btn", { timeout: 8000 });
    await app.press("id:create-mkdir-btn");
    await app.waitFor("id:input-dialog");
    await app.type("id:input-dialog-field", testDirName);
    await app.press("id:input-dialog-confirm");
    await app.waitFor(`text:${testDirName}`, { timeout: 8000 });

    // Enter the directory, create a text file, edit & save it
    const dlFileName = `dl_${Date.now()}.txt`;
    await app.press(`text:${testDirName}`);
    await app.waitFor("id:go-parent-btn", { timeout: 8000 });
    await app.press("id:top-create-btn");
    await app.waitFor("id:create-newfile-btn");
    await app.press("id:create-newfile-btn");
    await app.waitFor("id:input-dialog");
    await app.type("id:input-dialog-field", dlFileName);
    await app.press("id:input-dialog-confirm");
    await app.waitFor(`text:${dlFileName}`, { timeout: 8000 });

    // Open & edit file
    await app.press(`text:${dlFileName}`);
    await app.waitFor("id:text-editor-input", { timeout: 8000 });
    await app.type("id:text-editor-input", "Hello FileBrowser Quantum!");
    await app.press("id:preview-save-btn");
    await app.waitFor("text:已保存", { timeout: 8000 });
    await app.press("id:preview-close-btn");
    await app.waitFor(`text:${dlFileName}`, { timeout: 8000 });

    // In-app download -> verify completion in Downloads tab -> offline preview -> delete file & record
    await app.press(`id:item-more-${dlFileName}`);
    await app.waitFor("id:sheet-download-btn", { timeout: 8000 });
    await app.press("id:sheet-download-btn");
    await app.press("id:nav-tab-downloads");
    await app.waitFor("id:downloads-view", { timeout: 8000 });
    await app.waitFor(`id:dl-more-${dlFileName}`, { timeout: 10000 });
    await app.waitUntil(
      () =>
        !app.shows(`id:dl-pause-${dlFileName}`) &&
        !app.shows(`id:dl-resume-${dlFileName}`),
      { timeout: 10000 },
    );
    expect(app.shows(`id:dl-preview-${dlFileName}`)).toBe(false);
    expect(app.shows(`id:dl-delete-${dlFileName}`)).toBe(false);

    // Offline in-app preview of downloaded text file via item action sheet
    await app.press(`id:dl-more-${dlFileName}`);
    await app.waitFor("id:dl-sheet-preview-btn", { timeout: 8000 });
    await app.press("id:dl-sheet-preview-btn");
    await app.waitFor("id:text-editor-input", { timeout: 8000 });
    expect(app.value("id:text-editor-input")).toContain("Hello FileBrowser Quantum!");
    expect(app.texts().some((t) => t.includes("本地离线"))).toBe(true);
    await app.press("id:preview-close-btn");
    await app.waitUntil(() => !app.shows("id:text-editor-input"));

    // Delete downloaded task + local file via item action sheet
    app.onDialog(() => "删除记录和文件");
    await app.press(`id:dl-more-${dlFileName}`);
    await app.waitFor("id:dl-sheet-delete-btn", { timeout: 8000 });
    await app.press("id:dl-sheet-delete-btn");
    await app.waitUntil(() => !app.shows(`id:dl-more-${dlFileName}`), { timeout: 8000 });
    await app.press("id:nav-tab-home");
    await app.waitFor("id:home-view", { timeout: 8000 });

    // Go back up to root and delete the temporary folder cleanly
    await app.press("id:go-parent-btn");
    await app.waitFor(`text:${testDirName}`, { timeout: 8000 });
    app.onDialog(() => "删除");
    await app.press(`id:item-more-${testDirName}`);
    await app.waitFor("id:sheet-delete-btn");
    await app.press("id:sheet-delete-btn");
    await app.waitUntil(() => !app.texts().includes(testDirName), { timeout: 8000 });
    expect(app.texts()).not.toContain(testDirName);
  });
});
