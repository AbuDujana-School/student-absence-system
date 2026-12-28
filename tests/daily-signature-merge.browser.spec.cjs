const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

test('signature draft removal merges seats, matches one monitor-seat duty height, and exports the current print-only document', async ({ page }, testInfo) => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'exam-command-print-center.js'), 'utf8');
  // Isolate the report renderer/editor in a real browser, with no app boot,
  // network, storage, credentials, or school records.
  const hook = '  if (root.document) {\n    if (document.readyState';
  expect(source.includes(hook)).toBe(true);
  const script = source.slice(0, source.indexOf(hook)) +
    'root.signatureTest = { signatureDraftHtml, installSignatureEditor, printCss, createSignatureDocx };\n})(window);';
  const fixtureUrl = 'https://signature-fixture.invalid/preview';
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.href === fixtureUrl) {
      return route.fulfill({contentType:'text/html',body:'<!doctype html><html dir="rtl"><head></head><body><div id="official-preview-toolbar"><strong>كشف</strong></div><main id="official-exam-print-root"></main></body></html>'});
    }
    if (url.origin === 'https://signature-fixture.invalid' &&
        /^\/assets\/fonts\/noto-sans-arabic\/noto-sans-arabic-(arabic|latin)-(500|600|700|800)-normal\.woff2$/.test(url.pathname)) {
      return route.fulfill({contentType:'font/woff2',path:path.join(__dirname,'..',url.pathname.slice(1))});
    }
    return route.abort();
  });
  await page.goto(fixtureUrl);
  await page.addScriptTag({ content:script });
  await page.evaluate(() => {
    const row = (number, first, second) => ({ committeeNum:String(number),previewGrade:'10/1',subject:'اختبار',requiredMonitorCount:2,inv1Name:first,inv2Name:second,inv1Key:'id:'+first,inv2Key:'id:'+second });
    const duties = prefix => Array.from({length:15},(_,i)=>({name:prefix+(i+1),key:'id:'+prefix+(i+1),
      periodId:'1',sourceIndexes:[i],subjectKeys:prefix==='دور'?['اختبار']:[]}));
    const sheet = { date:'2026/12/27',scope:'core',title:'كشف التوقيع على المراقبة',periodId:'1',period:'الفترة الأولى',country:'سلطنة عمان',ministry:'وزارة التعليم',school:'مدرسة تجريبية',range:'(9-12)',term:'الفصل الأول',model:{day:'الأحد',rows:[row(7,'الأول','الثاني'),row(8,'الثالث','الرابع')],specialRows:[],reserveTeachers:duties('احتياط'),floorMonitors:duties('دور')} };
    window.originalSignatureFixture = JSON.stringify(sheet);
    const draft = {sheets:[structuredClone(sheet)],roster:[],
      floorSubjects:[{date:'2026/12/27',periodId:'1',subjectKey:'اختبار',subject:'اختبار',periodLabel:'الفترة الأولى'}]};
    window.signatureDraftFixture = draft;
    const root = document.getElementById('official-exam-print-root');
    document.body.classList.add('exam-official-print-mode');
    const stylesheet = document.createElement('style');
    stylesheet.textContent = '@page{size:A4 portrait;margin:9mm 10mm;}@media print{#official-preview-toolbar{display:none!important}}' + signatureTest.printCss() + '@media screen{#official-exam-print-root{display:block!important;width:210mm!important;min-height:297mm!important;max-width:none!important}}';
    document.head.appendChild(stylesheet);
    root.innerHTML = signatureTest.signatureDraftHtml(draft.sheets);
    signatureTest.installSignatureEditor(window,root,draft,()=>{});
  });
  const root = page.locator('#official-exam-print-root');
  const editor = page.locator('#signature-editor');
  const first = root.locator('.sig-committee-row').first();
  const second = root.locator('.sig-committee-row').nth(1);
  const remove = editor.getByRole('button',{name:'حذف المراقب ودمج الخانتين',exact:true});
  await first.locator('[data-sig-field="committee1"]').click();
  await remove.click();
  await expect(first.locator('.sig-invigilators .sig-single-row')).toHaveText('الثاني');
  await expect(first.locator('.sig-signatures .sig-single-signature')).toHaveCount(1);
  await expect(first.locator('.split-row')).toHaveCount(0);
  await expect(first).toHaveAttribute('data-signature-row-height-mm','17.8');
  await second.locator('[data-sig-field="committee2"]').click();
  await remove.click();
  await expect(second.locator('.sig-invigilators .sig-single-row')).toHaveText('الثالث');
  await expect(second.locator('.sig-signatures .sig-single-signature')).toHaveCount(1);
  await page.getByRole('button',{name:'تراجع',exact:true}).click();
  await expect(second.locator('.sig-invigilators .split-row')).toHaveCount(2);
  await second.locator('[data-sig-field="committee2"]').click();
  await remove.click();
  await first.locator('[data-sig-field="committee1"]').click();
  await editor.getByRole('button',{name:'إضافة خانة مراقب ثانٍ',exact:true}).click();
  await expect(first.locator('[data-sig-field="committee2"]')).toHaveText('');
  await page.getByRole('button',{name:'تراجع',exact:true}).click();
  await expect(first.locator('.sig-invigilators .sig-single-row')).toHaveText('الثاني');
  for (const field of ['reserve','floor']) {
    await root.locator('[data-sig-field="'+field+'"]').first().click();
    await editor.getByRole('button',{name:'حذف الاسم والخانة',exact:true}).click();
    const rows = root.locator('[data-sig-field="'+field+'"]');
    await expect(rows).toHaveCount(14);
    await expect(rows.first().locator('..').locator('.floor-index')).toHaveText('1');
  }
  await page.evaluate(() => document.fonts.ready);
  const inspection = await root.evaluate(node => ({
    pages:[...node.querySelectorAll('.os-page')].map(p=>({height:p.clientHeight,bottom:p.getBoundingClientRect().bottom,content:Math.max(...[...p.querySelectorAll('table')].map(t=>t.getBoundingClientRect().bottom))})),
    duties:[...node.querySelectorAll('.floor-duty-row')].map(r=>({height:r.getBoundingClientRect().height,mm:Number(r.dataset.reserveRowHeightMm||r.dataset.floorRowHeightMm)})),
    controls:node.querySelectorAll('button,input,select').length
  }));
  expect(inspection.duties).toHaveLength(28);
  expect(inspection.duties.every(r=>r.mm>=8.9 && r.mm<17.8 &&
    r.height>=8.9*96/25.4-1 && r.height<=17.8*96/25.4+1)).toBe(true);
  expect(inspection.pages.every(p=>p.content<=p.bottom+1)).toBe(true);
  expect(inspection.controls).toBe(0);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button',{name:'تحميل Word المعدّل',exact:true}).click();
  const download = await downloadPromise;
  const bytes = fs.readFileSync(await download.path());
  // Native DOCX uses stored ZIP entries so its XML is inspectable without dependencies.
  const xml = bytes.toString('utf8');
  expect(bytes.subarray(0,2).toString()).toBe('PK');
  expect(xml).toContain('الثاني');
  expect(xml).toContain('الثالث');
  expect(xml).not.toContain('الرابع');
  expect(xml).not.toContain('حذف المراقب');
  expect(xml).toContain('w:val="1009"'); // merged committee row keeps its full 17.8mm height
  expect(xml).toContain('w:val="505"'); // reserve and floor rows use one 8.9mm monitor seat
  await download.saveAs(testInfo.outputPath('edited-signature.docx'));
  const pdf = await page.pdf({path:testInfo.outputPath('edited-signature.pdf'),preferCSSPageSize:true,printBackground:true});
  expect(pdf.subarray(0,4).toString()).toBe('%PDF');
  expect([...pdf.toString('latin1').matchAll(/\/Type\s*\/Page(?!s)\b/g)]).toHaveLength(inspection.pages.length);
  const original = await page.evaluate(()=>JSON.parse(window.originalSignatureFixture));
  expect(original.model.rows[0].inv1Name).toBe('الأول');
  expect(original.model.reserveTeachers).toHaveLength(15);
});

test('signature preview explicitly retains a prior period instead of default swapping',async ({page})=>{
  const source=fs.readFileSync(path.join(__dirname,'..','exam-command-print-center.js'),'utf8');
  const hook='  if (root.document) {\n    if (document.readyState';
  const script=source.slice(0,source.indexOf(hook))+
    'root.signatureTest = { signatureDraftHtml, installSignatureEditor };\n})(window);';
  await page.route('**/*',route=>route.abort());
  await page.setContent('<!doctype html><html dir="rtl"><body><div id="official-preview-toolbar"><strong>كشف</strong></div><main id="official-exam-print-root"></main></body></html>');
  await page.addScriptTag({content:script});
  await page.evaluate(()=>{
    const sheet=(periodId,uid,id,name)=>({date:'2026/12/28',scope:'core',title:'كشف',periodId,
      period:'الفترة '+periodId,country:'سلطنة عمان',ministry:'وزارة التعليم',school:'مدرسة اختبار',
      range:'(9-12)',term:'الفصل الأول',model:{day:'الاثنين',rows:[{sourceUid:uid,
        committeeNum:uid,previewGrade:'10/1',subject:'اختبار',requiredMonitorCount:1,
        inv1Name:name,inv1Key:'id:'+id,inv2Name:'',inv2Key:''}],
        specialRows:[],floorMonitors:[],reserveTeachers:[]}});
    const draft={sheets:[sheet('1','7','a','الأول'),sheet('2','15','b','الثاني')],
      roster:[{name:'الأول',key:'id:a'},{name:'الثاني',key:'id:b'}]};
    window.fixture=draft;
    const root=document.getElementById('official-exam-print-root');
    root.innerHTML=signatureTest.signatureDraftHtml(draft.sheets);
    signatureTest.installSignatureEditor(window,root,draft,()=>{});
  });
  const editor=page.locator('#signature-editor');
  const seats=page.locator('[data-sig-field="committee1"]');
  await seats.nth(1).click();
  await editor.locator('select[size="7"]').selectOption('id:a');
  await editor.getByLabel('إذا كان الاسم مكلفاً في اليوم نفسه').selectOption('additional');
  await editor.getByRole('button',{name:'تطبيق',exact:true}).click();
  await expect(seats.nth(0)).toHaveText('الأول');
  await expect(seats.nth(1)).toHaveText('الأول');
  await expect(page.locator('#signature-edit-status')).toContainText('لم يُعتمد داخل النظام');
  expect(await page.evaluate(()=>fixture.sheets.map(s=>s.model.rows[0].sourceUid))).toEqual(['7','15']);
  await page.getByRole('button',{name:'تراجع',exact:true}).click();
  await seats.nth(1).click();
  await editor.locator('select[size="7"]').selectOption('id:a');
  await editor.getByRole('button',{name:'تطبيق',exact:true}).click();
  await expect(seats.nth(0)).toHaveText('الثاني');
  await expect(seats.nth(1)).toHaveText('الأول');
});
