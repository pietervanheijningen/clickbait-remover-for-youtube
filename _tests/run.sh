#!/usr/bin/env bash
# Runs the E2E suites in Docker: one container per suite, all in parallel.
#
#   ./run.sh                          # all suites
#   ./run.sh chrome firefox-mobile    # some suites
#   ./run.sh chrome -g "thumbnails"   # extra args go to `playwright test`
#   ./run.sh report                   # serve the merged HTML report on http://localhost:9323
#
# Env: WORKERS (parallel browsers per suite, default 3), RETRIES (default 1),
#      LOGIN_EVERYWHERE=1 (use auth/cookies.txt on every page, not just login-only ones),
#      FIREFOX_MANIFEST (manifest file used for Firefox, default firefox_manifest.json),
#      IMAGE / NAME_PREFIX (Docker image and container names).
set -uo pipefail

cd "$(dirname "$0")"
TESTS_DIR="$PWD"
REPO_DIR="$(cd .. && pwd)"
IMAGE="${IMAGE:-clickbait-remover-e2e}"
NAME_PREFIX="${NAME_PREFIX:-cbr-e2e}"
ALL_SUITES=(chrome firefox chrome-mobile firefox-mobile)

docker_run() {
    local auth=()
    [ -d "$TESTS_DIR/auth" ] && auth=(-v "$TESTS_DIR/auth:/tests/auth:ro")
    docker run --rm --init --ipc=host \
        --user "$(id -u):$(id -g)" \
        -e EXTENSION_DIR=/ext \
        -e WORKERS="${WORKERS:-3}" -e RETRIES="${RETRIES:-1}" \
        -e LOGIN_EVERYWHERE="${LOGIN_EVERYWHERE:-}" -e FIREFOX_MANIFEST="${FIREFOX_MANIFEST:-firefox_manifest.json}" \
        -v "$REPO_DIR:/ext:ro" \
        -v "$TESTS_DIR/results:/tests/results" \
        "${auth[@]}" \
        "$@"
}

if [ "${1:-}" = "report" ]; then
    echo "Serving report on http://localhost:9323 (Ctrl-C to stop)"
    exec docker run --rm --init -p 9323:9323 -v "$TESTS_DIR/results:/tests/results:ro" \
        --entrypoint npx "$IMAGE" playwright show-report results/report --host 0.0.0.0 --port 9323
fi

suites=()
args=()
for a in "$@"; do
    if [[ " ${ALL_SUITES[*]} " == *" $a "* ]]; then suites+=("$a"); else args+=("$a"); fi
done
[ ${#suites[@]} -eq 0 ] && suites=("${ALL_SUITES[@]}")

echo "Building test image..."
docker build -q -t "$IMAGE" . >/dev/null || exit 1

rm -rf results
mkdir -p results

cleanup() {
    for s in "${suites[@]}"; do docker rm -f "$NAME_PREFIX-$s" >/dev/null 2>&1; done
    exit 130
}
trap cleanup INT TERM

echo "Running suites in parallel: ${suites[*]} (${WORKERS:-3} workers each)"
for s in "${suites[@]}"; do
    (
        docker_run --name "$NAME_PREFIX-$s" -e SUITE="$s" "$IMAGE" --project="$s" "${args[@]+"${args[@]}"}" 2>&1 \
            | tee "results/$s.log" \
            | awk -v p="[$s] " '{ print p $0; fflush() }'
        echo "${PIPESTATUS[0]}" > "results/$s.exit"
    ) &
done
wait

echo
echo "Merging reports..."
docker_run -e PLAYWRIGHT_HTML_OUTPUT_DIR=results/report -e PLAYWRIGHT_HTML_OPEN=never \
    --entrypoint npx "$IMAGE" playwright merge-reports --reporter html results/blob >/dev/null 2>&1 \
    || echo "(could not merge reports)"

echo
echo "================ Summary ================"
status=0
for s in "${suites[@]}"; do
    code=$(cat "results/$s.exit" 2>/dev/null || echo "?")
    counts=$(grep -E '^\s+[0-9]+ (passed|failed|flaky|skipped|did not run)' "results/$s.log" | awk '{$1=$1};1' | paste -sd ',' - | sed 's/,/, /g')
    printf '%-16s %s  %s\n' "$s" "$([ "$code" = 0 ] && echo PASS || echo FAIL)" "$counts"
    [ "$code" = 0 ] || status=1
done
echo "Logs:   _tests/results/<suite>.log"
echo "Report: ./run.sh report   (or open _tests/results/report/index.html)"
exit $status
