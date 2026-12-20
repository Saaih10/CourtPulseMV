// Turns the filled-in results sheet into the numbers the proposal asks for.
//   node docs/study/score.mjs path/to/your-results.csv
//
// Sheet columns: participant,group,condition,task,completed,seconds,errors,answer,notes
//   group      player | admin | sus          (sus rows hold the questionnaire)
//   condition  courtpulse | whatsapp
//   task       P0..P6, A1..A7 (courtpulse), W1 (the WhatsApp booking, compared with P1), Q1..Q10 (sus)
//   completed  yes/no (also y, n, 1, 0, true, false)
//   seconds    time to finish, or to give up
//   answer     1-5, for sus rows only
// Add the participant's group to their sus rows too (player or admin) so SUS can be split: use group "sus-player" or "sus-admin".
// This script only calculates. It makes up nothing: with no data it says so.
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) { console.error('Usage: node docs/study/score.mjs <results.csv>'); process.exit(1); }
const text = readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim());
const head = text[0].split(',').map((h) => h.trim());
const rows = text.slice(1).map((l) => { const c = l.split(','); return Object.fromEntries(head.map((h, i) => [h, (c[i] ?? '').trim()])); });
const yes = (v) => /^(y|yes|1|true)$/i.test(v);
const no = (v) => /^(n|no|0|false)$/i.test(v);
const num = (v) => (v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const f = (v, d = 1) => (v === null ? 'n/a' : v.toFixed(d));

// ---- SUS
const susRows = rows.filter((r) => r.group.startsWith('sus') && /^Q\d+$/.test(r.task));
const byPerson = new Map();
for (const r of susRows) { const k = r.participant; if (!byPerson.has(k)) byPerson.set(k, { group: r.group.replace('sus-', ''), a: {} }); const v = num(r.answer); if (v !== null) byPerson.get(k).a[Number(r.task.slice(1))] = v; }
const susScores = [];
const skipped = [];
for (const [p, { group, a }] of byPerson) {
  const answered = Object.keys(a).length;
  if (answered < 10) { if (answered) skipped.push(`${p} (${answered}/10 answers)`); continue; }
  if (Object.values(a).some((v) => v < 1 || v > 5)) { skipped.push(`${p} (an answer outside 1-5)`); continue; }
  let sum = 0;
  for (let q = 1; q <= 10; q++) sum += q % 2 ? a[q] - 1 : 5 - a[q];
  susScores.push({ p, group, score: sum * 2.5 });
}

// ---- completion and time
const taskRows = rows.filter((r) => !r.group.startsWith('sus') && r.completed !== '' && (yes(r.completed) || no(r.completed)));
const csRows = taskRows.filter((r) => (r.condition || 'courtpulse') === 'courtpulse');
const section = (title) => console.log(`\n${title}\n${'-'.repeat(title.length)}`);

console.log(`Results sheet: ${file} (${rows.length} rows)`);
if (!rows.length) { console.log('No data yet. Fill the sheet from real sessions, then run this again.'); process.exit(0); }

section('Task completion (CourtPulse), target 95% or more');
for (const g of ['player', 'admin']) {
  const r = csRows.filter((x) => x.group === g);
  if (!r.length) continue;
  const done = r.filter((x) => yes(x.completed)).length;
  console.log(`${g}: ${done}/${r.length} = ${f((100 * done) / r.length)}%  ${100 * done / r.length >= 95 ? 'meets target' : 'below target'}   (${new Set(r.map((x) => x.participant)).size} participants)`);
}
const tasks = [...new Set(csRows.map((r) => r.task))].sort();
if (tasks.length) {
  console.log('\nPer task: completed / attempts, median seconds');
  for (const t of tasks) {
    const r = csRows.filter((x) => x.task === t);
    console.log(`  ${t.padEnd(4)} ${String(r.filter((x) => yes(x.completed)).length).padStart(2)}/${String(r.length).padEnd(2)}  median ${f(median(r.map((x) => num(x.seconds)).filter((v) => v !== null)), 0)} s   errors ${r.reduce((s, x) => s + (num(x.errors) ?? 0), 0)}`);
  }
}

section('System Usability Scale, target 75 or more');
if (!susScores.length) console.log('No participant has all 10 answers yet.');
else {
  for (const g of ['player', 'admin', '']) {
    const r = g ? susScores.filter((s) => s.group === g) : susScores;
    if (!r.length) continue;
    const m = mean(r.map((s) => s.score));
    console.log(`${g || 'all'}: mean ${f(m)} (min ${f(Math.min(...r.map((s) => s.score)))}, max ${f(Math.max(...r.map((s) => s.score)))}), n = ${r.length}  ${m >= 75 ? 'meets target' : 'below target'}`);
  }
}
if (skipped.length) console.log(`Not scored: ${skipped.join('; ')}`);

section('Versus the WhatsApp way (the same participants, booking task: W1 against P1)');
const pairs = [];
for (const p of new Set(rows.map((r) => r.participant))) {
  const w = taskRows.find((r) => r.participant === p && r.condition === 'whatsapp' && r.task === 'W1' && num(r.seconds) !== null);
  const c = taskRows.find((r) => r.participant === p && (r.condition || 'courtpulse') === 'courtpulse' && r.task === 'P1' && num(r.seconds) !== null);
  if (w && c) pairs.push({ p, whatsapp: num(w.seconds), app: num(c.seconds) });
}
if (!pairs.length) console.log('No participant has both a W1 and a P1 time yet.');
else {
  const diff = pairs.map((x) => x.whatsapp - x.app);
  const pct = pairs.map((x) => (100 * (x.whatsapp - x.app)) / x.whatsapp);
  console.log(`n = ${pairs.length}. Mean WhatsApp ${f(mean(pairs.map((x) => x.whatsapp)), 0)} s, mean CourtPulse ${f(mean(pairs.map((x) => x.app)), 0)} s`);
  console.log(`Mean time saved ${f(mean(diff), 0)} s (${f(mean(pct))}%), range ${f(Math.min(...diff), 0)} to ${f(Math.max(...diff), 0)} s`);
  if (pairs.length < 15) console.log('Note: fewer than 15 pairs. Treat the figures as indicative.');
}
