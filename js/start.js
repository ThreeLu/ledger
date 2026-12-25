import { unlock } from './vault.js';
try {
  await unlock();
  await import('./main.js');
} catch (error) {
  document.body.textContent = '打开失败，请刷新重试。请勿清除网站数据。' + error.message;
}
