# dante-recomp-supplement

Supplementary Recomp catalog for Dante Launcher: PC builds listed on
[recomplauncher.com](https://recomplauncher.com) that are missing from the
public `pc-catalog.json` export (e.g. Longshot, Hookshot, Rekarina,
Triforce — several live on self-hosted Forgejo instances, not GitHub).

`tools/scrape-supplement.mjs` runs every 6 hours via GitHub Actions,
scrapes the missing `/game/<slug>` pages and writes `supplement.json` in
the same field shape as `pc-catalog.json` apps. Dante Launcher fetches it
from the raw URL below and merges it add-only over the public catalog:

```
https://raw.githubusercontent.com/eisora08/dante-recomp-supplement/main/supplement.json
```

Builds on self-hosted forges use the 3-segment repo ref
`<host>/<owner>/<repo>` (e.g. `git.magicbean.dev/MagicBeanDev/Longshot`),
which Dante resolves through the forge's `/api/v1/repos/...` releases API.

Catalog data only — no game files. Every game needs your own legally
owned copy.
