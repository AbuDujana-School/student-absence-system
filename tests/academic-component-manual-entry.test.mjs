o
test("manual-entry screen exposes separate lanes and deliberate identity mapping",async()=>{
 const html=await readFile(new URL("../academic-performance/academic-performance.html",import.meta.url),"utf8");
 const moduleText=await readFile(new URL("../academic-performance/component-manual-entry.mjs",import.meta.url),"utf8");
 assert.match(html,/data-manual-kind="continuous"/);
 assert.match(html,/data-manual-kind="final"/);
 assert.match(html,/componentManualClass/);
 assert.match(html,/componentManualSubject/);
 assert.match(html,/componentManualTeacher/);
 assert.match(html,/componentManualAddRow/);
 assert.match(moduleText,/component_manual_context/);
 assert.match(moduleText,/component_manual_save/);
 assert.match(moduleText,/data-manual-student/);
});
