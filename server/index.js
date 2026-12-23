import os from 'node:os';
import { createApp } from './app.js';

const t = createApp();
const port = await t.listen();

const lan = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
console.log('\n  ◷  Twelve đang chạy');
console.log(`     Máy này:      http://localhost:${port}`);
for (const ip of lan) console.log(`     Điện thoại:   http://${ip}:${port}   (cùng Wi-Fi)`);
console.log(`     Dữ liệu:      ${t.config.dataDir}`);
const code = t.bootstrapInvite();
if (code) console.log(`\n  🎟  Chưa có tài khoản nào. Dùng mã mời này để đăng ký người đầu tiên:  ${code}`);
console.log('     (tạo thêm mã gốc: npm run invite)\n');

const stop = async () => { await t.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
