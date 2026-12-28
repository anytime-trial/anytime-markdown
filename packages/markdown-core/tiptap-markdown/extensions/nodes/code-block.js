import { Node } from "@anytime-markdown/markdown-core";


const CodeBlock = Node.create({
    name: 'codeBlock',
});

export default CodeBlock.extend({
    /**
     * @return {{markdown: MarkdownNodeSpec}}
     */
    addStorage() {
        return {
            markdown: {
                serialize(state, node) {
                    const content = node.textContent;
                    // 共通の vendored alias から markdown-engine を解決できないため、ここでフェンス長を求める。
                    let length = 3;
                    for (const run of content.matchAll(/`+/g)) {
                        length = Math.max(length, run[0].length + 1);
                    }
                    const fence = "`".repeat(length);
                    state.write(fence + (node.attrs.language || "") + "\n");
                    state.text(content, false);
                    state.ensureNewLine();
                    state.write(fence);
                    state.closeBlock(node);
                },
                parse: {
                    setup(markdownit) {
                        markdownit.set({
                            langPrefix: this.options.languageClassPrefix ?? 'language-',
                        });
                    },
                    updateDOM(element) {
                        element.innerHTML = element.innerHTML.replace(/\n<\/code><\/pre>/g, '</code></pre>')
                    },
                },
            }
        }
    }
});
