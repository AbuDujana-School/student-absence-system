const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const start = html.indexOf('let studentAffairsActivityPending = null;');
const end = html.indexOf('function filterStudentAffairsActivityTeachers()',start);
const code = html.slice(start,end);

test('real viewport defers hidden activity history and loads automatically when approached', async ({page})=>{
  await page.setViewportSize({width:900,height:700});
  await page.setContent('<main id="sec-dashboard"><div style="height:2200px"></div><section id="studentAffairsActivityMonitor"><input id="saActivityFrom" type="date"><input id="saActivityTo" type="date"><div id="saActivitySummary"></div><div id="saActivityTeacherTable"></div><div id="saActivityEventTable"></div></section></main>');
  await page.addScriptTag({content:`
    let activeUser={allowed:true},appAuthSession={token:'synthetic'};
    const readAppAuthToken=()=>'',getOmanLocalDate=()=> '2026-12-29';
    const canAccessAdminTab=(_,u)=>u.allowed===true;
    const showToast=()=>{},renderStudentAffairsActivityEventDetails=()=>{},filterStudentAffairsActivityTeachers=()=>{};
    let calls=0,finish;
    const appAuthRequest=()=>{calls++;return new Promise(resolve=>{finish=resolve;});};
    `+code});
  await page.evaluate(()=>{for(let i=0;i<10;i++)scheduleStudentAffairsActivityStats();});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  expect(await page.evaluate(()=>calls)).toBe(0);
  await page.locator('#studentAffairsActivityMonitor').scrollIntoViewIfNeeded();
  await expect.poll(()=>page.evaluate(()=>calls)).toBe(1);
  await page.evaluate(()=>{for(let i=0;i<10;i++)loadStudentAffairsActivityStats();finish({teachers:[{name:'Synthetic teacher'}],events:[]});});
  await expect(page.locator('#saActivityTeacherTable')).toContainText('Synthetic teacher');
  expect(await page.evaluate(()=>calls)).toBe(1);
});
