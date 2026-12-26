import { Scroll, signal, Text, View } from "nsh";
import { chooseAction, confirmAction } from "./AlertDialog";
import { BottomNavBar, type BottomNavItem } from "./BottomNavBar";
import { Button, IconButton } from "./Button";
import { Checkbox } from "./Checkbox";
import { DialogHeader, ModalDialog } from "./Dialog";
import { Field, Textarea, TextInput } from "./Input";
import { Icon, type IconSize } from "./Icon";
import { MOTION } from "./motion";
import { SegmentedTabs, type TabOption } from "./SegmentedTabs";
import { Select, type SelectOption } from "./Select";
import { BottomSheet, SheetActionItem } from "./Sheet";
import { Slider } from "./Slider";
import {
  Badge,
  Banner,
  Card,
  CategoryThumbnail,
  EmptyState,
  PressableRow,
  SectionHeading,
  SelectableCard,
  Separator,
} from "./Surface";
import { Switch } from "./Switch";
import { showToast } from "./Toast";

const DEMO_TABS: TabOption<"a" | "b" | "c">[] = [
  { value: "a", label: "全部" },
  { value: "b", label: "文档" },
  { value: "c", label: "媒体" },
];

const PILL_TABS: TabOption<"images" | "videos" | "audio">[] = [
  { value: "images", label: "图片" },
  { value: "videos", label: "视频" },
  { value: "audio", label: "音频" },
];

const SELECT_OPTIONS: SelectOption[] = [
  { value: "opt-a", label: "选项 A" },
  { value: "opt-b", label: "选项 B" },
  { value: "opt-c", label: "禁用项", disabled: true },
];

type GalleryNav = "files" | "downloads" | "settings";

const NAV_ITEMS: readonly BottomNavItem<GalleryNav>[] = [
  { value: "files", label: "文件", icon: "folder", testID: "gallery-nav-files" },
  { value: "downloads", label: "下载", icon: "download", badge: 3, testID: "gallery-nav-downloads" },
  { value: "settings", label: "设置", icon: "settings", testID: "gallery-nav-settings" },
];

const ICON_SIZES: IconSize[] = ["xs", "sm", "md", "lg", "xl"];

// Local vector sample for preview-image slots without any network dependency or color literals.
const SAMPLE_PREVIEW_URI = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120" viewBox="0 0 160 120"><rect width="160" height="120" opacity="0.25"/><circle cx="80" cy="60" r="32"/></svg>',
)}`;

export interface UiGalleryModalProps {
  /** Controlled open state. */
  open: () => boolean;
  /** Close callback. */
  onClose: () => void;
}

/**
 * Built-in component gallery displaying the core `src/ui/` components, variants,
 * sizes, and interactive states in the active light or dark theme for visual verification.
 */
export function UiGalleryModal(props: UiGalleryModalProps) {
  const sampleText = signal("FileBrowser Quantum");
  const sampleCode = signal("const radius = 'semantic';\n// Motion uses tokens.");
  const switchOn = signal(true);
  const checkState = signal<"off" | "mixed" | "on">("mixed");
  const activeTab = signal<"a" | "b" | "c">("a");
  const pillTab = signal<"images" | "videos" | "audio">("images");
  const sliderValue = signal(35);
  const selectValue = signal("opt-a");
  const cardSelected = signal(true);
  const navValue = signal<GalleryNav>("files");
  const sheetOpen = signal(false);
  const modalOpen = signal(false);

  const runConfirmDemo = async () => {
    const ok = await confirmAction({
      title: "删除「notes.txt」？",
      description: "示例确认对话框，不会修改任何真实文件。",
      confirmLabel: "删除",
      destructive: true,
    });
    showToast(ok ? "已确认删除（示例）" : "已取消确认（示例）", ok ? "success" : "default");
  };

  const runChooseDemo = async () => {
    const choice = await chooseAction({
      title: "删除下载项「demo.mp4」？",
      description: "可多选其一：仅移除记录，或连同本地文件一起删除。",
      choices: [
        { id: "record", label: "仅删记录" },
        { id: "both", label: "删除记录和文件", destructive: true },
      ],
    });
    showToast(
      choice === "both"
        ? "已选择：删除记录和文件"
        : choice === "record"
          ? "已选择：仅删记录"
          : "已取消选择",
      choice ? "success" : "default",
    );
  };

  return (
    <>
      <ModalDialog
        open={props.open()}
        variant="fullscreen"
        accessibilityLabel="界面组件规范预览"
        testID="ui-gallery-modal"
        onOpenChange={(e) => {
          if (!e.open) props.onClose();
        }}
      >
        <DialogHeader
          title="界面组件预览"
          subtitle="src/ui 主题 Token、组件变体与状态校验"
          onClose={props.onClose}
          closeTestID="ui-gallery-close-btn"
        />

        <Scroll
          testID="ui-gallery-scroll"
          class="flex-1"
          fadingEdgeLength={MOTION.scrollFadingEdge}
          contentClass="p-4 gap-6"
          keyboardShouldPersistTaps="handled"
        >
          {/* Icon & Buttons */}
          <View class="gap-3">
            <SectionHeading title="图标、按钮与按下反馈" />
            <Card class="gap-3">
              <View class="flex-row items-end gap-4">
                <Each of={ICON_SIZES} key={(s) => s}>
                  {(s) => <Icon name="folder" size={s()} color="primary" />}
                </Each>
                <Icon name="check" size="md" color="success" />
                <Icon name="lock" size="md" color="warning" />
                <Icon name="trash" size="md" color="destructive" />
              </View>
              <Separator />
              <View class="flex-row flex-wrap gap-2">
                <Button variant="primary" label="主操作" onPress={() => showToast("主操作", "success")} />
                <Button variant="secondary" label="次操作" onPress={() => showToast("次操作")} />
                <Button variant="outline" label="描边" onPress={() => {}} />
                <Button variant="ghost" label="幽灵" onPress={() => {}} />
                <Button variant="danger-soft" label="危险弱强调" onPress={() => {}} />
                <Button variant="danger-ghost" label="危险幽灵" testID="gallery-btn-danger-ghost" onPress={() => {}} />
                <Button variant="danger" label="删除" onPress={() => {}} />
              </View>
              <View class="flex-row flex-wrap items-center gap-2 rounded-(--radius) bg-media-surface p-3">
                <Button variant="media" label="媒体按钮" testID="gallery-btn-media" onPress={() => {}} />
                <IconButton icon="play" variant="media" accessibilityLabel="媒体播放示例" onPress={() => {}} />
                <Text class="text-xs text-media-muted">媒体深色表面</Text>
              </View>
              <View class="flex-row flex-wrap items-center gap-2">
                <Button size="sm" variant="secondary" leadingIcon="folderPlus" label="小号" onPress={() => {}} />
                <Button size="md" variant="primary" leadingIcon="upload" label="中号" onPress={() => {}} />
                <Button size="lg" variant="primary" label="大号" onPress={() => {}} />
                <Button size="md" variant="primary" disabled={true} label="禁用" onPress={() => {}} />
                <Button size="md" variant="primary" busy={true} disabled={true} label="忙碌中…" onPress={() => {}} />
              </View>
              <View class="flex-row flex-wrap items-center gap-2">
                <IconButton icon="settings" variant="secondary" accessibilityLabel="设置示例" onPress={() => {}} />
                <IconButton icon="search" variant="ghost" selected={true} accessibilityLabel="选中示例" onPress={() => {}} />
                <IconButton
                  testID="gallery-iconbtn-dimmed"
                  icon="plus"
                  variant="secondary"
                  dimmed={true}
                  accessibilityLabel="弱化加号示例"
                  onPress={() => showToast("当前数据源无新建权限（弱化示例）", "warning")}
                />
              </View>
            </Card>
          </View>

          {/* Form Controls */}
          <View class="gap-3">
            <SectionHeading title="表单与选择控件" />
            <Card class="gap-4">
              <Field label="文本输入" description="支持系统字体缩放与语义焦点环">
                <TextInput
                  testID="gallery-text-input"
                  value={sampleText()}
                  placeholder="输入内容"
                  onChange={(e) => sampleText.set(e.value)}
                />
              </Field>
              <Field label="错误态输入" error="服务器地址不能为空">
                <TextInput value="" invalid={true} placeholder="https://example.com" onChange={() => {}} />
              </Field>
              <Field label="多行代码输入（Textarea）">
                <Textarea
                  testID="gallery-textarea"
                  mono={true}
                  value={sampleCode()}
                  onChange={(e) => sampleCode.set(e.value)}
                  class="h-24 rounded-(--radius)"
                />
              </Field>
              <View class="flex-row flex-wrap items-center justify-between gap-3">
                <Switch
                  checked={switchOn()}
                  label="启用开关"
                  onChange={(e) => switchOn.set(e.checked)}
                />
                <Checkbox
                  checked={checkState() === "on"}
                  indeterminate={checkState() === "mixed"}
                  label={checkState() === "mixed" ? "部分选中" : checkState() === "on" ? "已全选" : "未选中"}
                  onChange={() =>
                    checkState.update((s) => (s === "off" ? "mixed" : s === "mixed" ? "on" : "off"))
                  }
                />
              </View>
              <SegmentedTabs
                accessibilityLabel="示例分段切换"
                options={DEMO_TABS}
                value={activeTab()}
                onChange={(e) => activeTab.set(e.value)}
              />
              <SegmentedTabs
                variant="pills"
                accessibilityLabel="示例胶囊切换"
                options={PILL_TABS}
                value={pillTab()}
                onChange={(e) => pillTab.set(e.value)}
              />
              <Field label="下拉选择（Select）">
                <Select
                  testID="gallery-select"
                  accessibilityLabel="示例下拉选择"
                  options={SELECT_OPTIONS}
                  value={selectValue()}
                  onChange={(value) => selectValue.set(value)}
                  class="w-full"
                />
              </Field>
              <Field label="进度滑块（Slider）">
                <Slider
                  value={sliderValue()}
                  accessibilityLabel="示例进度滑块"
                  onChange={(e) => sliderValue.set(e.value)}
                />
              </Field>
            </Card>
          </View>

          {/* Navigation & Containers */}
          <View class="gap-3">
            <SectionHeading title="导航与容器组件" />
            <Card padding="none" class="overflow-hidden gap-2 pt-2">
              <BottomNavBar
                testID="gallery-bottom-nav"
                items={NAV_ITEMS}
                value={navValue()}
                accessibilityLabel="示例底部导航"
                onChange={(e) => navValue.set(e.value)}
              />
              <View class="px-2">
                <PressableRow
                  testID="gallery-pressable-row"
                  accessibilityLabel="示例可按压列表行"
                  onPress={() => showToast("点击了 PressableRow")}
                  onLongPress={() => showToast("长按了 PressableRow")}
                  class="flex-row items-center gap-3 px-2 py-2.5"
                >
                  <Icon name="folder" size="md" color="muted-foreground" />
                  <View class="flex-1 min-w-0">
                    <Text class="text-sm font-medium text-foreground">PressableRow 列表行</Text>
                    <Text class="text-xs text-muted-foreground">支持点击与长按，只换色不缩放</Text>
                  </View>
                  <Icon name="chevronRight" size="sm" color="muted-foreground" />
                </PressableRow>
              </View>
              <Separator />
              <View class="gap-3 px-3 pb-3">
                <SelectableCard
                  variant="chip"
                  selected={cardSelected()}
                  class="p-1"
                >
                  <PressableRow
                    testID="gallery-selectable-card-row"
                    onPress={() => cardSelected.update((v) => !v)}
                    class="px-3 py-2"
                  >
                    <Text class="text-sm font-medium text-foreground">
                      {cardSelected() ? "SelectableCard（已选中，点按取消）" : "SelectableCard（未选中，点按选中）"}
                    </Text>
                  </PressableRow>
                </SelectableCard>
                <View class="flex-row gap-3">
                  <View class="flex-1 gap-1.5">
                    <SelectableCard variant="tile" selected={true}>
                      <CategoryThumbnail category="video" name="clip.mp4" previewUrl={SAMPLE_PREVIEW_URI} size="tile" />
                    </SelectableCard>
                    <Text class="text-xs text-muted-foreground">tile 网格卡 + 视频预览角标</Text>
                  </View>
                  <View class="flex-1 gap-1.5">
                    <SelectableCard variant="tile" selected={false}>
                      <CategoryThumbnail category="text" name="notes.md" size="tile" />
                    </SelectableCard>
                    <Text class="text-xs text-muted-foreground">tile 未选中 + 扩展名回退</Text>
                  </View>
                </View>
              </View>
            </Card>
          </View>

          {/* Feedback & Dialogs */}
          <View class="gap-3">
            <SectionHeading title="状态、反馈与弹层" />
            <Card class="gap-3">
              <View class="flex-row flex-wrap gap-2">
                <Badge label="默认" tone="neutral" />
                <Badge label="已分享" tone="primary" />
                <Badge label="密码保护" tone="warning" />
                <Badge label="可用" tone="success" />
                <Badge label="失败" tone="destructive" />
              </View>
              <Banner tone="info" message="正在上传 2 个文件（info）" />
              <Banner tone="warning" message="剩余空间不足，请注意（warning）" />
              <Banner tone="destructive" message="连接失败：服务器返回 401" />
              <Banner variant="bar" tone="info" message="整宽条形 Banner（variant「bar」）" />
              <View class="flex-row flex-wrap gap-2 pt-1">
                <Button size="sm" variant="outline" label="Toast 默认" onPress={() => showToast("普通提示（default）")} />
                <Button size="sm" variant="outline" label="Toast 成功" onPress={() => showToast("操作成功", "success")} />
                <Button size="sm" variant="outline" label="Toast 警告" onPress={() => showToast("请注意风险", "warning")} />
                <Button size="sm" variant="outline" label="Toast 错误" onPress={() => showToast("请求失败", "error")} />
              </View>
              <View class="flex-row flex-wrap gap-2">
                <Button testID="gallery-confirm-btn" size="sm" variant="secondary" label="预览确认框 confirmAction" onPress={() => void runConfirmDemo()} />
                <Button testID="gallery-choose-btn" size="sm" variant="secondary" label="预览多选框 chooseAction" onPress={() => void runChooseDemo()} />
              </View>
              <View class="flex-row flex-wrap gap-2">
                <Button testID="gallery-open-sheet-btn" size="sm" variant="outline" label="预览底部 Sheet" onPress={() => sheetOpen.set(true)} />
                <Button testID="gallery-open-modal-btn" size="sm" variant="outline" label="预览 modal 对话框" onPress={() => modalOpen.set(true)} />
              </View>
            </Card>
          </View>

          {/* Thumbnails */}
          <View class="gap-3">
            <SectionHeading title="文件分类与缩略图尺寸" />
            <Card class="gap-3">
              <View class="flex-row flex-wrap items-end gap-3">
                <CategoryThumbnail category="image" size="sm" />
                <CategoryThumbnail category="folder" size="md" />
                <CategoryThumbnail category="archive" name="backup.zip" size="lg" />
              </View>
              <Separator />
              <View class="flex-row flex-wrap gap-2.5 pt-1">
                <CategoryThumbnail category="folder" size="sm" />
                <CategoryThumbnail category="image" name="photo.jpg" size="sm" />
                <CategoryThumbnail category="video" name="clip.mp4" previewUrl={SAMPLE_PREVIEW_URI} size="md" />
                <CategoryThumbnail category="audio" name="track.flac" size="sm" />
                <CategoryThumbnail category="text" name="notes.md" size="sm" />
                <CategoryThumbnail category="archive" name="backup.zip" size="sm" />
                <CategoryThumbnail category="pdf" name="doc.pdf" size="sm" />
                <CategoryThumbnail category="other" name="data.xyz" size="sm" />
              </View>
            </Card>
          </View>

          {/* Empty State */}
          <Card padding="none">
            <EmptyState
              icon="folder"
              title="当前目录为空"
              description="上传文件或新建文件夹即可开始使用"
            />
          </Card>
        </Scroll>
      </ModalDialog>

      <BottomSheet
        open={sheetOpen()}
        accessibilityLabel="示例底部菜单"
        testID="gallery-sample-sheet"
        onOpenChange={(e) => sheetOpen.set(e.open)}
      >
        <View class="px-1 pb-5 pt-1 gap-1">
          <SectionHeading title="Sheet 菜单操作" />
          <SheetActionItem
            testID="gallery-sheet-action"
            icon="download"
            label="执行普通操作"
            onPress={() => {
              sheetOpen.set(false);
              showToast("已触发 Sheet 普通操作（示例）");
            }}
          />
          <SheetActionItem
            icon="trash"
            label="执行危险操作"
            tone="destructive"
            onPress={() => {
              sheetOpen.set(false);
              showToast("已触发 Sheet 危险操作（示例）", "warning");
            }}
          />
          <SheetActionItem
            icon="download"
            label="不可用操作"
            disabled={true}
            onPress={() => {}}
          />
        </View>
      </BottomSheet>

      <ModalDialog
        open={modalOpen()}
        variant="modal"
        accessibilityLabel="标准对话框示例"
        testID="gallery-sample-modal"
        onOpenChange={(e) => {
          if (!e.open) modalOpen.set(false);
        }}
      >
        <DialogHeader
          title="标准对话框"
          subtitle="ModalDialog variant「modal」示例"
          onClose={() => modalOpen.set(false)}
          closeTestID="gallery-sample-modal-close"
        />
        <View class="p-4 gap-4">
          <Banner tone="warning" message="面板使用 --radius-lg 圆角与原生 fade 过渡。" />
          <View class="flex-row justify-end gap-2">
            <Button variant="outline" label="取消" onPress={() => modalOpen.set(false)} />
            <Button testID="gallery-sample-modal-ok" variant="primary" label="知道了" onPress={() => modalOpen.set(false)} />
          </View>
        </View>
      </ModalDialog>
    </>
  );
}
