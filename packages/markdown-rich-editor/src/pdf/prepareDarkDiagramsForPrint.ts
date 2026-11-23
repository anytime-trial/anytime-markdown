/**
 * ダークモード印刷時に図（Mermaid / PlantUML）をライトテーマへ差し替える戦略の実装。
 *
 * 重量モジュール（mermaid 動的 import / plantuml-encoder）に依存するため markdown-rich-editor 側に置き、
 * markdown-core の usePdfExport へ `DarkDiagramPrintPreparer` として注入する (B-5)。
 */
import {
  type DarkDiagramPrintPreparer,
  MERMAID_RENDER_TIMEOUT,
} from "@anytime-markdown/markdown-editor";
import DOMPurify from "dompurify";
import { renderThinkingDiagramSvg } from "@anytime-markdown/graph-core";

import { sanitizeMermaidSvg } from "../hooks/useMermaidRender";
import { resolvePlantUmlLightUrl } from "../hooks/usePlantUmlRender";
import { GRAPH_SVG_SANITIZE_CONFIG } from "../utils/graphSvgSanitize";

interface MermaidReplacement {
  innerDiv: HTMLElement;
  lightHtml: string;
  originalHTML: string;
  imgBox: HTMLElement;
}

/** Mermaid ダイアグラムのライトテーマ SVG を事前レンダリングする */
async function prerenderMermaidLight(): Promise<MermaidReplacement[]> {
  const replacements: MermaidReplacement[] = [];
  const wrappers = document.querySelectorAll<HTMLElement>("[data-node-view-wrapper]");
  try {
    const mermaidMod = await import("mermaid");
    const mermaid = mermaidMod.default;
    mermaid.initialize({ startOnLoad: false, suppressErrorRendering: true, theme: "default" });
    let renderIdx = 0;
    for (const wrapper of wrappers) {
      const imgBox = wrapper.querySelector<HTMLElement>("[role='img']");
      const svgEl = imgBox?.querySelector("svg");
      if (!imgBox || !svgEl) continue;
      const code = wrapper.querySelector("code")?.textContent?.trim();
      if (!code) continue;
      try {
        const id = `print-mermaid-${++renderIdx}`;
        const container = document.createElement("div");
        container.id = `d${id}`;
        container.style.position = "absolute";
        container.style.left = "-9999px";
        container.style.top = "-9999px";
        document.body.appendChild(container);
        const { svg: lightSvg } = await Promise.race([
          mermaid.render(id, code, container),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("mermaid render timeout")), MERMAID_RENDER_TIMEOUT),
          ),
        ]);
        container.remove();
        const innerDiv = imgBox.querySelector<HTMLElement>(":scope > div")
          || (imgBox.firstElementChild as HTMLElement | null);
        if (innerDiv) {
          // 印刷経路も他の mermaid 消費箇所と同じ二重防御（foreignObject 経由 XSS）を適用する。
          const sanitizedLightSvg = sanitizeMermaidSvg(lightSvg);
          replacements.push({
            innerDiv,
            lightHtml: sanitizedLightSvg,
            originalHTML: imgBox.innerHTML,
            imgBox,
          });
        }
      } catch {
        // レンダリング失敗時はスキップ
      }
    }
    mermaid.initialize({ startOnLoad: false, suppressErrorRendering: true, theme: "dark" });
  } catch {
    // mermaid 未ロード時はスキップ
  }
  document.querySelectorAll('[id^="dprint-mermaid-"]').forEach((el) => el.remove());
  return replacements;
}

/** PlantUML ダイアグラムをライトテーマ URL に差し替える */
async function replacePlantUmlLight(): Promise<Array<() => void>> {
  const restores: Array<() => void> = [];
  // ローカル描画の図は data URL のため src で判別できない。描画時に付ける data-diagram でも拾う。
  const pumlImgs = document.querySelectorAll<HTMLImageElement>(
    "[data-node-view-wrapper] img[src*='plantuml'], [data-node-view-wrapper] img[data-diagram='plantuml']",
  );
  const loadPromises: Promise<void>[] = [];
  for (const img of pumlImgs) {
    const originalSrc = img.src;
    const code = img.closest("[data-node-view-wrapper]")?.querySelector("code")?.textContent?.trim();
    if (!code) continue;
    try {
      const newUrl = await resolvePlantUmlLightUrl(code);
      loadPromises.push(new Promise<void>((resolve) => {
        img.onload = () => resolve();
        img.onerror = () => resolve();
        img.src = newUrl;
      }));
      restores.push(() => { img.src = originalSrc; });
    } catch (err) {
      // 1 枚の失敗で印刷全体を止めない。その図はダーク表示のまま印刷される。
      console.error("[prepareDarkDiagramsForPrint] PlantUML light render failed", err);
    }
  }
  if (loadPromises.length > 0) await Promise.all(loadPromises);
  return restores;
}

/** anytime-graph（思考法ダイアグラム）のライトテーマ SVG を事前生成する */
function prerenderAnytimeGraphLight(): MermaidReplacement[] {
  const replacements: MermaidReplacement[] = [];
  const wrappers = document.querySelectorAll<HTMLElement>("[data-node-view-wrapper]");
  for (const wrapper of wrappers) {
    const imgBox = wrapper.querySelector<HTMLElement>("[role='img']");
    const svgEl = imgBox?.querySelector("svg");
    if (!imgBox || !svgEl) continue;
    const codeEl = wrapper.querySelector("code");
    const code = codeEl?.textContent?.trim();
    if (!code) continue;
    // language クラスがあれば anytime-graph 以外を早期除外する。
    // ここに到達するのは role=img かつ <svg> を持つブロックのみ（= mermaid か anytime-graph）。
    // plantuml は <img> なので対象外、通常コードブロックは preview SVG を持たない。
    // language クラスが無い場合は DSL 解析の成否で判定する（mermaid コードは type: 行が無く弾かれる）。
    const lang = /language-([\w-]+)/.exec(codeEl?.className ?? "")?.[1];
    if (lang && lang !== "anytime-thinking-model") continue;
    try {
      let lightSvg = renderThinkingDiagramSvg(code, false);
      lightSvg = lightSvg.replace(
        /(<svg\b[^>]*?)\swidth="[\d.]+"\sheight="[\d.]+"/,
        '$1 width="100%" style="max-width:100%;height:auto"',
      );
      // 保存前に anytime-graph 専用設定でサニタイズする（他の anytime-graph 消費箇所と同じ防御層）。
      const sanitizedLightSvg = DOMPurify.sanitize(lightSvg, GRAPH_SVG_SANITIZE_CONFIG);
      // imgBox 直下を丸ごと差し替える（innerDiv=imgBox）
      replacements.push({ innerDiv: imgBox, lightHtml: sanitizedLightSvg, originalHTML: imgBox.innerHTML, imgBox });
    } catch (err) {
      // anytime-graph 以外（mermaid 等）または不正な DSL はスキップする。
      // silent catch 禁止: 不正 DSL のデバッグ手がかりを残す（Web アプリの印刷経路のため console で許容）。
      console.warn(
        "[prepareDarkDiagramsForPrint] anytime-graph のライト化をスキップ:",
        err instanceof Error ? err.message : String(err),
      );
    }
  }
  return replacements;
}

/**
 * usePdfExport へ注入するダークモード図ライト化戦略。
 * PlantUML は src を差し替えてロードを待ち（delay 前）、Mermaid / anytime-graph は
 * print 直前に innerHTML を差し替える。
 */
export const prepareDarkDiagramsForPrint: DarkDiagramPrintPreparer = async () => {
  const plantumlRestores = await replacePlantUmlLight();
  const mermaidReplacements = await prerenderMermaidLight();
  const graphReplacements = prerenderAnytimeGraphLight();
  const allReplacements = [...mermaidReplacements, ...graphReplacements];
  const hasChanges = plantumlRestores.length > 0 || allReplacements.length > 0;
  return {
    hasChanges,
    applyBeforePrint: () => {
      for (const { innerDiv, lightHtml } of allReplacements) {
        innerDiv.innerHTML = lightHtml;
      }
    },
    restore: () => {
      for (const restore of plantumlRestores) restore();
      for (const { imgBox, originalHTML } of allReplacements) {
        imgBox.innerHTML = originalHTML;
      }
    },
  };
};
