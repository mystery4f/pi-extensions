# pi-extensions

Pi coding-agent extensions maintained in this repo, one extension per module under `src/extensions/`.

## Agent skills

### Issue tracker

Issues live as GitHub issues in `mystery4f/pi-extensions`, driven through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: one `GLOSSARY.md` plus `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Testing

- Type check: `npx tsc --noEmit` — exit 0 is the gate.
- Unit tests: `npx tsx --test "src/extensions/__tests__/*.test.ts"` — the global `tsx` works; `node --import tsx` fails with `ERR_MODULE_NOT_FOUND`.
- `tool-manager-picker.test.ts` and `tool-registry.test.ts` fail against the stale pi package in `C:\Users\Administrator\node_modules` (`MCP_TYPESCRIPT_PREAMBLE` missing); they are not regressions. Commit with `--no-verify` because the husky devDependencies are absent.
