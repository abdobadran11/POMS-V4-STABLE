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
