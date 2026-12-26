import { batch, computed, effect, Scroll, signal, Text, View } from "nsh";
import { ApiError, type FileBrowserClient } from "../api";
import type { ActivityEvent, ActivityStatsBucket } from "../types";
import {
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  IconButton,
  MOTION,
  SectionHeading,
  SegmentedTabs,
  Separator,
  type BadgeTone,
  type IconName,
  type TabOption,
} from "../ui";

type StatsRange = "24h" | "7d" | "30d";
type TrendInterval = "hour" | "day";
type StatsErrorKind = "forbidden" | "unsupported" | "generic";

const RANGE_PRESETS: Record<StatsRange, { seconds: number; interval: TrendInterval }> = {
  "24h": { seconds: 86400, interval: "hour" },
  "7d": { seconds: 7 * 86400, interval: "day" },
  "30d": { seconds: 30 * 86400, interval: "day" },
};

const RANGE_OPTIONS: readonly TabOption<StatsRange>[] = [
  { value: "24h", label: "近 24 小时", testID: "stats-range-24h" },
  { value: "7d", label: "近 7 天", testID: "stats-range-7d" },
  { value: "30d", label: "近 30 天", testID: "stats-range-30d" },
];

const EVENT_LABELS: Record<string, string> = {
  download: "下载",
  upload: "上传",
  move: "移动",
  copy: "复制",
  rename: "重命名",
  fileModify: "修改文件",
  delete: "删除",
  bulkDelete: "批量删除",
  archive: "压缩",
  unarchive: "解压",
  shareCreate: "新建分享",
  shareUpdate: "更新分享",
  shareDelete: "删除分享",
  userCreate: "新建用户",
  userUpdate: "更新用户",
  userDelete: "删除用户",
  accessCreate: "新建访问规则",
  accessUpdate: "更新访问规则",
  accessDelete: "删除访问规则",
  quotaCreate: "新建配额",
  quotaUpdate: "更新配额",
  quotaDelete: "删除配额",
  login: "登录",
  logout: "退出登录",
  signup: "注册",
  passkeyRegister: "绑定通行密钥",
  passkeyDelete: "移除通行密钥",
  tokenCreate: "新建令牌",
  tokenDelete: "删除令牌",
  duplicateFinder: "重复文件查找",
};

const DESTRUCTIVE_EVENTS = new Set([
  "delete",
  "bulkDelete",
  "shareDelete",
  "userDelete",
  "accessDelete",
  "quotaDelete",
  "tokenDelete",
]);

function eventLabel(eventType: string): string {
  return EVENT_LABELS[eventType] ?? (eventType || "未知事件");
}

function eventBadgeTone(eventType: string): BadgeTone {
  if (DESTRUCTIVE_EVENTS.has(eventType)) return "destructive";
  if (eventType === "upload" || eventType === "shareCreate") return "success";
  if (eventType === "download") return "primary";
  return "neutral";
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Formats Unix-second timestamps from the activity API in local time. */
function formatEventTime(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  if (Number.isNaN(d.getTime())) return "";
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatBucketAxis(unixSec: number, interval: TrendInterval): string {
  const d = new Date(unixSec * 1000);
  if (interval === "day") {
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function eventPrimaryText(item: ActivityEvent): string {
  const path = item.path || item.details?.path || "";
  if (path) return item.targetPath ? `${path} → ${item.targetPath}` : path;
  if (item.targetPath) return item.targetPath;
  if (item.details?.targetUsername) return item.details.targetUsername;
  return `${eventLabel(item.eventType)} · ${item.username || "-"}`;
}

function errorPresentation(kind: StatsErrorKind, detail: string) {
  if (kind === "forbidden") {
    return {
      icon: "lock" as IconName,
      title: "没有活动统计权限",
      description:
        "当前账号未开启「活动查看器」工具权限。请联系管理员在服务端工具访问设置中开启后重试。",
    };
  }
  if (kind === "unsupported") {
    return {
      icon: "server" as IconName,
      title: "服务端不支持活动统计",
      description: "活动统计需要 FileBrowser Quantum v2.0.0 及以上版本，请升级服务端后再试。",
    };
  }
  return {
    icon: "chart" as IconName,
    title: "统计加载失败",
    description: detail || "无法获取服务端活动数据，请检查网络后重试。",
  };
}

export interface StatsViewProps {
  client: () => FileBrowserClient;
  isAdmin: () => boolean;
  onAuthExpired: (reason: string) => void;
}

/**
 * Server activity statistics tab backed by `/api/tools/activity` and `/grouped`.
 * All filters and query windows live in local view signals.
 */
export function StatsView(props: StatsViewProps) {
  const range = signal<StatsRange>("24h");
  const loading = signal<boolean>(false);
  const error = signal<{ kind: StatsErrorKind; detail: string } | null>(null);
  const summaryBuckets = signal<ActivityStatsBucket[]>([]);
  const trendBuckets = signal<ActivityStatsBucket[]>([]);
  const recentItems = signal<ActivityEvent[]>([]);
  const listTotal = signal<number>(0);
  const loadedWindow = signal<{
    from: number;
    to: number;
    interval: TrendInterval;
  } | null>(null);

  let loadSeq = 0;

  const loadStats = async (selectedRange: StatsRange = range()) => {
    const seq = ++loadSeq;
    const client = props.client();
    const preset = RANGE_PRESETS[selectedRange];
    const to = Math.floor(Date.now() / 1000);
    const from = to - preset.seconds;

    batch(() => {
      loading.set(true);
      error.set(null);
    });

    try {
      const [summary, trend, recent] = await Promise.all([
        client.getActivityGrouped({ from, to, interval: "none", splitBy: "eventType" }),
        client.getActivityGrouped({
          from,
          to,
          interval: preset.interval,
          splitBy: "none",
        }),
        client.listActivity({ from, to, page: 1, limit: 20 }),
      ]);
      if (seq !== loadSeq) return;
      batch(() => {
        summaryBuckets.set(summary.buckets ?? []);
        trendBuckets.set(trend.buckets ?? []);
        recentItems.set(recent.items ?? []);
        listTotal.set(recent.total ?? 0);
        loadedWindow.set({ from, to, interval: preset.interval });
      });
    } catch (err) {
      if (seq !== loadSeq) return;
      if (err instanceof ApiError && err.status === 401) {
        props.onAuthExpired("登录会话已过期，请重新登录。");
        return;
      }
      const kind: StatsErrorKind =
        err instanceof ApiError && err.status === 403
          ? "forbidden"
          : err instanceof ApiError && err.status === 404
            ? "unsupported"
            : "generic";
      batch(() => {
        error.set({ kind, detail: err instanceof Error ? err.message : String(err) });
        summaryBuckets.set([]);
        trendBuckets.set([]);
        recentItems.set([]);
        loadedWindow.set(null);
      });
    } finally {
      if (seq === loadSeq) loading.set(false);
    }
  };

  effect(() => {
    const selectedRange = range();
    props.client();
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void loadStats(selectedRange);
    });
    return () => {
      cancelled = true;
      loadSeq += 1;
    };
  });

  const summaryCounts = computed<Record<string, number>>(() => {
    const counts: Record<string, number> = {};
    for (const bucket of summaryBuckets()) {
      const key = bucket.eventType || bucket.seriesKey;
      counts[key] = (counts[key] ?? 0) + bucket.count;
    }
    return counts;
  });

  const summaryTotal = computed(() =>
    summaryBuckets().reduce((sum, bucket) => sum + bucket.count, 0),
  );

  const countOf = (type: string) => summaryCounts()[type] ?? 0;

  const typeBreakdown = computed(() =>
    summaryBuckets()
      .map((bucket) => {
        const type = bucket.eventType || bucket.seriesKey;
        return { type, label: eventLabel(type), count: bucket.count };
      })
      .filter((item) => item.count > 0)
      .sort((a, b) => b.count - a.count),
  );

  const maxTypeCount = computed(() =>
    Math.max(1, ...typeBreakdown().map((item) => item.count)),
  );

  /** Fills zero-count buckets on server-aligned boundaries so the chart spans the full window. */
  const trendPoints = computed(() => {
    const win = loadedWindow();
    if (!win) return [];
    const step = win.interval === "hour" ? 3600 : 86400;
    const start = Math.floor(win.from / step) * step;
    const end = Math.floor(win.to / step) * step;
    const byBucket = new Map<number, number>();
    for (const bucket of trendBuckets()) {
      byBucket.set(bucket.bucket, (byBucket.get(bucket.bucket) ?? 0) + bucket.count);
    }
    const points: { bucket: number; count: number }[] = [];
    for (let t = start; t <= end; t += step) {
      points.push({ bucket: t, count: byBucket.get(t) ?? 0 });
    }
    return points;
  });

  const maxTrendCount = computed(() =>
    Math.max(1, ...trendPoints().map((point) => point.count)),
  );

  const peakCount = computed(() =>
    trendPoints().reduce((max, point) => Math.max(max, point.count), 0),
  );

  const errorInfo = () => {
    const current = error();
    return current ? errorPresentation(current.kind, current.detail) : null;
  };

  return (
    <View testID="stats-view" class="flex-1 bg-background min-h-0">
      {/* Time Range & Refresh */}
      <View class="flex-row items-center gap-2 border-b border-border bg-card px-3.5 py-2">
        <SegmentedTabs
          class="flex-1 min-w-0"
          accessibilityLabel="统计时间范围"
          options={RANGE_OPTIONS}
          value={range()}
          onChange={(e) => range.set(e.value)}
        />
        <IconButton
          testID="stats-refresh-btn"
          icon="refresh"
          variant="secondary"
          size="sm"
          disabled={loading()}
          accessibilityLabel="刷新统计"
          onPress={() => void loadStats()}
        />
      </View>

      <Scroll
        testID="stats-scroll"
        fadingEdgeLength={MOTION.scrollFadingEdge}
        class="flex-1"
        keyboardShouldPersistTaps="handled"
        contentClass="p-4 gap-4 pb-6"
      >
        <If when={errorInfo()}>
          {(info) => (
            <EmptyState
              icon={info().icon}
              title={info().title}
              description={info().description}
              action={
                <Button
                  testID="stats-retry-btn"
                  variant="secondary"
                  size="sm"
                  leadingIcon="refresh"
                  label="重试"
                  disabled={loading()}
                  onPress={() => void loadStats()}
                />
              }
            />
          )}
        </If>

        <If when={!error()}>
          <If when={loading()}>
            <Banner tone="info" message="正在加载活动统计…" testID="stats-loading" />
          </If>

          {/* Overview */}
          <View class="gap-2.5">
            <SectionHeading title="活动概览" />
            <Card padding="md" class="gap-3.5">
              <View class="flex-row items-center justify-between gap-2">
                <View class="flex-1 min-w-0 gap-0.5">
                  <Text class="text-xs text-muted-foreground">范围内总事件</Text>
                  <Text
                    testID="stats-total-count"
                    class="text-2xl font-bold text-foreground tabular-nums"
                  >
                    {summaryTotal()}
                  </Text>
                </View>
                <Badge
                  label={props.isAdmin() ? "全站记录" : "仅本人操作"}
                  tone="primary"
                />
              </View>

              <Separator />

              <View class="flex-row gap-2">
                <View class="flex-1 min-w-0 gap-1">
                  <Text
                    testID="stats-count-upload"
                    class="text-base font-semibold text-foreground tabular-nums"
                  >
                    {countOf("upload")}
                  </Text>
                  <Text class="text-xs text-muted-foreground">上传</Text>
                </View>
                <View class="flex-1 min-w-0 gap-1">
                  <Text
                    testID="stats-count-download"
                    class="text-base font-semibold text-foreground tabular-nums"
                  >
                    {countOf("download")}
                  </Text>
                  <Text class="text-xs text-muted-foreground">下载</Text>
                </View>
                <View class="flex-1 min-w-0 gap-1">
                  <Text
                    testID="stats-count-share"
                    class="text-base font-semibold text-foreground tabular-nums"
                  >
                    {countOf("shareCreate")}
                  </Text>
                  <Text class="text-xs text-muted-foreground">新建分享</Text>
                </View>
                <View class="flex-1 min-w-0 gap-1">
                  <Text
                    testID="stats-count-login"
                    class="text-base font-semibold text-foreground tabular-nums"
                  >
                    {countOf("login")}
                  </Text>
                  <Text class="text-xs text-muted-foreground">登录</Text>
                </View>
              </View>
            </Card>
          </View>

          {/* Trend Chart */}
          <View class="gap-2.5">
            <SectionHeading
              title="活动趋势"
              trailing={
                <Text class="text-xs text-muted-foreground">
                  {loadedWindow()?.interval === "day" ? "按天统计" : "按小时统计"}
                </Text>
              }
            />
            <Card padding="md" class="gap-2.5">
              <Text class="text-xs text-muted-foreground">
                {`单时段最高 ${peakCount()} 次`}
              </Text>
              <View
                testID="stats-trend-chart"
                accessibilityLabel={`活动趋势图，单时段最高 ${peakCount()} 次`}
                class="h-28 flex-row items-end gap-1"
              >
                <Each of={trendPoints()} key={(point) => point.bucket}>
                  {(point) => (
                    <View
                      class={
                        point().count > 0
                          ? "flex-1 rounded-(--radius-sm) bg-primary"
                          : "flex-1 rounded-(--radius-sm) bg-muted"
                      }
                      style={{
                        height:
                          point().count > 0
                            ? `${Math.max(8, Math.round((point().count / maxTrendCount()) * 100))}%`
                            : 2,
                      }}
                    />
                  )}
                </Each>
              </View>
              <If when={trendPoints().length > 0}>
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="text-xs text-muted-foreground tabular-nums">
                    {formatBucketAxis(trendPoints()[0].bucket, loadedWindow()?.interval ?? "hour")}
                  </Text>
                  <Text class="text-xs text-muted-foreground tabular-nums">
                    {formatBucketAxis(
                      trendPoints()[Math.floor((trendPoints().length - 1) / 2)].bucket,
                      loadedWindow()?.interval ?? "hour",
                    )}
                  </Text>
                  <Text class="text-xs text-muted-foreground tabular-nums">
                    {formatBucketAxis(
                      trendPoints()[trendPoints().length - 1].bucket,
                      loadedWindow()?.interval ?? "hour",
                    )}
                  </Text>
                </View>
              </If>
            </Card>
          </View>

          {/* Event Type Breakdown */}
          <View class="gap-2.5">
            <SectionHeading title="类型分布" />
            <Card padding="md" class="gap-3">
              <If
                when={typeBreakdown().length > 0}
                else={
                  <Text class="text-xs text-muted-foreground">
                    该时间范围内暂无活动记录。若刚进行过操作，服务端日志可能有最长约 10 秒的写入延迟。
                  </Text>
                }
              >
                <Each of={typeBreakdown()} key={(item) => item.type}>
                  {(item) => (
                    <View class="gap-1.5">
                      <View class="flex-row items-center justify-between gap-2">
                        <Text class="text-xs font-medium text-foreground">{item().label}</Text>
                        <Text class="text-xs text-muted-foreground tabular-nums">
                          {`${item().count}（${Math.round((item().count / Math.max(1, summaryTotal())) * 100)}%）`}
                        </Text>
                      </View>
                      <View class="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                        <View
                          class="h-full rounded-full bg-primary"
                          style={{
                            width: `${Math.max(4, Math.round((item().count / maxTypeCount()) * 100))}%`,
                          }}
                        />
                      </View>
                    </View>
                  )}
                </Each>
              </If>
            </Card>
          </View>

          {/* Recent Activity */}
          <View class="gap-2.5">
            <SectionHeading
              title="最近动态"
              trailing={
                <Text class="text-xs text-muted-foreground">
                  {recentItems().length < listTotal()
                    ? `最近 ${recentItems().length} 条 / 共 ${listTotal()} 条`
                    : `共 ${listTotal()} 条`}
                </Text>
              }
            />
            <If
              when={recentItems().length > 0}
              else={
                <Card padding="md">
                  <Text class="text-xs text-muted-foreground">暂无近期动态</Text>
                </Card>
              }
            >
              <Each of={recentItems()} key={(item) => item.id}>
                {(item) => (
                  <Card padding="sm" class="gap-1.5">
                    <View class="flex-row items-center justify-between gap-2">
                      <Badge
                        label={eventLabel(item().eventType)}
                        tone={eventBadgeTone(item().eventType)}
                      />
                      <Text class="text-xs text-muted-foreground tabular-nums">
                        {formatEventTime(item().createdAt)}
                      </Text>
                    </View>
                    <Text class="line-clamp-1 text-sm text-foreground">
                      {eventPrimaryText(item())}
                    </Text>
                    <Text class="line-clamp-1 text-xs text-muted-foreground">
                      {[
                        item().username,
                        item().source ? `数据源：${item().source}` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  </Card>
                )}
              </Each>
            </If>
          </View>

          <Text class="px-1 text-xs text-muted-foreground">
            数据来自服务端活动日志（需 v2.0.0+ 并开启活动记录）；文件预览不计入下载，新记录写入可能有数秒延迟。
          </Text>
        </If>
      </Scroll>
    </View>
  );
}
