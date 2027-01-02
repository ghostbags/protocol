#!/usr/bin/env bash

set -euo pipefail

if [[ -t 1 ]] && command -v tput >/dev/null 2>&1 && [[ "$(tput colors 2>/dev/null || echo 0)" -ge 8 ]]; then
  BOLD=$(tput bold || true); DIM=$(tput dim || printf '\033[2m'); RESET=$(tput sgr0 || true)
  BLUE=$(tput setaf 4 || true); GREEN=$(tput setaf 2 || true); YELLOW=$(tput setaf 3 || true)
else
  BOLD=""; DIM=""; RESET=""; BLUE=""; GREEN=""; YELLOW=""
fi

TOTAL_STAGES=0

_STAGE_INDEX=0
ENV_FILE="${ENV_FILE:-.env}"
WRITTEN_ENV=()
WRITTEN_SECRET=()
SKIPPED=()

_clear() {
  [[ -t 1 ]] || return 0
  if command -v tput >/dev/null 2>&1 && tput clear 2>/dev/null; then return 0; fi
  printf '\033[2J\033[3J\033[H'
}

banner() {
  _clear
  printf '\n%s%s  %s%s\n' "$BOLD" "$BLUE" "$1" "$RESET"
  printf '%s  %s stages%s\n\n' "$DIM" "$TOTAL_STAGES" "$RESET"
  printf '%s  You drive the browser; this wizard tells you exactly what to do and\n' "$DIM"
  printf '  captures the values you copy back. Stop any time with Ctrl-C and re-run\n'
  printf '  later, since it remembers values already saved.%s\n' "$RESET"
  pause "Ready to start?"
}

stage() {
  _clear
  _STAGE_INDEX=$((_STAGE_INDEX + 1))
  printf '\n%s%s▸ Stage %s/%s · %s%s\n' \
    "$BOLD" "$BLUE" "$_STAGE_INDEX" "$TOTAL_STAGES" "$1" "$RESET"
}

say()  { printf '  %s\n' "$1"; }
step() { printf '  %s•%s %s\n' "$BLUE" "$RESET" "$1"; }
note() { printf '  %s%s%s\n' "$DIM" "$1" "$RESET"; }
warn() { printf '  %s⚠ %s%s\n' "$YELLOW" "$1" "$RESET"; }

open_url() {
  local url="$1"
  printf '  %s↗ opening%s %s\n' "$GREEN" "$RESET" "$url"
  { if   command -v wslview     >/dev/null 2>&1; then wslview "$url"
    elif command -v explorer.exe >/dev/null 2>&1; then explorer.exe "$url"
    elif command -v xdg-open    >/dev/null 2>&1; then xdg-open "$url"
    elif command -v open        >/dev/null 2>&1; then open "$url"
    else false; fi
  } >/dev/null 2>&1 || warn "couldn't open a browser, so visit it manually: $url"
}

pause() {
  printf '  %s%s%s ' "$DIM" "${1:-Press Enter to continue}" "$RESET"
  read -r _ || true
}

confirm() {
  local reply=""
  printf '  %s? %s [y/N] ' "$YELLOW" "$1"
  read -r reply || true
  [[ "$reply" =~ ^[Yy] ]]
}

_existing() {
  [[ -f "$ENV_FILE" ]] || return 1
  local line value sq="'\\''"; line=$(grep -E "^${1}=" "$ENV_FILE" | tail -n1) || return 1
  value="${line#*=}"
  if [[ "$value" == \'*\' ]]; then value="${value:1:${#value}-2}"; value="${value//"$sq"/\'}"
  elif [[ "$value" == \"*\" ]]; then
    value="${value:1:${#value}-2}"
    [[ "$value" == *[\\\$\"]* ]] && return 2
  fi
  printf '%s' "$value"
}

ask() {
  local key="$1" prompt="$2" current input s=$'\001' e=$'\002' p rc=0 existing_rc=0
  current=$(_existing "$key") || existing_rc=$?
  p="  $s$BOLD$e$prompt$s$RESET$e "
  [[ -n "$current" ]] && p+="$s$DIM$e[Enter keeps current]$s$RESET$e "
  while :; do
    input=""
    read -e -r -p "$p" input || rc=1
    (( existing_rc == 2 && !rc )) && [[ -z "$input" ]] || break
    warn "couldn't read the saved $key in $ENV_FILE, so enter it again"
  done
  if (( rc )) && [[ -z "$input" ]]; then return 1; fi
  [[ -z "$input" && -n "$current" ]] && input="$current"
  printf -v "$key" '%s' "$input"
}

ask_secret() {
  local key="$1" prompt="$2" current input rc=0 existing_rc=0
  current=$(_existing "$key") || existing_rc=$?
  while :; do
    if [[ -n "$current" ]]; then
      printf '  %s%s%s %s[Enter keeps current]%s ' "$BOLD" "$prompt" "$RESET" "$DIM" "$RESET"
    else
      printf '  %s%s%s ' "$BOLD" "$prompt" "$RESET"
    fi
    input=""
    read -rs input || rc=1
    printf '\n'
    (( existing_rc == 2 && !rc )) && [[ -z "$input" ]] || break
    warn "couldn't read the saved $key in $ENV_FILE, so enter it again"
  done
  if (( rc )) && [[ -z "$input" ]]; then return 1; fi
  [[ -z "$input" && -n "$current" ]] && input="$current"
  printf -v "$key" '%s' "$input"
}

write_env() {
  local key="$1" value="$2" tmp sq="'\\''"
  [[ -e "$ENV_FILE" ]] || (umask 077 && : > "$ENV_FILE")
  tmp=$(mktemp)
  grep -vE "^${key}=" "$ENV_FILE" > "$tmp" || true
  printf "%s='%s'\n" "$key" "${value//\'/$sq}" >> "$tmp"
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
  printf -v "$key" '%s' "$value"
  WRITTEN_ENV+=("$key")
  printf '  %s✓ wrote%s %s → %s\n' "$GREEN" "$RESET" "$key" "$ENV_FILE"
}

set_secret() {
  local name="$1" value="$2"
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    if printf '%s' "$value" | gh secret set "$name" >/dev/null 2>&1; then
      WRITTEN_SECRET+=("$name")
      printf '  %s✓ set%s GitHub secret %s\n' "$GREEN" "$RESET" "$name"
      return
    fi
  fi
  SKIPPED+=("GitHub secret $name (set it manually: gh secret set $name)")
  warn "skipped GitHub secret $name: gh not ready; set it later"
}

set_var() {
  local name="$1" value="$2"
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    if gh variable set "$name" --body "$value" >/dev/null 2>&1; then
      printf '  %s✓ set%s GitHub variable %s\n' "$GREEN" "$RESET" "$name"
      return
    fi
  fi
  SKIPPED+=("GitHub variable $name")
  warn "skipped GitHub variable $name, gh not ready; set it later"
}

finish() {
  _clear
  printf '\n%s%s  ✓ Setup complete%s\n' "$BOLD" "$GREEN" "$RESET"
  (( ${#WRITTEN_ENV[@]} ))    && note "wrote ${#WRITTEN_ENV[@]} value(s) to $ENV_FILE: ${WRITTEN_ENV[*]}"
  (( ${#WRITTEN_SECRET[@]} )) && note "set ${#WRITTEN_SECRET[@]} GitHub secret(s): ${WRITTEN_SECRET[*]}"
  if (( ${#SKIPPED[@]} )); then
    printf '\n'; warn "still to do by hand:"
    for s in "${SKIPPED[@]}"; do note "  - $s"; done
  fi
  printf '\n'
}

run_wizard() {

TOTAL_STAGES=7

REPO_ROOT=$(git rev-parse --show-toplevel)
SDK_DIR="$REPO_ROOT/sdks/ts"
PACKAGE="@ghostbags/sdk"
VERSION=$(node -p "require('$SDK_DIR/package.json').version")
LICENSE_FIELD=$(node -p "require('$SDK_DIR/package.json').license ?? ''")
TAG="sdk-v$VERSION"
cd "$REPO_ROOT"

banner "Publish $PACKAGE $VERSION to npm"

stage "Check the checkout"
say "You publish only from an up-to-date, clean main branch."
git fetch --quiet origin main
BRANCH=$(git rev-parse --abbrev-ref HEAD)
if [[ "$BRANCH" != "main" ]]; then
  warn "You are on the branch '$BRANCH'. Run 'git switch main' and start again."
  exit 1
fi
if [[ -n "$(git status --porcelain)" ]]; then
  warn "The working tree has changes. Commit or stash them and start again."
  exit 1
fi
if [[ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]]; then
  warn "main is not the same as origin/main. Run 'git pull --ff-only' and start again."
  exit 1
fi
say "main is clean and the same as origin/main ($(git rev-parse --short HEAD))."
pause

stage "Check the version and the license"
if npm view "$PACKAGE@$VERSION" version >/dev/null 2>&1; then
  warn "$PACKAGE@$VERSION is already on npm. npm does not accept the same version 2 times."
  say "Change \"version\" in sdks/ts/package.json in a pull request (for example to the next 0.0.x), merge it, and start again."
  exit 1
fi
say "$PACKAGE@$VERSION is not on npm yet."
if [[ -z "$LICENSE_FIELD" ]]; then
  warn "sdks/ts/package.json has no \"license\" field, because the repository has no license yet."
  note "Without a license, npm shows the package with no license, and users get no rights to use it."
  confirm "Do the maintainers agree to publish without a license?" || exit 1
else
  say "License: $LICENSE_FIELD"
  pause
fi

stage "Run the checks"
say "The wizard installs the locked dependencies and runs every TypeScript check."
say "The last check packs the tarball, installs it in a new project and imports it in Node.js, TypeScript and a browser bundle."
vp install --frozen-lockfile
vp check
vp run -r test
vp run @ghostbags/sdk#test:package
say "All checks passed."
pause

stage "Sign in to npm"
if ! NPM_USER=$(npm whoami 2>/dev/null); then
  say "You are not signed in to npm."
  step "Run 'npm login' in another terminal, and finish the sign-in in the browser."
  pause "Press Enter when 'npm whoami' shows your user name"
  NPM_USER=$(npm whoami)
fi
say "Signed in to npm as $NPM_USER."
if ROLE=$(npm org ls ghostbags "$NPM_USER" --json 2>/dev/null) && [[ "$ROLE" == *"$NPM_USER"* ]]; then
  say "You are a member of the ghostbags npm organization: $ROLE"
else
  warn "The wizard cannot find you in the ghostbags npm organization."
  note "Only a member of the organization can publish packages with the @ghostbags scope."
  open_url "https://www.npmjs.com/org/ghostbags"
  step "If the organization does not exist, an owner makes it at https://www.npmjs.com/org/create with the name 'ghostbags'."
  step "An owner adds you to the organization on the Members tab, with the role 'developer' or higher."
  confirm "Are you a member of the ghostbags organization now?" || exit 1
fi
pause

stage "Dry run"
say "pnpm packs the package as npm gets it, but does not send it."
note "Use 'vp pm publish', not 'npm publish': only pnpm changes the catalog: versions into exact versions."
(cd "$SDK_DIR" && vp pm publish --dry-run)
step "Check the list: it must have package.json, README.md and the dist/ files only."
confirm "Is the tarball correct?" || exit 1

stage "Publish"
warn "You cannot undo a publish. npm never accepts $PACKAGE@$VERSION again, even after an unpublish."
confirm "Publish $PACKAGE@$VERSION to npm now?" || exit 1
note "If your npm account uses two-factor authentication, pnpm asks for a one-time password."
(cd "$SDK_DIR" && vp pm publish --access public)
PUBLISHED=$(npm view "$PACKAGE@$VERSION" version 2>/dev/null || true)
if [[ "$PUBLISHED" == "$VERSION" ]]; then
  say "npm has $PACKAGE@$VERSION."
else
  warn "npm does not show $PACKAGE@$VERSION yet. Wait 1 minute and run: npm view $PACKAGE@$VERSION"
  SKIPPED+=("check that npm shows $PACKAGE@$VERSION")
fi
open_url "https://www.npmjs.com/package/$PACKAGE/v/$VERSION"
pause

stage "Tag the release"
say "A git tag marks the commit that you published."
if confirm "Make and push the tag $TAG?"; then
  git tag -a "$TAG" -m "$PACKAGE $VERSION"
  git push origin "$TAG"
  say "Pushed the tag $TAG."
else
  SKIPPED+=("tag the release: git tag -a $TAG -m \"$PACKAGE $VERSION\" && git push origin $TAG")
fi

finish
}

run_wizard "$@"; exit
