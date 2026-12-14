# vendor/ — checksummed third-party packages kept in the repository

## xlsx-0.20.3.tgz (SheetJS Community Edition)

| | |
|---|---|
| Why vendored | SheetJS stopped publishing to npm after 0.18.5, which has two known flaws (prototype pollution GHSA-4r6h-8v6p-xvw6, ReDoS GHSA-5pgg-2g8v-p4x9). The fixed releases are distributed only from the vendor's own server. A file in the repository means CI, developer machines and the Windows build need NO access to that server. |
| Source | `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` — the URL given by SheetJS's own installation page (`docs.sheetjs.com`, Node.js installation) |
| Downloaded | 2026-12-08, 2,409,319 bytes |
| SHA-256 | `8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8` (`vendor/SHA256SUMS`) |
| npm integrity (pinned in `package-lock.json`) | `sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==` |
| License | Apache-2.0 (`package/LICENSE` inside the archive) — redistribution allowed; listed in `THIRD_PARTY_NOTICES.md` |
| Runtime dependencies | none (0.18.5 pulled in 7 small packages; they disappear from the tree) |
| Install scripts | none (`preinstall` / `install` / `postinstall` absent) |

### What was checked before use (2026-12-08)
- the manifest: name `xlsx`, version 0.20.3, license Apache-2.0, empty `dependencies`, no lifecycle scripts that run on install; 26 archive entries, no absolute or `..` paths;
- the source (`xlsx.js`, `xlsx.mjs`): no network access (`http`, `net`, `fetch`, `XMLHttpRequest`), no `child_process`, `eval`, `new Function`, `process.env`; only `fs` and `stream` are required; the only URLs are XML namespaces;
- the file served by the CDN for `dist/xlsx.full.min.js` is byte-identical to the one inside the archive.
**Not possible:** an independent copy to compare the archive against. SheetJS publishes no checksum, the GitHub mirror has no 0.20.3 tag, and the vendor's git server refuses automated downloads. The assurance is therefore the official source URL plus the review above, then fixed by the checksums here.

### Rules
- Never edit the archive. `node tools/dev/verify-vendor.mjs` (run by the static gate and by `windows/prepare-runtime.sh`) fails if the bytes, `package.json`, `package-lock.json` or the installed version disagree.
- To update: download the new tarball, repeat the checks above, replace the file, `SHA256SUMS`, the `.gitignore` exception, the `package.json` path, then `npm install --ignore-scripts` and re-run the xlsx, import/export and security suites.

## monitor/hpke-1.1.10.js (panva/hpke, HPKE RFC 9180) — POMS Monitor publisher
| | |
|---|---|
| Why vendored | The Monitor envelope (contract `poms.monitor.envelope.v2`) seals one key per device with HPKE. The publisher must use the SAME reviewed library bytes as the consumer app (POMS Monitor), so the exact file is pinned instead of an npm range: nothing is hand-rolled, and a changed byte fails the static gate. |
| Source | `panva/hpke` 1.1.10, single-file ESM bundle, byte-identical to `app/vendor/hpke.js` of the consumer (tested source `7c1e4c2`), no dependencies, no network, no install scripts |
| SHA-256 | `f8a5759aa5bb3bda486a61ba56af904581f908d12b60b5018a936fdda9c46e6d` (`vendor/SHA256SUMS`, also asserted by `tests/e2e/test-monitor-math.mts`) |
| License | MIT (`vendor/monitor/hpke-1.1.10.LICENSE.md`); listed in `THIRD_PARTY_NOTICES.md` |
| Suite used | DHKEM(P-256, HKDF-SHA256) 0x0010 / HKDF-SHA256 0x0001 / AES-256-GCM 0x0002, mode Base — nothing else is reachable from `server/monitor/hpke.ts` |
| Packaging | imported by relative path, so the esbuild server bundle (Windows) inlines it; no runtime lock change |
| Not available | an independent security review of the library (contract D-08 stays a blocker for real data) |

## tiptap/poms-editor-3.35.2.js (TipTap 3.35.2 + ProseMirror) — the print centre's A4 editor
| | |
|---|---|
| Why vendored | The print centre's editor must work with NO network (CDN or registry), under the strict CSP (no `eval`), and be rebuilt identically on any machine. The exact bytes are pinned like SheetJS / hpke: one ESM file in Git, checked by the static gate. TipTap is a thin layer over ProseMirror; together they are about 20 small MIT packages that are not otherwise in the project. |
| What it is | `esbuild` bundle (ESM, not minified, ASCII only) of `vendor/tiptap/build/entry.js`, which re-exports only the symbols the editor uses (`Editor`, `Node`, the formatting / list / table / image / history extensions). Built from the exact versions pinned in `vendor/tiptap/build/package-lock.json` (npm `integrity` hashes) with `esbuild` 0.28.2. Rebuilding gives the same bytes (checked 2026-12-14). |
| SHA-256 | `0b5b2e2ec3126a8bb8bd22cd0d18f1baf24000804274f35c9ce1381710ee9299` (`vendor/SHA256SUMS`), 883,576 bytes (the lazy `A4Editor` chunk of the app is about 425 KB minified / 130 KB gzip together with the editor code) |
| Packages inside | `@tiptap/core`, `@tiptap/pm`, `@tiptap/extension-{bold,document,hard-break,heading,image,italic,list,paragraph,table,text,text-align,text-style,underline}`, `@tiptap/extensions`, `prosemirror-{changeset,commands,dropcursor,gapcursor,history,inputrules,keymap,model,schema-list,state,tables,transform,view}`, `orderedmap`, `rope-sequence`, `w3c-keyname` — all MIT; licence texts in `vendor/tiptap/LICENSES.md`; listed in `THIRD_PARTY_NOTICES.md` |
| Checked | no network access, no `eval` / `new Function` (`verify-vendor.mjs` scans every vendored `.js` on each static gate), no install scripts (the build uses `--ignore-scripts`) |
| Types | `vendor/tiptap/poms-editor-3.35.2.d.ts` (hand-written, only the symbols the editor uses) |
| Not on the server | the server never loads it: documents are validated by `src/lib/printDoc.ts` (a whitelist) and drawn by `server/print/render.ts`, so `windows/runtime` (the server's pinned packages) is unchanged. The Windows build bundles the editor into `dist/` with Vite from this file. |

### Rebuild (to prove the bytes, or to update)
```bash
cd vendor/tiptap/build && npm ci --ignore-scripts && node build.mjs /tmp/poms-editor.js && sha256sum /tmp/poms-editor.js    # must equal vendor/SHA256SUMS
```
To update TipTap: change the versions in `build/package.json`, `npm install --ignore-scripts`, rebuild, repeat the checks above, replace the file name, `SHA256SUMS`, `THIRD_PARTY_NOTICES.md` and the import in `src/components/print/editorExtensions.ts` / `A4Editor.tsx`, then run `bash tools/cloud/gate.sh print`.
