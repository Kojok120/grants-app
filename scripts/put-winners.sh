#!/usr/bin/env bash
# 採択先のデータ (非公開。/api/rank が読む) を R2 のバケット grants-app-private に置く。
#   WINNERS_JSON=/path/to/winners_internal.json scripts/put-winners.sh            手元 (pnpm dev が読む .cloudflare/state) に置く
#   WINNERS_JSON=/path/to/winners_internal.json scripts/put-winners.sh --remote   本番のバケットに置く (Cloudflare の認証と CLOUDFLARE_ACCOUNT_ID が要る)
# 元のファイルは非公開で、このリポには入れない。形は worker/lib/rank.ts の WinnersFileSchema
set -euo pipefail

src="${WINNERS_JSON:-}"
if [[ -z "$src" ]]; then
	echo "採択先のファイルの場所を WINNERS_JSON で渡してください (例: WINNERS_JSON=/path/to/winners_internal.json scripts/put-winners.sh)" >&2
	exit 1
fi
# リポの直下へ移る前に、打った場所から見たパスを絶対パスにする
[[ "$src" == /* ]] || src="$PWD/$src"
cd "$(dirname "$0")/.."
if [[ ! -f "$src" ]]; then
	echo "見つからない: $src (WINNERS_JSON の場所を確かめてください)" >&2
	exit 1
fi

where=(--local)
if [[ "${1:-}" == "--remote" ]]; then
	# アカウントが未設定のまま、別のアカウントに置かないようにする
	node --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/check-publish.ts --account
	where=()
fi

CF_SEND_TELEMETRY=false npx cf r2 objects put winners_internal.json \
	--bucket-name grants-app-private \
	--file "$src" \
	--content-type application/json \
	${where[@]+"${where[@]}"}
