const fs = require('fs');
const iranFile = '/Users/williamydh/VibeCoding/War Victims/src/data/victims/iran.json';
const researchFile = '/Users/williamydh/VibeCoding/War Victims/logs/iran-research-results.json';

const existing = JSON.parse(fs.readFileSync(iranFile, 'utf-8'));
const research = JSON.parse(fs.readFileSync(researchFile, 'utf-8'));

// Filter out metadata entries
const entries = research.filter(e => !e._category && !e._note && e.name);

console.log('Research file entries:', research.length);
console.log('After filtering metadata:', entries.length);

// Check existing names for dedup
const existingNames = new Set(existing.map(v => v.name.toLowerCase()));

// Get max ID
const maxId = existing.reduce((m, v) => {
  const n = v.id.match(/ir-(\d+)/);
  return n ? Math.max(m, parseInt(n[1])) : m;
}, 0);

console.log('Current max ID:', maxId, 'Current count:', existing.length);

let nextId = maxId + 1;
const newEntries = [];

for (const e of entries) {
  if (existingNames.has(e.name.toLowerCase())) {
    console.log('SKIP duplicate:', e.name);
    continue;
  }
  newEntries.push({
    id: 'ir-' + String(nextId).padStart(3, '0'),
    name: e.name,
    nameOriginal: e.nameOriginal || null,
    nationality: e.nationality,
    identity: e.identity,
    age: e.age || null,
    gender: e.gender,
    dateOfDeath: e.dateOfDeath,
    location: e.location,
    photo: null,
    source: e.source,
    conflict: 'iran'
  });
  existingNames.add(e.name.toLowerCase());
  nextId++;
}

// Backup
const backupDir = '/Users/williamydh/VibeCoding/War Victims/logs/backups';
fs.mkdirSync(backupDir, { recursive: true });
fs.writeFileSync(
  backupDir + '/iran-pre-research-' + new Date().toISOString().slice(0, 10) + '.json',
  fs.readFileSync(iranFile)
);
console.log('Backup saved to', backupDir);

// Write
const updated = [...existing, ...newEntries];
fs.writeFileSync(iranFile, JSON.stringify(updated, null, 2) + '\n');
console.log('\nAdded ' + newEntries.length + ' entries. Total: ' + updated.length);
newEntries.forEach(e =>
  console.log('  + ' + e.id + ': ' + e.name + ' (' + e.nationality + ', ' + e.identity + ')')
);
