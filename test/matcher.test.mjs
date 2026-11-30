import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const ctx = {};
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('../extension/matcher.js', import.meta.url), 'utf8'), ctx);
const { compile } = ctx.PSMatcher;

const titles = [
  'ELEGOO Filament PLA 1kg',
  'Elegoo Centaury 2',
  'Elegoo Centaury Carbon',
  'Elegoo Centaury 2 Combo',
  'ELEGOO Centaury Carbon 2 Combo Multi Color 3D Printer',
  'Elegoo Centaury Carbon 2024 Combo',
  'Cabo para ELEGOO CC1 CC2 Centaury Carbon 2 Combo',
];
const f = compile('elegoo centaury carbon 2 combo');
assert.deepEqual(titles.filter(f), [titles[4], titles[6]]);

// accents / case
assert.ok(compile('impressão').call(null, 'IMPRESSAO 3D'));
assert.ok(compile('impressao').call(null, 'Impressão 3D'));
// exclusion
const g = compile('elegoo centaury carbon 2 combo -cabo');
assert.deepEqual(titles.filter(g), [titles[4]]);
// phrase
assert.ok(compile('"carbon 2"')('Centaury Carbon 2 Combo'));
assert.ok(!compile('"carbon 2"')('Carbon Combo 2'));
// OR
assert.ok(compile('ssd nvme|sata')('SSD SATA 1TB'));
assert.ok(!compile('ssd nvme|sata')('SSD M.2 1TB'));
// numbers
assert.ok(compile('2')('Carbon 2kg'));
assert.ok(!compile('2')('Carbon 1.2'));
assert.ok(!compile('2')('Carbon 20'));
assert.ok(compile('1.75')('Filamento 1,75mm'));
assert.ok(compile('1,75')('Filamento 1.75mm'));
// short words: whole word
assert.ok(!compile('cc')('acc'));
assert.ok(compile('cc')('Elegoo CC 2'));
// empty
assert.ok(compile('  ')('anything'));
console.log('matcher: all tests passed');
