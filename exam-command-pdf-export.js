(function (root) {
  'use strict';

  var ROOT_ID = 'official-exam-print-root';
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
  var PIXEL_RATIO = 2.4;
  var JPEG_QUALITY = 0.95;

  function pageOptions(kind) {
    var landscape = kind === 'matrix' || kind === 'hours';
    var margin = kind === 'matrix' ? 4.5 : kind === 'hours' ? 8 : 10;
    var margins = {
      top: margin,
      right: margin,
      bottom: margin,
      left: margin
    };
    if (kind === 'signature') margins = { top: 9, right: 10, bottom: 9, left: 10 };
    return {
      landscape: landscape,
      orientation: landscape ? 'landscape' : 'portrait',
      width: landscape ? 297 : 210,
      height: landscape ? 210 : 297,
      margins: margins,
      contentWidth: (landscape ? 297 : 210) - margins.left - margins.right,
      contentHeight: (landscape ? 210 : 297) - margins.top - margins.bottom
    };
  }

  function pdfStyles(cssText) {
    var css = String(cssText || '');
    // The HTML-to-image renderer lays out DOM in screen media. Promote the
    // report's print-only rules so no-print sections and correction fills match.
    css = css.replace(/@media\s+print/gi, '@media screen');
    // A4 size and margins are supplied to jsPDF below.
    css = css.replace(/@page\s*\{[^}]*\}/gi, '');
    css += '\n#' + ROOT_ID + '{display:block!important;direction:rtl!important;background:#fff!important;width:210mm!important;margin:0!important;}';
    css += '\n@media screen{#' + ROOT_ID + '{display:block!important;}}';
    return css;
  }

  function createHost(html, kind, cssText) {
    var landscape = kind === 'matrix' || kind === 'hours';
    var host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.setAttribute('data-exam-pdf-render-host', 'true');
    // The host remains laid out outside the visible viewport; each page is
    // captured individually to limit mobile memory usage.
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
    // Accept either report inner markup or a complete report root. Unwrapping
    // prevents duplicate IDs and hidden nested roots in the render host.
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

  async function waitForRenderer() {
    if (root.__examHtmlToImageReady) {
      try { await root.__examHtmlToImageReady; } catch (error) {
        throw new Error('تعذر تحميل محرك تجهيز صفحات PDF: ' + String(error && error.message || error));
      }
    } else if (!root.htmlToImage && document.readyState !== 'complete') {
      await new Promise(function (resolve) {
        root.addEventListener('load', resolve, { once:true });
      });
    }
    var htmlToImage = root.htmlToImage;
    var JsPDF = root.jspdf && root.jspdf.jsPDF ? root.jspdf.jsPDF : root.jsPDF;
    if (!htmlToImage || typeof htmlToImage.toCanvas !== 'function') {
      throw new Error('محرك تحويل صفحة التقرير إلى صورة غير متاح. أعد تحميل صفحة الكنترول.');
    }
    if (typeof JsPDF !== 'function') {
      throw new Error('محرك إنشاء ملف PDF غير متاح. أعد تحميل صفحة الكنترول.');
    }
    return { htmlToImage:htmlToImage, JsPDF:JsPDF };
  }

  async function waitForFonts() {
    if (!document.fonts) return;
    try { await document.fonts.ready; } catch (_) {}
  }

  function getPageElements(main, kind) {
    if (kind === 'grade12') {
      var children = Array.prototype.slice.call(main.children).filter(function (node) {
        return node && node.nodeType === 1;
      });
      return children.length > 1 ? children : [main];
    }
    return Array.prototype.slice.call(main.querySelectorAll(PAGE_SELECTORS[kind]));
  }

  async function capturePageCanvas(htmlToImage, element, fontEmbedCSS) {
    var canvas = await htmlToImage.toCanvas(element, {
      pixelRatio: PIXEL_RATIO,
      backgroundColor: '#ffffff',
      cacheBust: false,
      skipAutoScale: true,
      fontEmbedCSS: fontEmbedCSS || undefined,
      style: {
        transform: 'none',
        transformOrigin: 'top left'
      }
    });
    if (!canvas || !canvas.width || !canvas.height) {
      throw new Error('تعذر تحويل إحدى صفحات التقرير إلى صورة PDF.');
    }
    return canvas;
  }

  function countGreenPixels(canvas) {
    try {
      var context = canvas.getContext('2d');
      if (!context) return 0;
      var data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      var count = 0;
      // Sample every eighth pixel to keep the diagnostic inexpensive on phones.
      for (var index = 0; index < data.length; index += 32) {
        var red = data[index], green = data[index + 1], blue = data[index + 2];
        if (red >= 210 && red <= 230 && green >= 242 && green <= 255 &&
            blue >= 222 && blue <= 240) count++;
      }
      return count;
    } catch (_) {
      // A diagnostic must never block a valid PDF download.
      return 0;
    }
  }

  function addCanvasPage(pdf, canvas, config, firstPage) {
    var maxHeight = Math.floor(canvas.width * config.contentHeight / config.contentWidth);
    var sliceCount = Math.max(1, Math.ceil(canvas.height / maxHeight));
    var added = 0;
    for (var sliceIndex = 0; sliceIndex < sliceCount; sliceIndex++) {
      var sourceY = sliceIndex * maxHeight;
      var sourceHeight = Math.min(maxHeight, canvas.height - sourceY);
      var pageCanvas = canvas;
      if (sliceCount > 1) {
        pageCanvas = document.createElement('canvas');
        pageCanvas.width = canvas.width;
        pageCanvas.height = sourceHeight;
        var context = pageCanvas.getContext('2d');
        context.drawImage(canvas, 0, sourceY, canvas.width, sourceHeight,
          0, 0, canvas.width, sourceHeight);
      }
      if (!firstPage || added > 0) pdf.addPage('a4', config.orientation);
      var imageData = pageCanvas.toDataURL('image/jpeg', JPEG_QUALITY);
      var scale = Math.min(
        config.contentWidth / pageCanvas.width,
        config.contentHeight / pageCanvas.height
      );
      var drawWidth = pageCanvas.width * scale;
      var drawHeight = pageCanvas.height * scale;
      var x = config.margins.left + (config.contentWidth - drawWidth) / 2;
      var y = config.margins.top + (config.contentHeight - drawHeight) / 2;
      pdf.addImage(imageData, 'JPEG', x, y, drawWidth, drawHeight, undefined, 'FAST');
      if (sliceCount > 1) {
        pageCanvas.width = 0;
        pageCanvas.height = 0;
      }
      added++;
    }
    return added;
  }

  async function createPdfBlob(options) {
    options = options || {};
    var kind = String(options.kind || '');
    var title = String(options.title || 'مستند الاختبارات');
    if (!Object.prototype.hasOwnProperty.call(PAGE_SELECTORS, kind)) {
      throw new Error('نوع تقرير غير مدعوم لإنشاء PDF.');
    }
    var renderer = await waitForRenderer();
    await waitForFonts();
    var mounted = createHost(options.html, kind, options.cssText);
    try {
      var pages = getPageElements(mounted.main, kind);
      if (!pages.length) throw new Error('لم يعثر محرك PDF على صفحات التقرير.');
      var fontEmbedCSS = '';
      if (typeof renderer.htmlToImage.getFontEmbedCSS === 'function') {
        try {
          fontEmbedCSS = await renderer.htmlToImage.getFontEmbedCSS(mounted.main, { preferredFontFormat:'woff2' });
        } catch (_) {}
      }
      var config = pageOptions(kind);
      var pdf = new renderer.JsPDF({
        orientation: config.orientation,
        unit: 'mm',
        format: 'a4',
        compress: true,
        putOnlyUsedFonts: true
      });
      if (typeof pdf.setProperties === 'function') pdf.setProperties({
        title: title,
        subject: 'تقرير رسمي من غرفة عمليات الاختبارات النهائية',
        creator: 'مدرسة أبو دجانة الأنصاري للبنين'
      });

      var pageCount = 0;
      var greenPixelCount = 0;
      for (var index = 0; index < pages.length; index++) {
        var element = pages[index];
        element.style.setProperty('display', 'block', 'important');
        var canvas = await capturePageCanvas(renderer.htmlToImage, element, fontEmbedCSS);
        if (kind === 'hours') greenPixelCount += countGreenPixels(canvas);
        pageCount += addCanvasPage(pdf, canvas, config, pageCount === 0);
        canvas.width = 0;
        canvas.height = 0;
      }

      if (!pageCount || pdf.internal.getNumberOfPages() < 1) {
        throw new Error('لم ينتج محرك PDF أي صفحة.');
      }
      var blob = pdf.output('blob');
      if (!blob || blob.size < 1000) throw new Error('ملف PDF الناتج فارغ أو غير مكتمل.');
      var header = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
      if (String.fromCharCode(header[0], header[1], header[2], header[3]) !== '%PDF') {
        throw new Error('الملف الناتج ليس مستند PDF صالحاً.');
      }
      var result = {
        blob: blob,
        bytes: blob.size,
        pages: pdf.internal.getNumberOfPages(),
        filename: String(options.filename || 'مستند-الاختبارات.pdf'),
        greenPixelCount: greenPixelCount,
        renderMode: 'high-resolution-page-images'
      };
      root.__examOfficialPdfExportDiagnostics = {
        kind: kind,
        pages: result.pages,
        bytes: result.bytes,
        filename: result.filename,
        greenPixelCount: greenPixelCount,
        renderMode: result.renderMode,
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
        pages: result.pages,
        greenPixelCount: result.greenPixelCount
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
