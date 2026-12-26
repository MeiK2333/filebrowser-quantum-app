import { Scroll, signal, Text, View } from "nsh";
import { Button, IconButton } from "./Button";
import { Checkbox } from "./Checkbox";
import { DialogHeader, ModalDialog } from "./Dialog";
import { Field, TextInput } from "./Input";
import { MOTION } from "./motion";
import { SegmentedTabs, type TabOption } from "./SegmentedTabs";
import { Slider } from "./Slider";
import { Badge, Banner, Card, CategoryThumbnail, EmptyState, SectionHeading } from "./Surface";
import { Switch } from "./Switch";
import { showToast } from "./Toast";

const DEMO_TABS: TabOption<"a" | "b" | "c">[] = [
  { value: "a", label: "全部" },
  { value: "b", label: "文档" },
  { value: "c", label: "媒体" },
];

export interface UiGalleryModalProps {
  /** Controlled open state. */
  open: () => boolean;
  /** Close callback. */
  onClose: () => void;
}

/**
 * Built-in component gallery displaying every core `src/ui/` component, variant,
 * size, and state in the active light or dark theme for visual verification.
 */
export function UiGalleryModal(props: UiGalleryModalProps) {
  const sampleText = signal("FileBrowser Quantum");
  const switchOn = signal(true);
  const checkState = signal<"off" | "mixed" | "on">("mixed");
  const activeTab = signal<"a" | "b" | "c">("a");
  const sliderValue = signal(35);

  return (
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
        subtitle="src/ui 主题 Token 与控件状态校验"
        onClose={props.onClose}
        closeTestID="ui-gallery-close-btn"
      />

      <Scroll
        class="flex-1"
        fadingEdgeLength={MOTION.scrollFadingEdge}
        contentClass="p-4 gap-6"
      >
        {/* Buttons */}
        <View class="gap-3">
          <SectionHeading title="按钮变体与尺寸" />
          <Card class="gap-3">
            <View class="flex-row flex-wrap gap-2">
              <Button variant="primary" label="主操作" onPress={() => showToast("主操作", "success")} />
              <Button variant="secondary" label="次操作" onPress={() => showToast("次操作")} />
              <Button variant="outline" label="描边" onPress={() => {}} />
              <Button variant="ghost" label="幽灵" onPress={() => {}} />
              <Button variant="danger-soft" label="危险弱强调" onPress={() => {}} />
              <Button variant="danger" label="删除" onPress={() => {}} />
            </View>
            <View class="flex-row items-center gap-2">
              <Button size="sm" variant="secondary" leadingIcon="folderPlus" label="小号" onPress={() => {}} />
              <Button size="md" variant="primary" leadingIcon="upload" label="中号" onPress={() => {}} />
              <Button size="md" variant="primary" disabled={true} label="禁用" onPress={() => {}} />
              <IconButton icon="settings" variant="secondary" accessibilityLabel="设置示例" onPress={() => {}} />
              <IconButton icon="search" variant="ghost" selected={true} accessibilityLabel="选中示例" onPress={() => {}} />
            </View>
          </Card>
        </View>

        {/* Form Controls */}
        <View class="gap-3">
          <SectionHeading title="表单与选择控件" />
          <Card class="gap-4">
            <Field label="文本输入" description="支持系统字体缩放与语义焦点环">
              <TextInput
                value={sampleText()}
                placeholder="输入内容"
                onChange={(e) => sampleText.set(e.value)}
              />
            </Field>
            <Field label="错误态输入" error="服务器地址不能为空">
              <TextInput value="" invalid={true} placeholder="https://example.com" onChange={() => {}} />
            </Field>
            <View class="flex-row items-center justify-between">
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
            <Field label="进度滑块">
              <Slider
                value={sliderValue()}
                accessibilityLabel="示例进度滑块"
                onChange={(e) => sliderValue.set(e.value)}
              />
            </Field>
          </Card>
        </View>

        {/* Feedback & Categories */}
        <View class="gap-3">
          <SectionHeading title="状态、徽标与文件分类" />
          <Card class="gap-3">
            <View class="flex-row flex-wrap gap-2">
              <Badge label="默认" tone="neutral" />
              <Badge label="已分享" tone="primary" />
              <Badge label="密码保护" tone="warning" />
              <Badge label="可用" tone="success" />
              <Badge label="失败" tone="destructive" />
            </View>
            <Banner tone="info" message="正在上传 2 个文件" />
            <Banner tone="destructive" message="连接失败：服务器返回 401" />
            <View class="flex-row flex-wrap gap-2.5 pt-1">
              <CategoryThumbnail category="folder" size="sm" />
              <CategoryThumbnail category="image" name="photo.jpg" size="sm" />
              <CategoryThumbnail category="video" name="clip.mp4" size="sm" />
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
  );
}
