import apiSpec from "./templates/apiSpec.md";
import basicDesign from "./templates/basicDesign.md";
import markdownAllEn from "./templates/markdownEmbedAll.en.md";
import markdownAllJa from "./templates/markdownEmbedAll.ja.md";

export interface MarkdownTemplate {
  id: string;
  name: string;
  content: string;
  builtin: boolean;
}

/** 全機能を紹介するテンプレートの本文を返す（画像は埋め込み済み。PlantUML だけは、利用者の同意後に外部サーバで描画する） */
export function getMarkdownAllTemplate(locale: string): string {
  return locale === "ja" ? markdownAllJa : markdownAllEn;
}

/** 言語に応じたビルトインテンプレート一覧を返す */
export function getBuiltinTemplates(locale: string): MarkdownTemplate[] {
  return [
    {
      id: "markdown-all",
      name: "markdownAll",
      content: getMarkdownAllTemplate(locale),
      builtin: true,
    },
    {
      id: "basic-design",
      name: "basicDesign",
      content: basicDesign,
      builtin: true,
    },
    {
      id: "api-spec",
      name: "apiSpec",
      content: apiSpec,
      builtin: true,
    },
  ];
}

/** 後方互換: 日本語版をデフォルトとしてエクスポート */
export const BUILTIN_TEMPLATES: MarkdownTemplate[] = getBuiltinTemplates("ja");
