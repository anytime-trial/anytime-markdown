FROM node:24-slim AS base

# curl のインストール
RUN apt-get update && apt-get install -y \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /anytime-markdown/

COPY package.json package-lock.json* ./
COPY scripts/ ./scripts/
RUN npm ci

# 開発用ステージ
FROM base AS local

# Serena MCP サーバー用の Python パッケージマネージャー
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

RUN apt-get update && apt-get install -y --no-install-recommends \
    git openssh-client sudo tmux sqlite3 jq poppler-utils unzip && \
    groupmod -n user node && \
    usermod -l user -d /home/user -m node && \
    echo "user ALL=(ALL) NOPASSWD: ALL" >> /etc/sudoers && \
    rm -rf /var/lib/apt/lists/* && \
    curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
      -o /usr/share/keyrings/githubcli-archive-keyring.gpg && \
    chmod go+r /usr/share/keyrings/githubcli-archive-keyring.gpg && \
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
      > /etc/apt/sources.list.d/github-cli.list && \
    apt-get update -qq && apt-get install -y -qq gh && \
    rm -rf /var/lib/apt/lists/*

# Playwright のシステム依存パッケージのインストール（root で実行）
RUN npx playwright install-deps

# --- 【追加・修正】npm global の設定と環境変数 PATH の設定 ---
ENV NPM_CONFIG_PREFIX=/home/user/.npm-global
ENV PATH="/home/user/.npm-global/bin:/home/user/.local/bin:${PATH}"

# 空のディレクトリを作成し、その所有者だけを user にする（chown -R を廃止）
#   /home/user は usermod -m で /home/node から移したものなので、すでに UID 1000 の所有
RUN install -d -o user -g user \
      /home/user/.ssh /home/user/.claude /home/user/.npm-global

USER user

# --- 【移動】USER user に切り替えた後に npm install -g を実行 ---
# これにより、/home/user/.npm-global 配下に sudo なしでインストールされ、Claude の自動更新が可能になります
RUN npm install -g \
        @anthropic-ai/claude-code \
        @openai/codex \
        @google/gemini-cli

# Kiro CLI（npm 配布ではないため公式のインストールスクリプトで入れる。~/.local/bin/kiro-cli に置かれる）
# sh の既定ではパイプ先の bash が成功すると curl の失敗が隠れるため、pipefail 付きで実行し、最後に起動を確かめる
# 版は固定しない（上の npm install -g と同じ方針）
RUN bash -o pipefail -c 'curl -fsSL https://cli.kiro.dev/install | bash' && \
    kiro-cli --version

# Playwright ブラウザのインストール（user ユーザーで実行）
RUN npx playwright install

COPY --chown=user:user . .

ENTRYPOINT ["sleep", "infinity"]

# 開発サーバー用ステージ
FROM base AS development

COPY . .

RUN npm run build

EXPOSE 3000
CMD ["npm", "run", "dev"]