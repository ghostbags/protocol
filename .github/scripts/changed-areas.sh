#!/usr/bin/env bash
set -euo pipefail

check=false
typescript=false
contracts=false
slither=false
chain=false

while IFS= read -r file; do
  [ -z "$file" ] && continue
  case "$file" in
    .github/workflows/ci.yml | .github/scripts/*)
      check=true typescript=true contracts=true slither=true chain=true
      continue
      ;;
  esac
  case "$file" in
    *.sol) ;;
    *) check=true ;;
  esac
  case "$file" in
    *.md) continue ;;
  esac
  case "$file" in
    packages/* | sdks/* | tools/* | vectors/* | lib/* | package.json | pnpm-lock.yaml | \
      pnpm-workspace.yaml | vite.config.ts | tsconfig*.json | .node-version | \
      comments-baseline.json | contracts/deployments/* | contracts/config/*)
      typescript=true chain=true
      ;;
  esac
  case "$file" in
    contracts/* | vectors/*) contracts=true ;;
  esac
  case "$file" in
    contracts/src/* | contracts/script/* | contracts/foundry.toml | contracts/remappings.txt | \
      contracts/soldeer.lock | contracts/config/*)
      slither=true chain=true
      ;;
  esac
  case "$file" in
    contracts/test/utils/*) chain=true ;;
  esac
done

printf 'check=%s\ntypescript=%s\ncontracts=%s\nslither=%s\nchain=%s\n' \
  "$check" "$typescript" "$contracts" "$slither" "$chain"
