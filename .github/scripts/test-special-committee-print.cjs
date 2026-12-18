'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const special = fs.readFileSync('exam-command-special-committee.js', 'utf8');
const print = fs.readFileSync('exam-command-print-center.js', 'utf8');
const validation = fs.readFileSync('supabase/functions/exam-control/payload-validation.ts', 'utf8');

// External names are persisted on the special assignment only, never as teacher IDs.
assert.match(special, /<option value="__other__"[^>]*>آخر<\/option>/);
assert.match(special, /data-special-external/);
assert.match(special, /item\[slot \+ 'Id'\] = teacher \? String\(teacher\.id\) : ''/);
assert.match(special, /if \(cleanExternalName\) item\[slot \+ 'ExternalName'\] = cleanExternalName/);
assert.match(special, /if \(String\(saved\[slot \+ 'ExternalName'\] \|\| ''\)\.trim\(\)\) continue/);
assert.match(special, /inv1Name: teacherLookup\.get\(String\(item\.inv1Id \|\| ''\)\)\?\.name \|\| String\(item\.inv1ExternalName \|\| ''\)\.trim\(\)/);
assert.match(special, /inv1Name: String\(record\.inv1Name/);

// Print signatures use the saved external display name, while workload/matrix
// calculations continue to use only actual directory-teacher objects.
assert.match(print, /inv1Name:String\(record\.inv1Name/);
assert.match(print, /committeeNumber:'خ',stageId:stage/);
assert.match(print, /committeeNum:'خ'/);
assert.match(print, /classCode:'لجنة خ'/);
assert.match(print, /entry\.specialCommittee \? 'لجنة خ'/);

// Server payload validation accepts only non-empty external names up to 160 chars,
// and rejects combining a name-only monitor with a directory teacher ID.
assert.match(validation, /rawItem\.inv1ExternalName/);
assert.match(validation, /rawItem\.inv2ExternalName/);
assert.match(validation, /trim\(\)\.length > 160/);
assert.match(validation, /rawItem\.inv1Id !== undefined/);
console.log('Special committee external-monitor and grade-aware print assertions passed.');
