#!/usr/bin/env bash
# 共通ライブラリを npm へ公開する一連の手順を、対話端末で順に実行する。
#
# 使い方: npm run lib:release
#   1. 配布物を作る
#   2. 配布物を確かめる
#   3. 公開する版を表示し、人の承認と 2FA のワンタイムコードを受け取って公開する
#
# 承認とコードの受け取りは publish-libs.mjs が行う。本スクリプトは 3 つを順に呼ぶだけである。
# 途中で止まっても、やり直せば公開済みの版を飛ばして続きから公開する。
#
# Why not: `npm run` を挟まずに node で直接呼ぶ。`npm run --silent` は loglevel を子プロセスへ
# 引き継ぎ、npm publish の失敗理由が表示されなくなる。

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

# 作成と検証には 1 分ほどかかる。公開できない端末なら、その前に止める。
[[ -t 0 && -t 1 ]] || { printf '[lib-release] 失敗: 対話端末で実行する（承認と 2FA の確認を入力できないため）\n' >&2; exit 1; }

node build-libs.mjs
node verify-tarballs.mjs
node publish-libs.mjs --publish
