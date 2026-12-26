import type {
  ActivityGroupedResponse,
  ActivityListResponse,
  BulkDeleteItem,
  BulkDeleteResponse,
  DirectoryInfo,
  MoveCopyItem,
  MoveCopyResponse,
  ResourceItem,
  SearchResult,
  ShareLink,
  UserInfo,
} from "./types";
import { normalizeBaseUrl, normalizePath } from "./utils";

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return `HTTP ${res.status} ${res.statusText || ""}`.trim();
    try {
      const json = JSON.parse(text);
      if (json && typeof json.message === "string" && json.message) {
        return json.message;
      }
      if (json && typeof json.error === "string" && json.error) {
        return json.error;
      }
    } catch {
      // plain text response
    }
    return text.slice(0, 200);
  } catch {
    return `HTTP ${res.status}`;
  }
}

export class FileBrowserClient {
  readonly baseUrl: string;
  private _token: string;

  constructor(baseUrl: string, token = "") {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this._token = token;
  }

  get token(): string {
    return this._token;
  }

  setToken(token: string): void {
    this._token = token;
  }

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = { ...(extra || {}) };
    if (this._token) {
      headers["Authorization"] = `Bearer ${this._token}`;
    }
    return headers;
  }

  private async request(pathAndQuery: string, init: RequestInit = {}): Promise<Response> {
    const url = `${this.baseUrl}${pathAndQuery}`;
    const res = await fetch(url, init);
    if (!res.ok) {
      const msg = await parseErrorMessage(res);
      throw new ApiError(res.status, msg);
    }
    return res;
  }

  /**
   * FileBrowser Quantum login:
   * POST /api/auth/login?username=<username>
   * Header: X-Password: <url-encoded password>
   * Optional header: X-Secret: <TOTP code>
   */
  async login(username: string, password: string, otp?: string): Promise<string> {
    const params = new URLSearchParams({ username: username.trim() });
    const headers: Record<string, string> = {
      "X-Password": encodeURIComponent(password),
    };
    if (otp && otp.trim()) {
      headers["X-Secret"] = otp.trim();
    }
    const res = await this.request(`/api/auth/login?${params.toString()}`, {
      method: "POST",
      headers,
    });
    const raw = (await res.text()).trim();
    const token = raw.replace(/^"+|"+$/g, "");
    if (!token) {
      throw new ApiError(500, "服务器未返回有效的登录令牌");
    }
    this._token = token;
    return token;
  }

  async renewToken(): Promise<string> {
    const res = await this.request("/api/auth/renew", {
      method: "POST",
      headers: this.authHeaders(),
    });
    const raw = (await res.text()).trim();
    const token = raw.replace(/^"+|"+$/g, "");
    if (token) {
      this._token = token;
    }
    return this._token;
  }

  async logout(): Promise<void> {
    try {
      await this.request("/api/auth/logout", {
        method: "POST",
        headers: this.authHeaders(),
      });
    } catch {
      // Ignore network errors on logout
    }
  }

  async getCurrentUser(): Promise<UserInfo> {
    const res = await this.request("/api/users?username=self", {
      method: "GET",
      headers: this.authHeaders(),
    });
    return (await res.json()) as UserInfo;
  }

  async getResource(
    source: string,
    path: string,
    options?: { content?: boolean; metadata?: boolean },
  ): Promise<DirectoryInfo> {
    const params = new URLSearchParams({
      source,
      path: normalizePath(path),
    });
    if (options?.content) params.set("content", "true");
    if (options?.metadata) params.set("metadata", "true");
    const res = await this.request(`/api/resources?${params.toString()}`, {
      method: "GET",
      headers: this.authHeaders(),
    });
    return (await res.json()) as DirectoryInfo;
  }

  async getTextContent(source: string, path: string): Promise<{ info: ResourceItem; text: string }> {
    const info = await this.getResource(source, path, { content: true });
    if (typeof info.content === "string") {
      return { info, text: info.content };
    }
    // Fallback to raw view/download when content isn't inlined
    const url = info.viewToken
      ? this.viewUrl(source, path, info.viewToken)
      : this.downloadUrl(source, [path], true);
    const res = await fetch(url, { headers: this.authHeaders() });
    if (!res.ok) {
      throw new ApiError(res.status, await parseErrorMessage(res));
    }
    const text = await res.text();
    return { info, text };
  }

  async createDirectory(source: string, path: string): Promise<void> {
    const params = new URLSearchParams({
      source,
      path: normalizePath(path),
      isDir: "true",
    });
    await this.request(`/api/resources?${params.toString()}`, {
      method: "POST",
      headers: this.authHeaders(),
    });
  }

  uploadUrl(source: string, path: string, override = true): string {
    const params = new URLSearchParams({
      source,
      path: normalizePath(path),
      override: String(override),
    });
    return `${this.baseUrl}/api/resources?${params.toString()}`;
  }

  async uploadFile(
    source: string,
    path: string,
    body: BodyInit,
    options?: {
      override?: boolean;
      contentType?: string;
      onUploadProgress?: (loaded: number, total: number) => void;
    },
  ): Promise<void> {
    const params = new URLSearchParams({
      source,
      path: normalizePath(path),
      override: String(options?.override ?? true),
    });
    const extra: Record<string, string> = {};
    if (options?.contentType) {
      extra["Content-Type"] = options.contentType;
    }
    const onUploadProgress = options?.onUploadProgress;
    if (onUploadProgress && body instanceof Blob && body.size > 0) {
      const total = body.size;
      const reader = body.stream().getReader();
      let loaded = 0;
      let lastEmit = 0;
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const result = await reader.read();
            if (result.done) {
              onUploadProgress(total, total);
              controller.close();
              return;
            }
            loaded += result.value.byteLength;
            const now = Date.now();
            if (loaded >= total || now - lastEmit >= 100) {
              lastEmit = now;
              onUploadProgress(Math.min(loaded, total), total);
            }
            controller.enqueue(result.value);
          } catch (err) {
            controller.error(err);
          }
        },
        cancel(reason) {
          return reader.cancel(reason);
        },
      });
      await this.request(`/api/resources?${params.toString()}`, {
        method: "POST",
        headers: this.authHeaders(extra),
        body: stream,
        duplex: "half",
      });
      return;
    }
    await this.request(`/api/resources?${params.toString()}`, {
      method: "POST",
      headers: this.authHeaders(extra),
      body,
    });
  }

  async updateFileContent(source: string, path: string, content: string): Promise<void> {
    const params = new URLSearchParams({
      source,
      path: normalizePath(path),
    });
    await this.request(`/api/resources?${params.toString()}`, {
      method: "PUT",
      headers: this.authHeaders({ "Content-Type": "text/plain; charset=utf-8" }),
      body: content,
    });
  }

  async deleteResource(source: string, path: string): Promise<void> {
    const params = new URLSearchParams({
      source,
      path: normalizePath(path),
    });
    await this.request(`/api/resources?${params.toString()}`, {
      method: "DELETE",
      headers: this.authHeaders(),
    });
  }

  async bulkDelete(items: BulkDeleteItem[]): Promise<BulkDeleteResponse> {
    const url = `${this.baseUrl}/api/resources/bulk`;
    const res = await fetch(url, {
      method: "DELETE",
      headers: this.authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(items),
    });
    if (!res.ok && res.status !== 207) {
      throw new ApiError(res.status, await parseErrorMessage(res));
    }
    return (await res.json()) as BulkDeleteResponse;
  }

  async moveOrCopy(
    action: "move" | "copy" | "rename",
    items: MoveCopyItem[],
    options?: { overwrite?: boolean; rename?: boolean },
  ): Promise<MoveCopyResponse> {
    const url = `${this.baseUrl}/api/resources`;
    const res = await fetch(url, {
      method: "PATCH",
      headers: this.authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        action,
        items,
        overwrite: options?.overwrite ?? false,
        rename: options?.rename ?? false,
      }),
    });
    if (!res.ok && res.status !== 207) {
      throw new ApiError(res.status, await parseErrorMessage(res));
    }
    return (await res.json()) as MoveCopyResponse;
  }

  async search(query: string, sources: string[], limit = 100): Promise<SearchResult[]> {
    const params = new URLSearchParams({
      query: query.trim(),
      sources: sources.join(","),
      limit: String(limit),
    });
    const res = await this.request(`/api/tools/search?${params.toString()}`, {
      method: "GET",
      headers: this.authHeaders(),
    });
    const data = await res.json();
    return Array.isArray(data) ? (data as SearchResult[]) : [];
  }

  /** Lists server-side activity log entries (requires v2.0.0+ and activityViewer tool access). */
  async listActivity(options: {
    from: number;
    to: number;
    page?: number;
    limit?: number;
  }): Promise<ActivityListResponse> {
    const params = new URLSearchParams({
      from: String(options.from),
      to: String(options.to),
      page: String(options.page ?? 1),
      limit: String(options.limit ?? 20),
    });
    const res = await this.request(`/api/tools/activity?${params.toString()}`, {
      method: "GET",
      headers: this.authHeaders(),
    });
    return (await res.json()) as ActivityListResponse;
  }

  /** Returns aggregated activity counts grouped by time interval or event type. */
  async getActivityGrouped(options: {
    from: number;
    to: number;
    interval: "minute" | "hour" | "day" | "none";
    splitBy?: "eventType" | "user" | "none";
  }): Promise<ActivityGroupedResponse> {
    const params = new URLSearchParams({
      from: String(options.from),
      to: String(options.to),
      interval: options.interval,
      splitBy: options.splitBy ?? "eventType",
    });
    const res = await this.request(`/api/tools/activity/grouped?${params.toString()}`, {
      method: "GET",
      headers: this.authHeaders(),
    });
    return (await res.json()) as ActivityGroupedResponse;
  }

  async createArchive(payload: {
    fromSource: string;
    toSource?: string;
    paths: string[];
    destination: string;
    format?: "zip" | "tar.gz";
    deleteAfter?: boolean;
  }): Promise<Record<string, string>> {
    const res = await this.request("/api/resources/archive", {
      method: "POST",
      headers: this.authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    });
    return (await res.json()) as Record<string, string>;
  }

  async extractArchive(payload: {
    fromSource: string;
    toSource?: string;
    path: string;
    destination: string;
    deleteAfter?: boolean;
  }): Promise<Record<string, unknown>> {
    const res = await this.request("/api/resources/unarchive", {
      method: "POST",
      headers: this.authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    });
    return (await res.json()) as Record<string, unknown>;
  }

  async listShares(source: string, path: string): Promise<ShareLink[]> {
    const params = new URLSearchParams({
      source,
      path: normalizePath(path),
    });
    const res = await this.request(`/api/share?${params.toString()}`, {
      method: "GET",
      headers: this.authHeaders(),
    });
    const data = await res.json();
    return Array.isArray(data) ? (data as ShareLink[]) : [];
  }

  async createShare(payload: {
    source: string;
    path: string;
    expires?: string;
    unit?: "seconds" | "minutes" | "hours" | "days";
    password?: string;
  }): Promise<ShareLink> {
    const res = await this.request("/api/share", {
      method: "POST",
      headers: this.authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        source: payload.source,
        path: normalizePath(payload.path),
        expires: payload.expires ?? "",
        unit: payload.unit ?? "hours",
        password: payload.password ?? "",
      }),
    });
    return (await res.json()) as ShareLink;
  }

  async deleteShare(hash: string): Promise<void> {
    const params = new URLSearchParams({ hash });
    await this.request(`/api/share?${params.toString()}`, {
      method: "DELETE",
      headers: this.authHeaders(),
    });
  }

  /**
   * Preview image URL fetched by the native thumbnail helper with `Authorization: Bearer`.
   * Never embeds the token in the query string because `<Image>` cannot send auth headers.
   */
  previewUrl(source: string, path: string, size: "small" | "large" = "small"): string {
    const params = new URLSearchParams({
      source,
      path: normalizePath(path),
      size,
    });
    return `${this.baseUrl}/api/resources/preview?${params.toString()}`;
  }

  viewUrl(source: string, path: string, viewToken?: string): string {
    if (viewToken) {
      const params = new URLSearchParams({
        source,
        file: normalizePath(path),
        viewToken,
        auth: this._token,
      });
      return `${this.baseUrl}/api/resources/view?${params.toString()}`;
    }
    return this.downloadUrl(source, [path], true);
  }

  /**
   * URL for the native players. They send no `Range` header on their first request, which
   * `/api/media/stream` rejects with 416, and inline downloads are refused for media,
   * so a plain download is the only URL they can open.
   */
  streamUrl(source: string, path: string): string {
    return this.downloadUrl(source, [path]);
  }

  downloadUrl(
    source: string,
    files: string[],
    inline = false,
    algo: "zip" | "tar.gz" = "zip",
  ): string {
    const params = new URLSearchParams({ source, auth: this._token });
    for (const f of files) {
      params.append("file", normalizePath(f));
    }
    if (inline) params.set("inline", "true");
    if (files.length > 1) params.set("algo", algo);
    return `${this.baseUrl}/api/resources/download?${params.toString()}`;
  }

  /**
   * Builds a download URL without embedding the auth token in the query string,
   * intended for the native in-app downloader which sends `Authorization: Bearer <token>`.
   */
  downloadRequestUrl(
    source: string,
    files: string[],
    algo: "zip" | "tar.gz" = "zip",
  ): string {
    const params = new URLSearchParams({ source });
    for (const f of files) {
      params.append("file", normalizePath(f));
    }
    if (files.length > 1) params.set("algo", algo);
    return `${this.baseUrl}/api/resources/download?${params.toString()}`;
  }

  fullShareUrl(share: ShareLink): string {
    if (share.shareURL) {
      if (/^https?:\/\//i.test(share.shareURL)) return share.shareURL;
      return `${this.baseUrl}${share.shareURL.startsWith("/") ? "" : "/"}${share.shareURL}`;
    }
    return `${this.baseUrl}/public/share/${share.hash}`;
  }
}
