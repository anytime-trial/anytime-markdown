/**
 * GitHub Actions のワークフローを、ジョブ名 → 本文の行（コメント行を除く）の Map にする。
 *
 * Why not js-yaml: root の直接依存に無い（eslint 系の overrides で hoist されているだけ）。
 *
 * @param {string} yamlText
 * @returns {Map<string, string[]>}
 */
export function parseWorkflowJobs(yamlText) {
  const lines = yamlText.split("\n");
  const start = lines.indexOf("jobs:");
  if (start === -1) throw new Error("jobs: が見つからない");
  const jobs = new Map();
  let current;
  for (const line of lines.slice(start + 1)) {
    if (/^\s*#/.test(line)) continue;
    const name = /^ {2}([\w-]+):/.exec(line)?.[1];
    if (name) {
      current = [];
      jobs.set(name, current);
    } else {
      current?.push(line);
    }
  }
  return jobs;
}
