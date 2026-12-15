'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractMasterProjects } = require('../../v2-cv-integrity');

test('extracts all project descriptions only from the master CV section', () => {
  const source = `MASTER CV
PROFILE
xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
GITHUB PROJECTS
Relevant Job Finder
Builds a role discovery tool.
Data Extraction & Analytics
Extracts and structures data.
Form Filler Bots
Automates repetitive form entry.
Development: Python
`;
  assert.deepEqual(extractMasterProjects(source), [
    { name: 'Relevant Job Finder', description: 'Builds a role discovery tool.' },
    { name: 'Data Extraction & Analytics', description: 'Extracts and structures data.' },
    { name: 'Form Filler Bots', description: 'Automates repetitive form entry.' }
  ]);
});

test('fails closed when the master CV export omits GitHub projects', () => {
  assert.throws(
    () => extractMasterProjects('MASTER CV\n' + 'x'.repeat(600)),
    /GitHub Projects section is missing/
  );
});

test('fails when any named master project is missing or has no description', () => {
  const source = `MASTER CV
xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
GITHUB PROJECTS
Relevant Job Finder
Description.
Data Extraction & Analytics
Description.
`;
  assert.throws(() => extractMasterProjects(source), /Master CV project is missing: Form Filler Bots/);
});
