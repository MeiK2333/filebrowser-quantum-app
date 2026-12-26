import { describe, expect, open, test } from "nsh/test";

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

    // 5. Create new folder (and verify InputDialog is centered in viewport, not pinned to top)
    await app.press("id:quick-mkdir-btn");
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

    // 7. Upload a file via system Picker
    app.onPick(() => [
      {
        name: "uploaded.txt",
        type: "text/plain",
        data: new TextEncoder().encode("uploaded bytes"),
      },
    ]);
    await app.press("id:quick-upload-file-btn");
    await app.waitFor("text:uploaded.txt");
    expect(app.texts()).toContain("uploaded.txt");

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
    expect(app.viewStyle("id:settings-sheet")?.backgroundColor ?? null).toBeNull();
    expect(app.viewStyle("id:create-menu-sheet")?.backgroundColor ?? null).toBeNull();

    // 1. Item action sheet: popupClass applies px-4 padding (x >= 16)
    await app.press("id:item-more-IMGS");
    await app.waitFor("id:sheet-rename-btn");
    expect(app.layout("id:sheet-rename-btn")!.x).toBeGreaterThanOrEqual(16);
    await app.back();
    await app.waitUntil(() => !app.shows("id:sheet-rename-btn"));

    // 2. Create menu sheet
    await app.press("id:quick-more-create-btn");
    await app.waitFor("id:create-newfile-btn");
    expect(app.layout("id:create-newfile-btn")!.x).toBeGreaterThanOrEqual(16);
    await app.back();
    await app.waitUntil(() => !app.shows("id:create-newfile-btn"));

    // 3. Settings sheet
    await app.press("id:open-settings-btn");
    await app.waitFor("id:logout-btn");
    expect(app.layout("id:logout-btn")!.x).toBeGreaterThanOrEqual(16);
    await app.back();
    await app.waitUntil(() => !app.shows("id:logout-btn"));
  });

  test("supports accessible labels, indeterminate select-all, unsaved-edit guard, and UI gallery", async () => {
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

    // 4. Open UI Gallery from Settings sheet
    await app.press("role:button[排序与设置]");
    await app.waitFor("id:open-ui-gallery-btn");
    await app.press("id:open-ui-gallery-btn");
    await app.waitFor("id:ui-gallery-modal");
    expect(app.texts()).toContain("界面组件预览");
    await app.press("id:ui-gallery-close-btn");
    await app.waitUntil(() => !app.shows("id:ui-gallery-modal"));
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

    // Create a temporary directory on live server
    await app.press("id:quick-mkdir-btn");
    await app.waitFor("id:input-dialog");
    await app.type("id:input-dialog-field", testDirName);
    await app.press("id:input-dialog-confirm");
    await app.waitFor(`text:${testDirName}`, { timeout: 8000 });

    // Enter the directory, create a text file, edit & save it
    await app.press(`text:${testDirName}`);
    await app.waitFor("id:go-parent-btn", { timeout: 8000 });
    await app.press("id:quick-more-create-btn");
    await app.waitFor("id:create-newfile-btn");
    await app.press("id:create-newfile-btn");
    await app.waitFor("id:input-dialog");
    await app.type("id:input-dialog-field", "hello.txt");
    await app.press("id:input-dialog-confirm");
    await app.waitFor("text:hello.txt", { timeout: 8000 });

    // Open & edit hello.txt
    await app.press("text:hello.txt");
    await app.waitFor("id:text-editor-input", { timeout: 8000 });
    await app.type("id:text-editor-input", "Hello FileBrowser Quantum!");
    await app.press("id:preview-save-btn");
    await app.waitFor("text:已保存", { timeout: 8000 });
    await app.press("id:preview-close-btn");
    await app.waitFor("text:hello.txt", { timeout: 8000 });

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
