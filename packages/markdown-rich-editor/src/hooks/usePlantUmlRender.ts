import DOMPurify from "dompurify";
import plantumlEncoder from "plantuml-encoder";

import { BoundedMap } from "../utils/BoundedMap";
import {
  buildPlantUmlUrl,
  getPlantUmlRenderer,
  PLANTUML_CONSENT_KEY,
  PLANTUML_DARK_SKINPARAMS,
  PLANTUML_LIGHT_SKINPARAMS,
  type PlantUmlRenderer,
} from "@anytime-markdown/markdown-editor";

/** CSS変数からエディタのフォントを読み取り、手書き風プリセットかを判定 */
function isHandwrittenPreset(): boolean {
  if (typeof document === "undefined") return false;
  const font = document.documentElement.style.getPropertyValue("--editor-content-font-family");
  return font.includes("Klee One");
}

/**
 * モジュールレベルの URL キャッシュ。
 * コンポーネントがアンマウント→再マウントを繰り返しても即座に復元。
 */
const urlCache = new BoundedMap<string, string>(128);
function cacheKey(code: string, isDark: boolean): string {
  return `${code}\0${isDark}\0${isHandwrittenPreset()}`;
}

/** Build the PlantUML source with appropriate skin params applied */
function buildPlantUmlSource(code: string, isDark: boolean): string {
  const startMatch = /@start(uml|mindmap|wbs|json|yaml)/.exec(code);
  const diagramType = startMatch ? startMatch[1] : null;
  const needsSkinParam = diagramType === "uml" || diagramType === null;
  const skinParams = isDark ? PLANTUML_DARK_SKINPARAMS : PLANTUML_LIGHT_SKINPARAMS;
  const handwritten = isHandwrittenPreset() ? "!pragma handwritten true" : "";

  if (diagramType && needsSkinParam) {
    return code.replace(/@startuml/, `@startuml\n${skinParams}\n${handwritten}`);
  }
  if (diagramType) {
    return handwritten ? code.replace(/@start\w+/, `$&\n${handwritten}`) : code;
  }
  return `@startuml\n${skinParams}\n${handwritten}\n${code}\n@enduml`;
}

/**
 * PlantUML ソースを encode し、レンダリングサーバの画像 URL を構築する（React 非依存・同期）。
 * モジュールキャッシュを内包する。encode 失敗時は例外を投げるため呼び出し側で捕捉する。
 * native NodeView（installCodeBlockOverlay）と vanilla dialog の双方から利用する seam。
 */
export function buildPlantUmlImageUrl(code: string, isDark: boolean): string {
  if (!code.trim()) return "";
  const key = cacheKey(code, isDark);
  const cached = urlCache.get(key);
  if (cached) return cached;
  const src = buildPlantUmlSource(code, isDark);
  const encoded = plantumlEncoder.encode(src);
  const url = buildPlantUmlUrl(encoded);
  urlCache.set(key, url);
  return url;
}

/** ローカル描画（data URL）の結果キャッシュと、同一キーの同時要求をまとめる進行中 Promise。 */
const localUrlCache = new BoundedMap<string, string>(128);
const localInflight = new Map<string, Promise<string>>();
/** キャッシュを作ったレンダラ。jar / java の指定が変わると結果も変わり得るため、差し替え時に破棄する。 */
let localCacheOwner: PlantUmlRenderer | null = null;

const SVG_DATA_URL_PREFIX = "data:image/svg+xml;charset=utf-8,";

/**
 * ローカル描画の要求を入力が落ち着くまで待たせる時間。ローカル描画は 1 要求ごとに Java を起動するため、
 * 入力のたびに要求を積むと拡張ホストの待ち行列が膨らみ、最新の図がタイムアウトする。
 */
export const PLANTUML_LOCAL_DEBOUNCE_MS = 400;

/** レンダラ未登録＝Web サーバーへ図のソースを送る描画方式か。外部送信の同意要否の判定に使う。 */
export function isPlantUmlExternal(): boolean {
  return getPlantUmlRenderer() === null;
}

function toSanitizedSvgDataUrl(svg: string): string {
  // 文字列で受け取ると DOMPurify は HTML として直列化し、U+00A0 を XML 未定義の &nbsp; にする。
  // <img> は data URL を XML として読むため図全体が壊れる。DOM で受けて XMLSerializer で直列化する。
  const fragment = DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    RETURN_DOM_FRAGMENT: true,
  });
  // DOMPurify 3.5 以降の型では、無害化に失敗したとき null を返し得る。
  const svgEl = fragment?.querySelector("svg");
  if (!svgEl) throw new Error("PlantUML: SVG が出力されませんでした");
  const serialized = new XMLSerializer().serializeToString(svgEl);
  return `${SVG_DATA_URL_PREFIX}${encodeURIComponent(serialized)}`;
}

/** ローカル描画の data URL なら SVG 本文を返す。Web サーバー URL 等は null。 */
export function decodeSvgDataUrl(url: string): string | null {
  if (!url.startsWith(SVG_DATA_URL_PREFIX)) return null;
  return decodeURIComponent(url.slice(SVG_DATA_URL_PREFIX.length));
}

function renderLocal(renderer: PlantUmlRenderer, key: string, source: string): Promise<string> {
  if (localCacheOwner !== renderer) {
    localUrlCache.clear();
    localInflight.clear();
    localCacheOwner = renderer;
  }
  const cached = localUrlCache.get(key);
  if (cached) return Promise.resolve(cached);
  const pending = localInflight.get(key);
  if (pending) return pending;
  const promise = renderer
    .render(source)
    .then((svg) => {
      const url = toSanitizedSvgDataUrl(svg);
      // 描画中にレンダラが差し替わった結果は古い指定のものなので保存しない。
      if (localCacheOwner === renderer) localUrlCache.set(key, url);
      return url;
    })
    .finally(() => {
      if (localInflight.get(key) === promise) localInflight.delete(key);
    });
  localInflight.set(key, promise);
  return promise;
}

/**
 * 表示用の PlantUML 画像 URL を取得する。
 * レンダラ未登録なら Web サーバー URL、登録時はローカル描画した SVG の data URL。
 * ローカル描画の失敗は reject する（Web 描画へ切り替えない: ユーザーが外部送信を避けて選んだ方式のため）。
 */
export async function resolvePlantUmlImageUrl(code: string, isDark: boolean): Promise<string> {
  if (!code.trim()) return "";
  const renderer = getPlantUmlRenderer();
  if (!renderer) return buildPlantUmlImageUrl(code, isDark);
  return renderLocal(renderer, `img\0${cacheKey(code, isDark)}`, buildPlantUmlSource(code, isDark));
}

/** テーマ skinparam を付けないライト表示用ソース（@start 指定が無ければ @startuml で包む）。 */
function buildPlantUmlLightSource(code: string): string {
  const startMatch = /@start(uml|mindmap|wbs|json|yaml)/.exec(code);
  return startMatch ? code : `@startuml\n${code}\n@enduml`;
}

/** ライト表示の Web サーバー URL を構築する（同期）。 */
export function buildPlantUmlLightUrl(code: string): string {
  return buildPlantUmlUrl(plantumlEncoder.encode(buildPlantUmlLightSource(code)));
}

/** 印刷・PNG エクスポート用の、テーマ skinparam を付けないライト表示の画像 URL を取得する。 */
export async function resolvePlantUmlLightUrl(code: string): Promise<string> {
  const renderer = getPlantUmlRenderer();
  if (!renderer) return buildPlantUmlLightUrl(code);
  const source = buildPlantUmlLightSource(code);
  return renderLocal(renderer, `light\0${source}`, source);
}

/** sessionStorage から PlantUML 同意状態を読み出す（SSR 安全）。 */
export function getPlantUmlConsent(): "pending" | "accepted" | "rejected" {
  if (typeof sessionStorage === "undefined") return "pending";
  const v = sessionStorage.getItem(PLANTUML_CONSENT_KEY);
  return v === "accepted" || v === "rejected" ? v : "pending";
}
