import { Scroll, Text, View } from "nsh";
import type {
  AppPreferences,
  ScopeInfo,
  ServerProfile,
  SortDir,
  SortKey,
  ThemeScheme,
  UserInfo,
} from "../types";
import {
  Button,
  Card,
  Icon,
  MOTION,
  SectionHeading,
  SegmentedTabs,
  SheetActionItem,
  Switch,
  type TabOption,
} from "../ui";

const SORT_OPTIONS: readonly TabOption<SortKey>[] = [
  { value: "name", label: "名称" },
  { value: "modified", label: "时间" },
  { value: "size", label: "大小" },
  { value: "type", label: "类型" },
];

const THEME_OPTIONS: readonly TabOption<ThemeScheme>[] = [
  { value: "system", label: "跟随系统" },
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
];

const CONCURRENT_DOWNLOAD_OPTIONS: readonly TabOption<"1" | "2" | "3">[] = [
  { value: "1", label: "1 个" },
  { value: "2", label: "2 个" },
  { value: "3", label: "3 个" },
];

export interface SettingsViewProps {
  profile: () => ServerProfile;
  user: () => UserInfo;
  scopes: () => ScopeInfo[];
  preferences: () => AppPreferences;
  onUpdatePreferences: (patch: Partial<AppPreferences>) => void;
  onRefreshDirectory: () => void;
  onOpenUiGallery: () => void;
  onDisconnect: () => void;
}

export function SettingsView(props: SettingsViewProps) {
  return (
    <View testID="settings-view" class="flex-1 bg-background min-h-0">
      {/* Top Header */}
      <View class="flex-row items-center justify-between gap-2 border-b border-border bg-card ps-4 pe-3 py-3">
        <View class="flex-1 min-w-0 gap-0.5">
          <Text role="header" class="line-clamp-1 text-base font-bold text-foreground">
            设置
          </Text>
          <Text class="line-clamp-1 text-xs text-muted-foreground">
            账号、浏览偏好与传输选项
          </Text>
        </View>
      </View>

      <Scroll
        fadingEdgeLength={MOTION.scrollFadingEdge}
        class="flex-1"
        contentClass="p-4 gap-4 pb-6"
      >
        {/* Account & Server Card */}
        <Card padding="md" class="gap-2.5">
          <View class="flex-row items-center gap-3">
            <View class="size-11 items-center justify-center rounded-(--radius) bg-primary/15">
              <Icon name="server" size="md" color="primary" />
            </View>
            <View class="flex-1 min-w-0 gap-0.5">
              <Text class="line-clamp-1 text-base font-semibold text-foreground">
                {props.profile().name}
              </Text>
              <Text class="line-clamp-1 text-xs text-muted-foreground">
                {props.profile().url}
              </Text>
              <Text class="text-xs text-muted-foreground tabular-nums">
                {`账号：${props.user().username} · ${props.scopes().length} 个数据源`}
              </Text>
            </View>
          </View>
        </Card>

        {/* File Browsing & Sorting */}
        <Card padding="md" class="gap-3.5">
          <View class="gap-2">
            <SectionHeading
              title="排序方式"
              trailing={
                <Button
                  variant="secondary"
                  size="sm"
                  leadingIcon={props.preferences().sortDir === "asc" ? "arrowUp" : "arrowDown"}
                  label={props.preferences().sortDir === "asc" ? "升序" : "降序"}
                  onPress={() =>
                    props.onUpdatePreferences({
                      sortDir: (props.preferences().sortDir === "asc" ? "desc" : "asc") as SortDir,
                    })
                  }
                />
              }
            />
            <SegmentedTabs
              accessibilityLabel="排序字段"
              options={SORT_OPTIONS}
              value={props.preferences().sortKey}
              onChange={(e) => props.onUpdatePreferences({ sortKey: e.value })}
            />
          </View>

          <View class="flex-row items-center justify-between gap-2 pt-1">
            <Text class="text-sm text-foreground">显示隐藏文件</Text>
            <Switch
              checked={props.preferences().showHidden}
              accessibilityLabel="显示隐藏文件"
              onChange={(e) => props.onUpdatePreferences({ showHidden: e.checked })}
            />
          </View>
        </Card>

        {/* Appearance & Transfer */}
        <Card padding="md" class="gap-4">
          <View class="gap-2">
            <SectionHeading title="外观模式" />
            <SegmentedTabs
              accessibilityLabel="外观模式"
              options={THEME_OPTIONS}
              value={props.preferences().themeScheme}
              onChange={(e) => props.onUpdatePreferences({ themeScheme: e.value })}
            />
          </View>

          <View class="gap-2">
            <SectionHeading title="同时下载任务数" />
            <SegmentedTabs
              accessibilityLabel="同时下载任务数"
              options={CONCURRENT_DOWNLOAD_OPTIONS}
              value={
                String(
                  Math.max(1, Math.min(3, props.preferences().maxConcurrentDownloads ?? 2)),
                ) as "1" | "2" | "3"
              }
              onChange={(e) =>
                props.onUpdatePreferences({ maxConcurrentDownloads: Number(e.value) })
              }
            />
          </View>
        </Card>

        {/* Tools & Utilities */}
        <Card padding="sm" class="gap-1">
          <SheetActionItem
            testID="open-ui-gallery-btn"
            icon="palette"
            label="界面组件预览…"
            onPress={props.onOpenUiGallery}
          />
          <SheetActionItem
            testID="settings-refresh-btn"
            icon="refresh"
            label="刷新当前目录"
            onPress={props.onRefreshDirectory}
          />
        </Card>

        {/* Disconnect */}
        <Button
          testID="logout-btn"
          variant="danger-soft"
          size="lg"
          leadingIcon="logOut"
          label="断开连接"
          onPress={props.onDisconnect}
          class="w-full"
        />
      </Scroll>
    </View>
  );
}
