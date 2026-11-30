import admin from 'firebase-admin';
import fs from 'fs';

const raw = process.env.FIREBASE_SERVICE_ACCOUNT
  || (fs.existsSync(new URL('./serviceAccount.json', import.meta.url))
      ? fs.readFileSync(new URL('./serviceAccount.json', import.meta.url), 'utf8')
      : null);
if (!raw) throw new Error('No Firebase key: set FIREBASE_SERVICE_ACCOUNT or add server/serviceAccount.json');

admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
export const db = admin.firestore();
export const FieldValue = admin.firestore.FieldValue;