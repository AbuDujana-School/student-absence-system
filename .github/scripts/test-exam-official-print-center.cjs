'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const teachers = Array.from({ length: 72 }, (_, index) => ({
  id: 't' + (index + 1),
  name: 'معلم اختبار ' + (index + 1),
  grade12Only: index === 71
}));
const schedule = [
  { uid:'g9', examId:'e9', stageId:'grade9', grade:'تاسع', committeeNum:1, date:'2026/12/20', subject:'اللغة العربية', start:'08:00', end:'10:00', periodId:'1' },
  { uid:'g10', examId:'e10', stageId:'grade10', grade:'عاشر', committeeNum:2, date:'2026/12/20', subject:'الرياضيات', start:'08:00', end:'10:00', periodId:'1' },
  { uid:'g11p1', examId:'e11p1', stageId:'grade11', grade:'حادي عشر', committeeNum:3, date:'2026/12/20', subject:'الرياضيات الأساسية', start:'08:00', end:'10:00', periodId:'p1' },
  { uid:'g11p2', examId:'e11p2', stageId:'grade11', grade:'حادي عشر', committeeNum:4, date:'2026/12/20', subject:'الفنون التشكيلية', start:'11:00', end:'13:00', periodId:'p2' }
];
const state = {
  examSchedule: schedule,
  examStages: [
    { id:'grade9', label:'التاسع', committeeNumbers:[1] },
    { id:'grade10', label:'العاشر', committeeNumbers:[2] },
    { id:'grade11', label:'الحادي عشر', committeeNumbers:[3,4] }
  ],
  teachers: { omani:teachers, expat:[] },
  assignments: [
    { uid:'g9', inv1:{id:'t2',name:teachers[1].name}, inv2:{id:'t3',name:teachers[2].name} },
    { uid:'g10', inv1:{id:'t4',name:teachers[3].name}, inv2:{id:'t5',name:teachers[4].name} },
    { uid:'g11p1', inv1:{id:'t1',name:teachers[0].name}, inv2:{id:'t6',name:teachers[5].name} },
    { uid:'g11p2', inv1:{id:'t1',name:teachers[0].name}, inv2:{id:'t7',name:teachers[6].name} }
  ],
  standbyPlan:{byPeriod:{}},
  coreStandbyPlan:{byPeriod:{}},
  standbyByPeriod:{}
};

const document = {
  readyState:'loading',
  body:{innerText:''},
  addEventListener(){},
  getElementById(){return null;}
};
const context = {
  document, console, Intl, Date, Map, Set, Number, String, Array, Object, RegExp, Math,
  URLSearchParams,
  addEventListener(){},
  setTimeout(){},
  location:{search:''}
};
context.window = context;
context.window.document = document;
vm.createContext(context);
vm.runInContext(
  'let state = ' + JSON.stringify(state) + '; function getActiveCommittees(){ return state.examSchedule; } function getCoreDistributionTeacherRoster(people){ return people.filter(teacher => teacher.grade12Only !== true); }',
  context
);
vm.runInContext(fs.readFileSync('exam-command-print-center.js','utf8'), context);

const reports = context.ExamOfficialPrintCenter;
assert.ok(reports, 'The shared official print center must expose its report models');

const matrix = reports.matrixModel();
assert.equal(matrix.roster.length, 71,
  'The core distribution matrix must include all core teachers while preserving the Grade 12-only exclusion');
assert.ok(!matrix.roster.some(teacher => teacher.id === 't72'),
  'Grade 12-only teachers must remain outside the 9–11 distribution matrix');
const teacherOneDuty = matrix.duties.get('id:t1|2026/12/20');
assert.ok(teacherOneDuty, 'A teacher assigned in two eleventh-grade periods must have a daily matrix record');
assert.deepEqual(Array.from(teacherOneDuty.grade11).sort(), ['1','2'],
  'The eleventh-grade matrix must show x1 and x2 from actual p1/p2 timetable identifiers');

const hours = reports.hoursModel('core');
assert.equal(hours.roster.length, 72, 'The hours sheet must retain teachers with zero actual duties');
assert.equal(hours.duties.get('id:t1|2026/12/20').totalHours, 4,
  'Two actual two-hour committee assignments must total four hours');

const summary = reports.summaryModel();
assert.equal(summary.length, 4, 'The summary must preserve the four actual grade/period/material groups');
assert.deepEqual(summary.filter(row => row.stageId === 'grade11').map(row => row.periodNumber), [1,2],
  'The summary must resolve p1 and p2 to distinct first and second periods');

for (const [name, html] of [
  ['committee timetable', reports.timetableHtml()],
  ['monitor distribution', reports.matrixHtml()],
  ['daily signature', reports.signatureHtml('2026/12/20')],
  ['monitoring hours', reports.hoursHtml()],
  ['grade and period summary', reports.summaryHtml()]
]) {
  assert.match(html, /<table\b/i, name + ' must render a real HTML table');
  assert.match(html, /<thead>/i, name + ' must include a table header');
}
assert.match(reports.signatureHtml('2026/12/20'), /التوقيع/);
assert.match(reports.summaryHtml(), /rowspan="4"/);
console.log('Official five-report print-center model and table regression tests passed.');
