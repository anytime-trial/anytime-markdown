#!/usr/bin/env bash
# 共通ライブラリを npm へ公開する一連の手順を、対話端末で順に実行する。
#
# 使い方: npm run lib:release
#   1. 配布物を作る（lib:pack）
#   2. 配布物を確かめる（lib:verify）
#   3. 公開する版と飛ばす版を表示する（lib:publish。公開しない）
#   4. 人が「yes」と答えたら、2FA のワンタイムコードを受け取って公開する
#
# Why not: Claude Code の `!` や CI からは実行しない。公開には 2FA の確認が要り、対話端末が無いと
# npm が入力を待てずに失敗する。取り消せない操作なので、人が端末で内容を見てから進める。
# Why not: 2FA を省略できるアクセストークンは使わない。漏れると誰でも公開できるためである。
#
# 途中で止まっても、やり直せば公開済みの版を飛ばして続きから公開する。

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

log() { printf '[lib-release] %s\n' "$*"; }
die() { printf '[lib-release] 失敗: %s\n' "$*" >&2; exit 1; }

[[ -t 0 && -t 1 ]] || die '対話端末で実行する（2FA の確認を入力できないため）'

# 未ログインのまま進むと、配布物を作り終えてから公開で初めて失敗する。先に確かめる。
user="$(npm whoami 2>/dev/null)" || die 'npm に未ログイン。npm login を実行する'
log "npm のユーザー: ${user}"

npm run --silent lib:pack
npm run --silent lib:verify
# 前提を満たさなければ、ここで失敗して止まる（set -e）。
npm run --silent lib:publish

read -r -p '[lib-release] 上の「公開する」の版を npm へ公開しますか？ 公開した版は取り下げられません (yes/no): ' answer
[[ "${answer}" == 'yes' ]] || die '公開を取りやめた'

# ワンタイムコードは 30 秒ほどで切れる。10 本の途中で切れたら、新しいコードで続きから公開する。
while true; do
  read -r -s -p '[lib-release] 2FA のワンタイムコード（6 桁）。ブラウザで確認する場合は空のまま Enter: ' otp
  printf '\n'
  [[ -z "${otp}" || "${otp}" =~ ^[0-9]{6}$ ]] || { log 'コードは 6 桁の数字で入力する'; continue; }
  if [[ -n "${otp}" ]]; then
    # 引数でなく環境変数で渡す。引数はプロセス一覧に出る。
    if npm_config_otp="${otp}" npm run --silent lib:publish -- --publish; then break; fi
  elif npm run --silent lib:publish -- --publish; then
    break
  fi
  read -r -p '[lib-release] 公開が途中で止まった。続きから再試行しますか？ (yes/no): ' retry
  [[ "${retry}" == 'yes' ]] || die '公開が途中で止まった。やり直すと、公開済みの版を飛ばして続きから公開する'
done

log '公開した。レジストリへの反映には数分かかることがある'
