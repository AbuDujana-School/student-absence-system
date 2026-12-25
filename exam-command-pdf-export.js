(function (root) {
  'use strict';

  var ROOT_ID = 'official-exam-print-root';
  var FONT_REGULAR_URL = './assets/fonts/noto-sans-arabic-pdf/NotoSansArabic-Regular.ttf';
  var FONT_BOLD_URL = './assets/fonts/noto-sans-arabic-pdf/NotoSansArabic-Bold.ttf';
  var PAGE_SELECTORS = {
    timetable: '.op-page',
    matrix: '.om-page',
    signature: '.os-page',
    hours: '.oh-page',
    summary: '.summary-page',
    comprehensive: '.cr-page',
    release: '.release-page',
    grade12: null
  };
  var activeJob = false;

  function mm(value) {
    return root.JsafaPDF.mm(Number(value) || 0);
  }

  function pageOptions(kind) {
    var landscape = kind === 'matrix' || kind === 'hours';
    var margin = kind === 'matrix' ? 4.5 : kind === 'hours' ? 8 : 10;
    var margins = {
      top: margin,
      right: margin,
      bottom: margin,
      left: margin
    };
    if (kind === 'signature') {
      margins = { top: 9, right: 10, bottom: 9, left: 10 };
    }
    return {
      size: 'A4',
      orientation: landscape ? 'landscape' : 'portrait',
      margin: {
        top: mm(margins.top),
        right: mm(margins.right),
        bottom: mm(margins.bottom),
        left: mm(margins.left)
      },
      fit: 'width',
      avoidBreakInside: true,
      repeatTableHeaders: true
    };
  }

  function pdfStyles(cssText) {
    // The normal report stylesheet declares WOFF2 faces for browser preview.
    // This PDF path uses a bundled TTF face so the PDF engine can embed Arabic
    // glyphs even in browsers whose font APIs cannot expose system fonts.
    var css = String(cssText || '').replace(/@font-face\{[^}]*\.woff2[^}]*\}/gi, '');
    // The PDF engine lays out DOM elements in screen media. Promote the report's
    // print-only visual rules into that media so no-print sections, A4 sizing and
    // official correction fills match the browser print stylesheet.
    css = css.replace(/@media\s+print/gi, '@media screen');
    // A4 size and margins are supplied through the PDF engine options below.
    // Remove browser-only @page at-rules before handing CSS to the layout parser.
    css = css.replace(/@page\s*\{[^}]*\}/gi, '');
    css += '\n@font-face{font-family:"Noto Sans Arabic PDF";src:url("' + FONT_REGULAR_URL + '") format("truetype");font-style:normal;font-weight:400;font-display:block;}';
    css += '\n@font-face{font-family:"Noto Sans Arabic PDF";src:url("' + FONT_BOLD_URL + '") format("truetype");font-style:normal;font-weight:700;font-display:block;}';
    css += '\n#' + ROOT_ID + '{display:block!important;direction:rtl!important;background:#fff!important;width:210mm!important;margin:0!important;}';
    css += '\n#' + ROOT_ID + ',#' + ROOT_ID + ' *{font-family:"Times New Roman","Noto Sans Arabic PDF",serif!important;}';
    css += '\n#' + ROOT_ID + ' .os-page,#' + ROOT_ID + ' .os-page *{font-family:"Noto Sans Arabic PDF","Times New Roman",serif!important;}';
    css += '\n#' + ROOT_ID + ' .cr-page,#' + ROOT_ID + ' .cr-page *{font-family:"Noto Sans Arabic PDF","Times New Roman",serif!important;}';
    css += '\n@media screen{#' + ROOT_ID + '{display:block!important;}}';
    return css;
  }

  function createHost(html, kind, cssText) {
    var landscape = kind === 'matrix' || kind === 'hours';
    var host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.setAttribute('data-exam-pdf-render-host', 'true');
    // Keep the real DOM layout available to Range.getClientRects(), but place
    // it outside the visible viewport so no print-only content flashes on screen.
    host.style.cssText = 'position:fixed;left:-100000px;top:0;width:' +
      (landscape ? '297mm' : '210mm') +
      ';z-index:-1;pointer-events:none;overflow:visible;background:#fff;';
    var style = document.createElement('style');
    style.textContent = pdfStyles(cssText);
    host.appendChild(style);
    var main = document.createElement('main');
    main.id = ROOT_ID;
    main.className = 'official-print-root';
    main.setAttribute('dir', 'rtl');
    var reportMarkup = String(html || '');
    // Test harnesses and legacy report callers may supply a complete report
    // root instead of its inner markup. Unwrap it to avoid duplicate IDs and
    // hidden nested roots in the PDF render host.
    var markupProbe = document.createElement('div');
    markupProbe.innerHTML = reportMarkup;
    var suppliedRoot = markupProbe.querySelector('#' + ROOT_ID);
    if (suppliedRoot) reportMarkup = suppliedRoot.innerHTML;
    main.innerHTML = reportMarkup;
    main.style.setProperty('display', 'block', 'important');
    main.style.setProperty('position', 'relative', 'important');
    main.style.setProperty('width', landscape ? '297mm' : '210mm', 'important');
    main.style.setProperty('margin', '0', 'important');
    main.style.setProperty('background', '#fff', 'important');
    host.appendChild(main);
    document.body.appendChild(host);
    return { host: host, main: main };
  }

  async function waitForFonts() {
    if (!document.fonts) return;
    try {
      await document.fonts.load('400 12pt "Noto Sans Arabic PDF"');
      await document.fonts.load('700 12pt "Noto Sans Arabic PDF"');
      await document.fonts.ready;
    } catch (error) {
      throw new Error('تعذر تحميل خط العربية المضمن لإنشاء PDF: ' +
        String(error && error.message || error));
    }
  }

  async function createPdfBlob(options) {
    options = options || {};
    var kind = String(options.kind || '');
    var title = String(options.title || 'مستند الاختبارات');
    if (!Object.prototype.hasOwnProperty.call(PAGE_SELECTORS, kind)) throw new Error('نوع تقرير غير مدعوم لإنشاء PDF.');
    if (!root.JsafaPDF || typeof root.JsafaPDF.toPdf !== 'function') {
      throw new Error('محرك إنشاء PDF غير متاح. أعد تحميل صفحة الكنترول بعد الاتصال بالإنترنت.');
    }
    if (!root.PDFLib || !root.PDFLib.PDFDocument) {
      throw new Error('محرك تجميع صفحات PDF غير متاح. أعد تحميل صفحة الكنترول.');
    }

    var mounted = createHost(options.html, kind, options.cssText);
    try {
      await waitForFonts();
      var selector = PAGE_SELECTORS[kind];
      var pages = kind === 'grade12'
        ? [mounted.main]
        : Array.prototype.slice.call(mounted.main.querySelectorAll(selector));
      if (!pages.length) {
        throw new Error('لم يعثر محرك PDF على صفحات التقرير (' + selector + ').');
      }

      var merged = await root.PDFLib.PDFDocument.create();
      for (var index = 0; index < pages.length; index++) {
        var pageElement = pages[index];
        pageElement.style.setProperty('display', 'block', 'important');
        var pageBytes = await root.JsafaPDF.toPdf(pageElement, {
          page: pageOptions(kind),
          title: title + ' — ' + (index + 1)
        });
        var pageDocument = await root.PDFLib.PDFDocument.load(pageBytes);
        var copiedPages = await merged.copyPages(pageDocument, pageDocument.getPageIndices());
        copiedPages.forEach(function (page) { merged.addPage(page); });
      }

      if (merged.getPageCount() < 1) throw new Error('لم ينتج محرك PDF أي صفحة.');
      merged.setTitle(title);
      var bytes = await merged.save();
      var signature = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
      if (signature !== '%PDF') throw new Error('الملف الناتج ليس مستند PDF صالحاً.');
      var blob = new Blob([bytes], { type: 'application/pdf' });
      var result = {
        blob: blob,
        bytes: bytes.length,
        pages: merged.getPageCount(),
        filename: String(options.filename || 'مستند-الاختبارات.pdf')
      };
      root.__examOfficialPdfExportDiagnostics = {
        kind: kind,
        pages: result.pages,
        bytes: result.bytes,
        filename: result.filename,
        status: 'ready'
      };
      return result;
    } finally {
      if (mounted.host && mounted.host.parentNode) mounted.host.parentNode.removeChild(mounted.host);
    }
  }

  async function download(options) {
    if (activeJob) throw new Error('يجري حالياً تجهيز ملف PDF آخر. انتظر اكتماله.');
    activeJob = true;
    try {
      var result = await createPdfBlob(options);
      var url = URL.createObjectURL(result.blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = result.filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      root.setTimeout(function () { URL.revokeObjectURL(url); }, 120000);
      return {
        filename: result.filename,
        bytes: result.bytes,
        pages: result.pages
      };
    } finally {
      activeJob = false;
    }
  }

  root.ExamOfficialPdfExport = {
    createPdfBlob: createPdfBlob,
    download: download
  };
})(window);
