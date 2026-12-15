'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('exam-command-general-reports.js', 'utf8');
const fakeDocument = {
  readyState: 'loading',
  addEventListener() {},
  getElementById() { return null; }
};
const fakeWindow = { document: fakeDocument };
vm.runInNewContext(source, { window: fakeWindow, document: fakeDocument, Intl, Set, Map, Date, Number, String, Array, Object, RegExp });

const reports = fakeWindow.ExamGeneralReports;
assert.ok(reports, 'The general PDF report module must expose its pure model helpers');
assert.equal(typeof reports.exportMonitorsPdf, 'function');
assert.equal(typeof reports.exportCommitteesPdf, 'function');

const stages = [
  { id: 'grade9', label: 'تاسع', committeeNumbers: [1, 2, 3, 4, 5, 6] },
  { id: 'grade10', label: 'عاشر', committeeNumbers: [7, 8, 9, 10, 11, 12, 13, 14] },
  { id: 'grade11', label: 'حادي عشر', committeeNumbers: [15, 16, 17, 18, 19, 20, 21] },
  { id: 'grade12', label: 'ثاني عشر', committeeNumbers: [22] }
];
const names = ['محمد عبدالله الحارثي', 'أحمد سعيد الهنائي', 'خالد علي العامري', 'سالم حمد البلوشي', 'ناصر علي السالمي', 'حمد خميس الرواحي', 'مازن سعيد الشحي', 'راشد عبدالله الكندي', 'بدر سالم المعمري', 'وليد ناصر الحبسي', 'علي محمد السيابي'];
const teachers = names.map((name, index) => ({ id: 't' + (index + 1), name }));
const state = {
  examStages: stages,
  teachers: { omani: teachers, expat: [] },
  assignments: [
    { uid: 'g9-a', inv1: { id: 't1', name: teachers[0].name }, inv2: { id: 't2', name: teachers[1].name } },
    { uid: 'g10-a', inv1: { id: 't3', name: teachers[2].name }, inv2: { id: 't4', name: teachers[3].name } },
    { uid: 'g11-a', inv1: { id: 't5', name: teachers[4].name }, inv2: { id: 't6', name: teachers[5].name } },
    { uid: 'g12-a', inv1: { id: 't7', name: teachers[6].name }, inv2: { id: 't8', name: teachers[7].name } }
  ],
  // Legacy standby data remains present but is not the floor-monitor source.
  standbyPlan: {
    byPeriod: {
      '2026/12/20|1': {
        date: '2026/12/20', label: 'الفترة الأولى', stageIds: ['تاسع', 'عاشر', 'حادي عشر'],
        teachers: [{ id: 't9', name: teachers[8].name }]
      },
      '2026/12/20|2': {
        date: '2026/12/20', label: 'الفترة الثانية', stageIds: ['ثاني عشر'],
        teachers: [{ id: 't10', name: teachers[9].name }]
      },
      '2026/12/20|3': {
        date: '2026/12/20', label: 'الفترة الثالثة', stageIds: ['تاسع', 'عاشر', 'حادي عشر', 'ثاني عشر'],
        teachers: [{ id: 'shared-grade12-reserve-not-in-general-roster', name: 'احتياط مشترك غير منسوب لمرحلة بعينها' }]
      }
    }
  },
  floorMonitorAssignments: [{ date: '2026/12/20', periodId: '1', teacherId: 't9' }]
};
const schedule = [
  { uid: 'g9-a', stageId: 'grade9', grade: 'تاسع', committeeNum: 1, date: '2026/12/20', periodId: '1', subject: 'اللغة العربية', subjKeys: ['اللغة العربية'], startMin: 480, endMin: 600 },
  { uid: 'g10-a', stageId: 'grade10', grade: 'عاشر', committeeNum: 7, date: '2026/12/20', periodId: '1', subject: 'الرياضيات', subjKeys: ['الرياضيات'], startMin: 480, endMin: 600 },
  { uid: 'g11-a', stageId: 'grade11', grade: 'حادي عشر', grade: 'حادي عشر', committeeNum: 15, date: '2026/12/20', periodId: '1', subject: 'علمي: الفيزياء؛ أدبي: التاريخ', subjKeys: ['الفيزياء', 'التاريخ'], startMin: 480, endMin: 600 },
  { uid: 'g12-a', stageId: 'grade12', grade: 'ثاني عشر', committeeNum: 22, date: '2026/12/20', periodId: '1', subject: 'اللغة الإنجليزية', subjKeys: ['اللغة الإنجليزية'], startMin: 480, endMin: 600 },
  { uid: 'g12-b', stageId: 'grade12', grade: 'ثاني عشر', committeeNum: 22, date: '2026/12/20', periodId: '2', subject: 'اللغة العربية', subjKeys: ['اللغة العربية'], startMin: 660, endMin: 780 }
];
const dates = [
  '2026/12/20', '2026/12/21', '2026/12/22', '2026/12/23', '2026/12/24',
  '2026/12/27', '2026/12/28', '2026/12/29', '2026/12/30'
];
const labels = {
  '2026/12/20': 'الأحد 2026/12/20', '2026/12/21': 'الاثنين 2026/12/21',
  '2026/12/22': 'الثلاثاء 2026/12/22', '2026/12/23': 'الأربعاء 2026/12/23',
  '2026/12/24': 'الخميس 2026/12/24', '2026/12/27': 'الأحد 2026/12/27',
  '2026/12/28': 'الاثنين 2026/12/28', '2026/12/29': 'الثلاثاء 2026/12/29',
  '2026/12/30': 'الأربعاء 2026/12/30'
};

assert.equal(reports.formatTeacherName('محمد بن عبدالله سالم الحارثي'), 'محمد عبدالله الحارثي');
assert.equal(reports.formatTeacherName('محمد عبد الله بن سالم الحارثي'), 'محمد عبد الله الحارثي');
assert.equal(reports.formatTeacherName('محمد عبدالله سالم آل الحارثي'), 'محمد عبدالله آل الحارثي');
assert.deepEqual(Array.from(reports.formatTeacherNameLines('محمد بن عبدالله سالم الحارثي')), ['محمد عبدالله', 'الحارثي']);
assert.equal(reports.shortSubject('التربية الإسلامية'), 'إسلامية');
assert.equal(reports.shortSubject('الجغرافيا الاقتصادية'), 'جغرافيا');
assert.equal(reports.classCode('grade10', 7, stages), '10/1');

const model = reports.buildReportModel(state, schedule, { dates, labels });
assert.equal(model.committees.length, 3, 'Both general reports must exclude grade 12 committees');
assert.ok(model.committees.every(item => item.stageId !== 'grade12'));
assert.equal(model.teachers.length, 11, 'All directory teachers must remain in the monitors report');
assert.equal(model.floorMonitorByDate['2026/12/20'].length, 1,
  'The independent floor-monitor assignment must appear once for its saved period');
assert.equal(model.floorMonitorByDate['2026/12/20'][0].teachers[0].id, 't9');
assert.equal(model.floorMonitorByDate['2026/12/20'][0].sharedWithGrade12, true,
  'A floor-monitor period shared with paid Grade 12 monitoring must be explicitly identified once');
assert.equal(model.teachers.find(item => item.id === 't9').floorMonitorDates.has('2026/12/20'), true);
assert.equal(model.teachers.find(item => item.id === 't11').floorMonitorDates.has('2026/12/20'), false,
  'A teacher without an independent floor-monitor assignment must not receive that duty in the report');
assert.equal(model.committees.find(item => item.stageId === 'grade11').inv1Person.id, 't5');

const monitorHtml = reports.monitorPagesHtml(model);
const committeeHtml = reports.committeeReportHtml(model);
assert.equal((monitorHtml.match(/class="gmr-page"/g) || []).length, 2, '11 teachers must produce two pages at 10 teachers per page');
assert.equal((committeeHtml.match(/class="cc-page"/g) || []).length, 3, 'The committee report must always contain three grade pages');
assert.match(monitorHtml, /class-code|cls-code/);
assert.match(committeeHtml, /فيزياء \/ تاريخ/);
assert.match(committeeHtml, /10\/1/);
assert.match(monitorHtml, /bdi dir="ltr"/);
assert.match(committeeHtml, /bdi dir="ltr"/);
assert.match(monitorHtml, /مراقب الدور/);
assert.match(committeeHtml, /فترة مشتركة مع الصف الثاني عشر/);
assert.doesNotMatch(committeeHtml, /علي محمد السيابي/,
  'A Grade-12-only legacy standby name must not be presented as a Grades 9–11 floor-monitor assignment');
assert.doesNotMatch(monitorHtml + committeeHtml, /ثاني عشر/);
assert.doesNotMatch(monitorHtml + committeeHtml, /<table\b/i, 'The two general reports must be CSS Grid based, not table based');

const conflictState = JSON.parse(JSON.stringify(state));
conflictState.floorMonitorAssignments = [
  { date: '2026/12/20', periodId: '1', teacherId: 'missing-floor-monitor-id' }
];
const conflictModel = reports.buildReportModel(conflictState, schedule, { dates, labels });
assert.ok(reports.validateExport(conflictModel, conflictState)
  .some(error => error.includes('مراقب دور غير مطابق لدليل المعلمين')),
  'The PDF export must fail closed when an independently assigned floor monitor does not resolve to the live teacher directory');


console.log('Exam general monitor/committee PDF report tests passed.');
