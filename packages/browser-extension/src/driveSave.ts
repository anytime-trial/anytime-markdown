/** Drive から開いた文書の保存。 */
import type { DriveTarget } from "./drafts";

interface Handle { name: string; nativeHandle?: unknown }

export interface DriveSaver {
  save(handle: Handle, content: string): Promise<void>;
}

export interface DriveSession {
  /** 今の書き戻し先。ローカルのファイルなどへ移った後は undefined。 */
  target(): DriveTarget | undefined;
  /** エディタの保存先が変わった。Drive の文書から離れたら、以後 Drive へ書かない。 */
  onSaveTargetChange(target: { kind: "local" | "external" } | null): void;
  /** 保存できたら true。 */
  save(content: string): Promise<boolean>;
}

/** 取得済みの handle から書き戻し先を読む。Drive の handle でなければ undefined。 */
export function toDriveTarget(handle: Handle): DriveTarget | undefined {
  const native = handle.nativeHandle as Partial<DriveTarget> | null | undefined;
  return typeof native?.fileId === "string" && typeof native.headRevisionId === "string"
    ? { name: handle.name, fileId: native.fileId, headRevisionId: native.headRevisionId }
    : undefined;
}

/**
 * @param saveElsewhere Drive の文書から離れた後の保存（名前を付けて保存）。新規作成した本文で
 *   Drive のファイルを上書きしないために要る。
 */
export function createDriveSession(
  initial: DriveTarget,
  options: {
    provider: DriveSaver;
    saveElsewhere: (content: string) => Promise<boolean>;
    onSaved: () => void;
    /** Drive の文書から離れた。残すと、再読み込みで Drive が保存先に戻る。 */
    onLeave: () => void;
    onError: (error: unknown) => void;
  },
): DriveSession {
  // provider は保存のたびに nativeHandle の版を更新するので、同じ handle を使い続ける
  const handle = {
    name: initial.name,
    nativeHandle: { fileId: initial.fileId, headRevisionId: initial.headRevisionId },
  };
  let active = true;
  return {
    target: () => (active ? { name: handle.name, ...handle.nativeHandle } : undefined),
    onSaveTargetChange(target) {
      if (!active || target?.kind === "external") return;
      active = false;
      options.onLeave();
    },
    async save(content) {
      if (!active) return options.saveElsewhere(content);
      try {
        await options.provider.save(handle, content);
      } catch (error) {
        // 競合の上書きを利用者が断ったときも投げられる。失敗ではないので知らせない
        if ((error as Error | null)?.name !== "DriveConflictError") options.onError(error);
        return false;
      }
      options.onSaved();
      return true;
    },
  };
}
