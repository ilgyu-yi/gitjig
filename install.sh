#!/bin/bash
# Source-checkout entry. Reuse the Node installer; host prerequisites are opt-in.
set -eu
unset BASH_ENV ENV
# Preparation changes only this child environment, not the invoking shell.
export GITJIG_INSTALL_INVOKING_PATH="$PATH"
install_language=${LC_ALL:-${LC_MESSAGES:-${LANG:-en}}}
case "$install_language" in [kK][oO]|[kK][oO][_.@-]*) install_korean=1 ;; *) install_korean=0 ;; esac
copy() { if [ "$install_korean" -eq 1 ]; then printf '%s' "$2"; else printf '%s' "$1"; fi; }
source_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
setup_runtime=0
validate_args() {
    local seen_prefix=0 seen_migration=0
    while [ "$#" -gt 0 ]; do
        case "$1" in
            --help) printf '%s\n' 'Usage: bash install.sh [--prefix ABSOLUTE_PATH] [--setup-runtime] [--migrate-legacy]' 'Uses existing compatible Node/npm. In a terminal, missing prerequisites can be installed with Homebrew after review. Existing Docker/Linux installations remain supported.'; exit 0 ;;
            --prefix) [ "$seen_prefix" -eq 0 ] || { echo 'Duplicate --prefix' >&2; exit 1; }; seen_prefix=1; [ "$#" -ge 2 ] && [[ "$2" = /* ]] || { echo '--prefix needs an absolute path' >&2; exit 1; }; shift 2 ;;
            --migrate-legacy) [ "$seen_migration" -eq 0 ] || { echo 'Duplicate --migrate-legacy' >&2; exit 1; }; seen_migration=1; shift ;;
            --setup-runtime) [ "$setup_runtime" -eq 0 ] || { echo 'Duplicate --setup-runtime' >&2; exit 1; }; setup_runtime=1; shift ;;
            *) echo "Unknown installation option: $1" >&2; exit 1 ;;
        esac
    done
}
validate_args "$@"
scratch=''
trap '[ -z "$scratch" ] || rm -rf -- "$scratch"' EXIT
trap 'printf "%s\n" "$(copy "Installation interrupted. Host packages may remain; rerun this entry to continue." "설치가 중단됐습니다. 호스트 패키지가 남아 있을 수 있습니다. 계속하려면 다시 실행하세요.")" >&2; exit 130' INT
trap 'printf "%s\n" "$(copy "Installation interrupted. Host packages may remain; rerun this entry to continue." "설치가 중단됐습니다. 호스트 패키지가 남아 있을 수 있습니다. 계속하려면 다시 실행하세요.")" >&2; exit 143' TERM
confirm() {
    [ -t 0 ] && [ -t 1 ] || return 1
    local answer default_yes=${2-y}
    while true; do
        if [ "$default_yes" = y ]; then
            printf '%s%s' "$1" "$(copy ' [Y/n]: ' ' [예/아니요, 기본: 예]: ')"
        else
            printf '%s%s' "$1" "$(copy ' [y/N]: ' ' [예/아니요, 기본: 아니요]: ')"
        fi
        IFS= read -r answer || return 1
        case "$answer" in
            '') [ "$default_yes" = y ]; return $? ;;
            y|Y|yes|YES|Yes) return 0 ;;
            n|N|no|NO|No) return 1 ;;
            예|네) if [ "$install_korean" -eq 1 ]; then return 0; fi ;;
            아니오|아니요) if [ "$install_korean" -eq 1 ]; then return 1; fi ;;
        esac
        printf '%s\n' "$(copy 'Please answer yes or no.' '예 또는 아니요로 답하세요.')"
    done
}
find_brew() {
    brew_bin=$(command -v brew || true)
    if [ -z "$brew_bin" ]; then
        for candidate in /opt/homebrew/bin/brew /usr/local/bin/brew /home/linuxbrew/.linuxbrew/bin/brew; do
            if [ -x "$candidate" ]; then brew_bin=$candidate; break; fi
        done
    fi
    [ -n "$brew_bin" ] && [ -x "$brew_bin" ]
}
retry_prerequisite() {
    printf '%s\n' "$(copy 'The prerequisite step stopped. Partial host effects may remain; no rollback is claimed.' '필수 도구 준비가 중단됐습니다. 일부 변경이 남을 수 있으며 되돌렸다고 보장하지 않습니다.')" >&2
    confirm "$(copy 'Retry this prerequisite step with a fresh review, or finish?' '필수 도구 준비를 다시 검토하고 재시도할까요? 아니요를 선택하면 마칩니다.')" n
}
ensure_brew() {
    if find_brew; then return; fi
    while true; do
        printf '%s\n' "$(copy 'Prepare Homebrew. A previous attempt may have left partial files; its official installer may request administrator access in this terminal.' 'Homebrew를 준비합니다. 이전 시도의 파일이 남아 있을 수 있습니다. 공식 설치기가 이 터미널에서 관리자 권한을 요청할 수 있습니다.')"
        printf '%s\n' "$(copy 'This changes shared host tools. Cancelling does not uninstall packages or undo host changes.' '공유 호스트 도구가 변경됩니다. 취소해도 설치한 패키지나 호스트 변경을 되돌리지는 않습니다.')"
        local revision=85d1a3fc80d8a63932f632aca8f787de11d14a64
        local expected=5f333bbe53bc490e51e7ccb1df8779b3dd6ee73a1a7379efda216edb08ccb148
        local url="https://raw.githubusercontent.com/Homebrew/install/$revision/install.sh"
        printf '%s %s\nSHA256: %s\n' "$(copy 'Source:' '출처:')" "$url" "$expected"
        confirm "$(copy 'Download, verify and run this Homebrew installer?' '이 Homebrew 설치기를 다운로드하고 검증한 뒤 실행할까요?')" || return 1
        command -v curl >/dev/null || { printf '%s\n' "$(copy 'curl is required to download Homebrew. Existing Node/npm can still use node install.mjs.' 'Homebrew 다운로드에는 curl이 필요합니다. Node/npm이 있으면 node install.mjs를 사용할 수 있습니다.')" >&2; return 1; }
        if [ -n "$scratch" ]; then rm -rf -- "$scratch"; scratch=''; fi
        scratch=$(mktemp -d /tmp/gitjig-bootstrap.XXXXXX) || return 1
        printf '%s\n' "$(copy 'Downloading Homebrew installer…' 'Homebrew 설치기 다운로드 중…')"
        if ! curl --proto '=https' --tlsv1.2 --fail --location --connect-timeout 20 --max-time 120 --output "$scratch/install.sh" "$url"; then
            if retry_prerequisite; then continue; else return 1; fi
        fi
        local observed
        if command -v shasum >/dev/null; then observed=$(shasum -a 256 "$scratch/install.sh") || return 1;
        elif command -v sha256sum >/dev/null; then observed=$(sha256sum "$scratch/install.sh") || return 1;
        else printf '%s\n' "$(copy 'A SHA256 checker (shasum or sha256sum) is required; downloaded code was not run.' 'SHA256 검사기(shasum 또는 sha256sum)가 필요합니다. 다운로드한 코드는 실행하지 않았습니다.')" >&2; return 1; fi
        if [ "${observed%% *}" != "$expected" ]; then
            printf '%s\n' "$(copy 'Homebrew installer checksum mismatch; downloaded code was not run.' 'Homebrew 설치기 체크섬이 일치하지 않습니다. 다운로드한 코드는 실행하지 않았습니다.')" >&2
            if retry_prerequisite; then continue; else return 1; fi
        fi
        local began=$SECONDS
        if ! env -u NONINTERACTIVE -u INTERACTIVE -u CI /bin/bash "$scratch/install.sh"; then
            printf '%s\n' "$(copy 'Homebrew installation did not complete. Partial host changes may remain; inspect its output and rerun to continue.' 'Homebrew 설치가 완료되지 않았습니다. 일부 호스트 변경이 남을 수 있습니다. 출력을 확인하고 다시 실행하세요.')" >&2
            if retry_prerequisite; then continue; else return 1; fi
        fi
        printf '%s\n' "$(copy "Homebrew installation finished · $((SECONDS-began))s" "Homebrew 설치 완료 · $((SECONDS-began))초")"
        if find_brew; then return; fi
        printf '%s\n' "$(copy 'Homebrew did not create a usable command. Inspect its output.' '사용할 수 있는 Homebrew 명령이 준비되지 않았습니다. 출력을 확인하세요.')" >&2
        if ! retry_prerequisite; then return 1; fi
    done
}
compatible_node() {
    node_bin=$(command -v node || true)
    [ -n "$node_bin" ] && [ -x "$node_bin" ] || return 1
    "$node_bin" -e 'const v=process.versions.node.split(".").map(Number);process.exit(v[0]>22||v[0]===22&&(v[1]>19||v[1]===19&&v[2]>=0)?0:1)' || return 1
    command -v npm >/dev/null
}
if ! compatible_node; then
    printf '%s\n' "$(copy 'Gitjig needs Node >=22.19.0 and npm. Existing Node installations will not be overwritten.' 'gitjig에는 Node >=22.19.0과 npm이 필요합니다. 기존 Node 설치를 덮어쓰지 않습니다.')"
    confirm "$(copy 'Prepare Node/npm with the Homebrew node@24 package?' 'Homebrew node@24 패키지로 Node/npm을 준비할까요?')" || { printf '%s\n' "$(copy 'No application installation started. Install compatible Node/npm or rerun this entry in a terminal.' '애플리케이션 설치를 시작하지 않았습니다. 호환되는 Node/npm을 설치하거나 터미널에서 다시 실행하세요.')" >&2; exit 1; }
    ensure_brew || exit 1
    began=$SECONDS
    while ! "$brew_bin" install node@24; do
        if ! retry_prerequisite; then exit 1; fi
    done
    node_prefix=$("$brew_bin" --prefix node@24)
    case "$node_prefix" in /*) ;; *) echo 'Homebrew returned a non-absolute Node prefix' >&2; exit 1 ;; esac
    export PATH="$node_prefix/bin:$PATH"
    compatible_node || { printf '%s\n' "$(copy 'Node/npm preparation did not produce compatible tools; inspect Homebrew output.' '준비한 Node/npm이 호환되지 않습니다. Homebrew 출력을 확인하세요.')" >&2; exit 1; }
    printf '%s\n' "$(copy "Node/npm prepared · $((SECONDS-began))s" "Node/npm 준비 완료 · $((SECONDS-began))초")"
    printf '%s\n' "$(copy "This terminal will use $node_bin. Future terminals still need this Node bin directory on PATH: $node_prefix/bin" "이 터미널에서 사용할 Node: $node_bin. 새 터미널의 PATH에는 이 Node 경로가 필요합니다: $node_prefix/bin")"
fi
export PATH="$(dirname -- "$node_bin"):$PATH"
# Offer prerequisite provisioning while the original terminal owns password input.
# App runtime setup stays model-free and never captures administrator passwords.
if [ "$setup_runtime" -eq 1 ] && ! command -v docker >/dev/null && ! find_brew; then
    if confirm "$(copy 'No Docker client found. Prepare Homebrew for optional Colima runtime setup?' 'Docker 클라이언트를 찾지 못했습니다. 선택적 Colima 실행 환경 설정을 위해 Homebrew를 준비할까요?')"; then ensure_brew || exit 1; fi
fi
if find_brew; then export PATH="$(dirname -- "$brew_bin"):$PATH"; fi
printf '%s\n' "$(copy "Starting gitjig installer with $node_bin" "gitjig 설치기를 시작합니다 · Node: $node_bin")"
if [ -n "$scratch" ]; then rm -rf -- "$scratch"; scratch=''; fi
exec "$node_bin" "$source_dir/install.mjs" "$@"
