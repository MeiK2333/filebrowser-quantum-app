import { describe, expect, test } from "nsh/test";
import { AlertDialog, type AlertDialogOptions, type AlertDialogResult } from "nsh/base";
import { chooseAction, confirmAction } from "./AlertDialog";

async function withShowStub<T>(
  handler: (opts: AlertDialogOptions) => AlertDialogResult | Promise<AlertDialogResult>,
  body: (calls: AlertDialogOptions[]) => Promise<T>,
): Promise<T> {
  const prev = AlertDialog.show;
  const calls: AlertDialogOptions[] = [];
  (AlertDialog as { show: typeof AlertDialog.show }).show = async (opts: AlertDialogOptions) => {
    calls.push(opts);
    return handler(opts);
  };
  try {
    return await body(calls);
  } finally {
    (AlertDialog as { show: typeof AlertDialog.show }).show = prev;
  }
}

describe("confirmAction and chooseAction contracts", () => {
  test("confirmAction uses two actions, default cancel label, and destructive role only when set", async () => {
    await withShowStub(() => ({ action: "confirm" }), async (calls) => {
      const ok = await confirmAction({ title: "删除「notes.txt」？", confirmLabel: "删除", destructive: true });
      expect(ok).toBe(true);
      expect(calls.length).toBe(1);
      const actions = calls[0].actions;
      expect(actions.length).toBe(2);
      expect(actions[0].id).toBe("cancel");
      expect(actions[0].label).toBe("取消");
      expect(actions[0].role).toBe("cancel");
      expect(actions[1].id).toBe("confirm");
      expect(actions[1].label).toBe("删除");
      expect(actions[1].role).toBe("destructive");
    });

    await withShowStub(() => ({ action: "cancel" }), async (calls) => {
      const ok = await confirmAction({ title: "放弃未保存的修改？", confirmLabel: "放弃修改", cancelLabel: "继续编辑" });
      expect(ok).toBe(false);
      expect(calls[0].actions[0].label).toBe("继续编辑");
      expect(calls[0].actions[1].role).toBe("default");
    });

    await withShowStub(() => ({ action: null }), async () => {
      expect(await confirmAction({ title: "t", confirmLabel: "删除" })).toBe(false);
    });
  });

  test("chooseAction rejects 0 or 3+ choices before showing any dialog", async () => {
    await withShowStub(() => ({ action: null }), async (calls) => {
      await expect(chooseAction({ title: "t", choices: [] })).rejects.toThrow("between 1 and 2");
      await expect(
        chooseAction({
          title: "t",
          choices: [
            { id: "a", label: "A" },
            { id: "b", label: "B" },
            { id: "c", label: "C" },
          ],
        }),
      ).rejects.toThrow("between 1 and 2");
      expect(calls.length).toBe(0);
    });
  });

  test("chooseAction prepends cancel, maps roles, and normalizes cancel or unknown ids to null", async () => {
    await withShowStub(() => ({ action: "deleteFile" }), async (calls) => {
      const picked = await chooseAction({
        title: "删除已完成下载？",
        choices: [
          { id: "recordOnly", label: "仅删记录" },
          { id: "deleteFile", label: "删除记录和文件", destructive: true },
        ],
      });
      expect(picked).toBe("deleteFile");
      expect(calls[0].actions.map((a) => a.id)).toEqual(["cancel", "recordOnly", "deleteFile"]);
      expect(calls[0].actions.map((a) => a.role)).toEqual(["cancel", "default", "destructive"]);
      expect(calls[0].actions[0].label).toBe("取消");
    });

    for (const action of [null, "cancel", "unexpected-id", undefined]) {
      await withShowStub(() => ({ action }), async () => {
        expect(await chooseAction({ title: "t", choices: [{ id: "a", label: "A" }] })).toBeNull();
      });
    }
  });
});
