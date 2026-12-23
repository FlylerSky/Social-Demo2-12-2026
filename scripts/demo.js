// npm run demo  → chạy server với dữ liệu mẫu (thư mục data-demo riêng, không đụng dữ liệu thật). Thêm --reset để làm lại từ đầu.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../server/config.js';

process.env.DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data-demo');
if (process.argv.includes('--reset')) fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });

const { createApp } = await import('../server/app.js');
const { seedDemo, DEMO_USERS, DEMO_PASSWORD } = await import('./seed.js');

const t = createApp();
const port = await t.listen();
if (t.db.prepare('SELECT COUNT(*) n FROM users').get().n === 0) {
  process.stdout.write('Đang tạo dữ liệu mẫu… ');
  await seedDemo(`http://127.0.0.1:${port}`, t.db);
  console.log('xong.');
}
const lan = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
console.log('\n  ◷  Twelve (bản demo) đang chạy');
console.log(`     Máy này:      http://localhost:${port}`);
for (const ip of lan) console.log(`     Điện thoại:   http://${ip}:${port}   (cùng Wi-Fi)`);
console.log(`\n  Tài khoản mẫu — mật khẩu chung: ${DEMO_PASSWORD}`);
for (const [, u, name, , priv] of DEMO_USERS) console.log(`     ${(u + '@twelve.test').padEnd(18)} ${name}${priv ? '  (tài khoản riêng tư)' : ''}`);
console.log('\n  Mẹo: mở 2 cửa sổ (một cửa sổ ẩn danh) đăng nhập 2 tài khoản để thử nhắn tin realtime.');
console.log('  Làm lại dữ liệu mẫu từ đầu: npm run demo -- --reset\n');

const stop = async () => { await t.close(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
