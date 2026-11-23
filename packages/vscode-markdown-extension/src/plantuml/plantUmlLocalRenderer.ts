/**
 * plantuml.jar を拡張ホストで実行して PlantUML ソースから SVG を生成する（vscode 非依存）。
 *
 * セキュリティ境界:
 * - 起動はシェルを介さない（`shell: false`）。ソースは stdin だけで渡し、引数に混ぜない。
 * - jarPath / javaPath は machine スコープ設定からのみ受け取る（ワークスペース設定で
 *   任意の実行ファイルを指せないようにするのは呼び出し側＝package.json の scope の責務）。
 * - 返す SVG は webview 側で DOMPurify を通してから <img> の data URL として表示する。
 * - PlantUML は ALLOWLIST プロファイルで動かす。既定の LEGACY はファイルも URL も無制限で、
 *   !includeurl 等により同意なしの外部通信が起き得るため。ローカルファイルは文書フォルダと
 *   ワークスペースフォルダだけを許可し、URL の許可リストは与えない（外部通信は常に拒否）。
 */
import * as path from 'node:path';

export type PlantUmlRendererMode = 'server' | 'local';

export interface PlantUmlLocalSettings {
  readonly jarPath: string;
  readonly javaPath: string;
}

export type PlantUmlRenderErrorKind = 'jar-not-found' | 'java-not-found' | 'render-failed' | 'timeout' | 'output-too-large';

export class PlantUmlRenderError extends Error {
  constructor(
    readonly kind: PlantUmlRenderErrorKind,
    /** ユーザーへ添える補足（パス・stderr の先頭行など）。 */
    readonly detail: string,
  ) {
    super(`${kind}${detail ? `: ${detail}` : ''}`);
    this.name = 'PlantUmlRenderError';
  }
}

/** child_process.spawn のうち本モジュールが使う部分。テストで差し替える。 */
interface ReadableLike {
  on(event: 'data', listener: (chunk: Buffer) => void): unknown;
}
interface WritableLike {
  on(event: 'error', listener: (err: Error) => void): unknown;
  end(chunk: string, encoding: BufferEncoding): unknown;
}
export interface PlantUmlChildProcess {
  readonly stdin: WritableLike | null;
  readonly stdout: ReadableLike | null;
  readonly stderr: ReadableLike | null;
  on(event: 'error', listener: (err: Error) => void): unknown;
  on(event: 'close', listener: (code: number | null) => void): unknown;
  kill(): unknown;
}
export type PlantUmlSpawn = (
  command: string,
  args: readonly string[],
  options: {
    shell: false;
    windowsHide: true;
    stdio: ['pipe', 'pipe', 'pipe'];
    cwd: string | undefined;
    env: NodeJS.ProcessEnv;
  },
) => PlantUmlChildProcess;

/** 図を描く文書の場所。相対 !include の基準と、読み込みを許すフォルダを決める。 */
export interface PlantUmlRenderScope {
  /** 作業ディレクトリ（文書のフォルダ）。未保存の文書などで無いときは未指定。 */
  readonly cwd?: string;
  /** !include で読み込みを許すフォルダ。空ならローカルファイルを一切読ませない。 */
  readonly allowedDirs: readonly string[];
}

export interface PlantUmlLocalRendererDeps {
  readonly spawn: PlantUmlSpawn;
  /** 通常ファイルとして存在するか。 */
  readonly isFile: (filePath: string) => boolean;
  readonly timeoutMs?: number;
  readonly maxConcurrency?: number;
  /** 子プロセスへ引き継ぐ環境変数の元（既定は process.env）。 */
  readonly env?: NodeJS.ProcessEnv;
}

const SECURITY_PROFILE_KEY = 'PLANTUML_SECURITY_PROFILE';
export const PLANTUML_RENDER_TIMEOUT_MS = 15_000;
export const PLANTUML_MAX_CONCURRENCY = 2;
/** 異常に大きい出力でホストのメモリを使い切らないための上限。 */
const MAX_OUTPUT_BYTES = 20 * 1024 * 1024;

export class PlantUmlLocalRenderer {
  private readonly timeoutMs: number;
  private readonly maxConcurrency: number;
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly deps: PlantUmlLocalRendererDeps) {
    this.timeoutMs = deps.timeoutMs ?? PLANTUML_RENDER_TIMEOUT_MS;
    this.maxConcurrency = deps.maxConcurrency ?? PLANTUML_MAX_CONCURRENCY;
  }

  async render(source: string, settings: PlantUmlLocalSettings, scope: PlantUmlRenderScope): Promise<string> {
    const jarPath = settings.jarPath.trim();
    if (!jarPath || !path.isAbsolute(jarPath) || !this.deps.isFile(jarPath)) {
      throw new PlantUmlRenderError('jar-not-found', jarPath);
    }
    const javaPath = settings.javaPath.trim() || 'java';
    await this.acquire();
    try {
      return await this.runOnce(source, javaPath, jarPath, scope);
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.running < this.maxConcurrency) {
      this.running++;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) {
      next(); // 枠を次の待ち手へそのまま渡す（running は据え置き）
      return;
    }
    this.running--;
  }

  private buildLaunch(jarPath: string, scope: PlantUmlRenderScope): { args: string[]; env: NodeJS.ProcessEnv } {
    const dirs = [...new Set(scope.allowedDirs.filter((d) => path.isAbsolute(d)))];
    const args = ['-Djava.awt.headless=true', `-D${SECURITY_PROFILE_KEY}=ALLOWLIST`];
    if (dirs.length > 0) {
      const joined = dirs.join(path.delimiter);
      args.push(`-Dplantuml.allowlist.path=${joined}`, `-Dplantuml.include.path=${joined}`);
    }
    args.push('-jar', jarPath, '-tsvg', '-pipe', '-charset', 'UTF-8');
    // PlantUML は環境変数でも同じ設定を読む。利用者の環境で緩めた値が効かないよう上書き・除去する。
    const env: NodeJS.ProcessEnv = { ...(this.deps.env ?? process.env) };
    for (const key of Object.keys(env)) {
      if (key.toLowerCase().startsWith('plantuml.allowlist') || key.toLowerCase() === 'plantuml.include.path') {
        delete env[key];
      }
    }
    env[SECURITY_PROFILE_KEY] = 'ALLOWLIST';
    return { args, env };
  }

  private runOnce(source: string, javaPath: string, jarPath: string, scope: PlantUmlRenderScope): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const settle = (fn: () => void): void => {
        if (settled) {return;}
        settled = true;
        clearTimeout(timer);
        fn();
      };

      const { args, env } = this.buildLaunch(jarPath, scope);
      const child = this.deps.spawn(javaPath, args, {
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        cwd: scope.cwd && path.isAbsolute(scope.cwd) ? scope.cwd : undefined,
        env,
      });

      const timer = setTimeout(() => {
        settle(() => reject(new PlantUmlRenderError('timeout', '')));
        child.kill();
      }, this.timeoutMs);

      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let outBytes = 0;
      child.stdout?.on('data', (chunk) => {
        outBytes += chunk.length;
        if (outBytes > MAX_OUTPUT_BYTES) {
          settle(() => reject(new PlantUmlRenderError('output-too-large', '')));
          child.kill();
          return;
        }
        stdout.push(chunk);
      });
      child.stderr?.on('data', (chunk) => stderr.push(chunk));

      child.on('error', (err) => {
        // 起動自体の失敗（ENOENT / EACCES 等）。実行ファイルの指定を見直してもらう。
        settle(() => reject(new PlantUmlRenderError('java-not-found', `${javaPath} (${err.message})`)));
      });

      child.on('close', (code) => {
        const svg = Buffer.concat(stdout).toString('utf8');
        // 構文エラー時も PlantUML はエラー箇所を描いた SVG を出し非 0 で終わる。Web 描画と同じく図として見せる。
        if (svg.includes('<svg')) {
          settle(() => resolve(svg));
          return;
        }
        const firstLine = Buffer.concat(stderr).toString('utf8').split(/\r?\n/).find((l) => l.trim()) ?? `exit ${code}`;
        settle(() => reject(new PlantUmlRenderError('render-failed', firstLine.trim())));
      });

      // プロセスが早期終了すると EPIPE になる。終了理由は close / error 側で扱う。
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(source, 'utf8');
    });
  }
}

/** 信頼されていないワークスペースではローカル実行を許さず、Web 描画（同意ダイアログあり）へ倒す。 */
export function resolvePlantUmlRendererMode(configured: unknown, isTrusted: boolean): PlantUmlRendererMode {
  return configured === 'local' && isTrusted ? 'local' : 'server';
}

const MESSAGES: Record<'ja' | 'en', Record<PlantUmlRenderErrorKind, (detail: string) => string>> = {
  ja: {
    'jar-not-found': (d) => `plantuml.jar が見つかりません（設定 anytimeMarkdown.plantuml.jarPath: ${d || '未設定'}）`,
    'java-not-found': (d) => `Java を起動できません（設定 anytimeMarkdown.plantuml.javaPath: ${d}）`,
    'render-failed': (d) => `PlantUML の描画に失敗しました: ${d}`,
    timeout: () => `PlantUML の描画がタイムアウトしました（${PLANTUML_RENDER_TIMEOUT_MS / 1000} 秒）`,
    'output-too-large': () => 'PlantUML の出力が大きすぎます',
  },
  en: {
    'jar-not-found': (d) => `plantuml.jar not found (setting anytimeMarkdown.plantuml.jarPath: ${d || 'not set'})`,
    'java-not-found': (d) => `Cannot start Java (setting anytimeMarkdown.plantuml.javaPath: ${d})`,
    'render-failed': (d) => `PlantUML rendering failed: ${d}`,
    timeout: () => `PlantUML rendering timed out (${PLANTUML_RENDER_TIMEOUT_MS / 1000}s)`,
    'output-too-large': () => 'PlantUML output is too large',
  },
};

export function formatPlantUmlRenderError(err: unknown, locale: 'ja' | 'en'): string {
  if (err instanceof PlantUmlRenderError) {return MESSAGES[locale][err.kind](err.detail);}
  const message = err instanceof Error ? err.message : String(err);
  return locale === 'ja' ? `PlantUML の描画に失敗しました: ${message}` : `PlantUML rendering failed: ${message}`;
}
