// Tạo mã mời gốc (không thuộc về ai) để mời người đầu tiên hoặc người ngoài mạng lưới.  Dùng: npm run invite [số lượng]
import { openDb } from '../server/db.js';
import { loadConfig } from '../server/config.js';
import { newInviteCode } from '../server/util.js';

const db = openDb(loadConfig().dataDir);
const n = Math.min(Math.max(Number(process.argv[2]) || 1, 1), 50);
for (let i = 0; i < n; i++) {
  const code = newInviteCode();
  db.prepare('INSERT INTO invites(code,owner_id,created_at) VALUES(?,NULL,?)').run(code, Date.now());
  console.log(code);
}
db.close();
