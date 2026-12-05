// Loads SheetJS (reading/writing .xlsx in the browser) on first use.
let lib = null;
let loading = null;

export function loadXlsx() {
  if (lib) return Promise.resolve(lib);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
    s.onload = () => { lib = window.XLSX; resolve(lib); };
    s.onerror = () => { loading = null; s.remove(); reject(new Error('xlsx load failed')); };
    document.head.appendChild(s);
  });
  return loading;
}

export const xlsxLoaded = () => lib;
