import { toCanvas, getFontEmbedCSS } from './assets/vendor/html-to-image-1.11.11.bundle.mjs';

window.htmlToImage = { toCanvas, getFontEmbedCSS };
window.__examHtmlToImageReady = Promise.resolve(window.htmlToImage);
