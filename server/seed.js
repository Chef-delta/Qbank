// npm run seed  -> uploads questions.json to Firestore (safe to re-run, same ids are overwritten)
import fs from 'fs';
import { db } from './firebase.js';
const qs = JSON.parse(fs.readFileSync(new URL('./questions.json', import.meta.url)));
for (let i = 0; i < qs.length; i += 400) {
  const b = db.batch();
  qs.slice(i, i + 400).forEach(({ id, ...q }) => b.set(db.collection('questions').doc(id), q));
  await b.commit();
}
console.log('Seeded', qs.length, 'questions'); process.exit(0);
