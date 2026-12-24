# SheetJS CE Edge Function bundle

- Library: SheetJS Community Edition 0.20.3
- Source asset: `academic-performance/vendor/xlsx.full.min.js` from this repository.
- Distribution origin: `https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js`
- License: Apache License 2.0 (see `LICENSE`).
- The only packaging change is an ESM export for the existing `XLSX` object and its bundled codepage table. The parser uses this local build so Supabase can bundle the Edge Function without fetching a CDN during deployment.
- The full build retains the codepage tables used for legacy Excel files and Arabic text.
