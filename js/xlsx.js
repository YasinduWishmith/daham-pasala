// Loads spreadsheet libraries on first use (they are large, so not part of the app shell).
//  - SheetJS: reads any .xlsx / .xls / .csv file and writes simple workbooks.
//  - ExcelJS: writes the student template with drop-down lists, date checks, notes and colours.
const loaded = {};
const loading = {};

function loadScript(url, globalName) {
  if (loaded[url]) return Promise.resolve(loaded[url]);
  if (loading[url]) return loading[url];
  loading[url] = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = url;
    s.onload = () => { loaded[url] = window[globalName]; resolve(loaded[url]); };
    s.onerror = () => { delete loading[url]; s.remove(); reject(new Error('xlsx load failed')); };
    document.head.appendChild(s);
  });
  return loading[url];
}

const SHEETJS = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
const EXCELJS = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';

export const loadXlsx = () => loadScript(SHEETJS, 'XLSX');
export const xlsxLoaded = () => loaded[SHEETJS] || null;
export const loadExcelJs = () => loadScript(EXCELJS, 'ExcelJS');
