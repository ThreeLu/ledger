// 四个站点共用设备口令。每项用独立随机 IV 加密，存储键名也参与认证。
const META = 'home-vault-v1';
const PREFIX = 'vault1.';
const owned = k => /^(inventory|ledger|life|story)-/.test(k);
const app = 'ledger';
const bytes = new TextEncoder();
function base64(data) {
  const a = new Uint8Array(data);
  let s = '';
  for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode(...a.subarray(i, i + 8192));
  return btoa(s);
}
const decode = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export async function derive(pass, salt) {
  const raw = await crypto.subtle.importKey('raw', bytes.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: decode(salt), iterations: 600000, hash: 'SHA-256' },
    raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export const randomSalt = () => base64(crypto.getRandomValues(new Uint8Array(16)));
export async function seal(key, name, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const result = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bytes.encode(name) }, key, bytes.encode(text));
  return PREFIX + base64(iv) + '.' + base64(result);
}
export async function openBox(key, name, value) {
  if (!value.startsWith(PREFIX)) throw Error('格式不正确');
  const [, iv, data] = value.split('.');
  return new TextDecoder().decode(await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: decode(iv), additionalData: bytes.encode(name),
  }, key, decode(data)));
}

let key, meta, closed = false;
const values = new Map(), pending = new Map(), failed = new Set();
function active() {
  if (closed || !key || localStorage.getItem(META) !== meta) throw Error('请重新解锁');
}
export const storage = {
  getItem(name) {
    active();
    if (!name.startsWith(app + '-') && !enabled('bridge')) return null;
    return values.get(name) ?? null;
  },
  setItem(name, text) {
    active();
    values.set(name, text);
    const task = seal(key, name, text).then(box => {
      if (pending.get(name) !== task) return;
      active();
      localStorage.setItem(name, box);
      failed.delete(name);
    }).catch(() => {
      if (closed) return;
      failed.add(name);
      if (!name.endsWith('-cache')) alert('本机保存失败，请勿关闭页面。请检查浏览器可用空间并确认同步完成。');
    }).finally(() => { if (pending.get(name) === task) pending.delete(name); });
    pending.set(name, task);
  },
  removeItem(name) {
    active();
    pending.delete(name);
    failed.delete(name);
    values.delete(name);
    localStorage.removeItem(name);
  },
};
export async function flush() {
  while (pending.size) await Promise.all([...pending.values()]);
}
const pref = name => app + '-privacy-' + name;
export const enabled = name => storage.getItem(pref(name)) === 'yes';
export function checkRepo(repo, connecting = false) {
  if (!/^[\w-]+\/[\w.-]+$/.test(repo) || /\/(\.|\.\.)$/.test(repo)) throw Error('请检查仓库名');
  const own = JSON.parse(storage.getItem(app + '-settings') || '{}').repo || 'ThreeLu/' + (app === 'ledger' ? 'finance' : app) + '-data';
  if (!connecting && repo !== own && !enabled('bridge')) throw Error('请先在设置中允许跨站访问');
}
function clearSession() {
  for (const k of Object.keys(sessionStorage)) if (owned(k) || k === 'after-login') sessionStorage.removeItem(k);
}
function restart() {
  closed = true;
  key = null;
  values.clear();
  clearSession();
  document.body.replaceChildren();
  history.replaceState(null, '', location.pathname + '#/settings');
  location.reload();
}
export async function logoutAll() {
  await flush();
  active();
  const queues = () => JSON.stringify(Object.keys(localStorage).filter(n => owned(n) && n.endsWith('-queue')).sort().map(n => [n, localStorage.getItem(n)]));
  const snapshot = queues();
  for (const k of Object.keys(localStorage).filter(k => owned(k) && k.endsWith('-queue'))) {
    try {
      const q = JSON.parse(await openBox(key, k, localStorage.getItem(k)));
      if (q.items.length) return alert('还有未上传的记录，请先打开相应网站完成同步。');
    } catch { return alert('无法确认待上传记录，已取消退出。'); }
  }
  if (pending.size) return alert('正在写入，请稍后重试。');
  if (failed.size && [...failed].some(n => !n.endsWith('-cache'))) return alert('本机有未保存的内容，已取消退出。');
  if (!confirm('退出当前浏览器内的四个网站？将删除设备口令、令牌、缓存和本地草稿。已上传的记录保留。其他浏览器和独立安装的应用需分别退出。')) return;
  active();
  if (pending.size || snapshot !== queues()) return alert('其他页面正在同步，请稍后再试。');
  closed = true;
  localStorage.removeItem(META);
  for (const k of Object.keys(localStorage).filter(owned)) localStorage.removeItem(k);
  await window.caches?.delete('photos-v1').catch(() => {});
  try {
    const regs = await navigator.serviceWorker?.getRegistrations() || [];
    for (const reg of regs) {
      if (!/^\/(inventory|ledger|life|story)\/$/.test(new URL(reg.scope).pathname)) continue;
      for (const notification of await reg.getNotifications()) notification.close();
      const sub = await reg.pushManager?.getSubscription();
      if (sub) await sub.unsubscribe();
    }
  } catch { alert('本机记录已清除。请在系统设置中检查通知权限。'); }
  restart();
}
export function privacyCard(h) {
  const toggle = (name, label) => h('label', { class: 'switch-row' }, h('input', {
    type: 'checkbox', checked: enabled(name), onchange: async e => {
      storage.setItem(pref(name), e.target.checked ? 'yes' : 'no');
      await flush();
      if (!failed.size) location.reload();
    },
  }), label);
  return h('section', { class: 'card' }, h('h2', {}, '隐私与安全'),
    h('p', { class: 'small' }, '本机记录已加密。闲置 5 分钟自动锁定。请为各站使用仅授权对应私有仓库的独立令牌。'),
    toggle('bridge', '允许本站联动其他站点并使用其令牌（重新加载）'),
    app !== 'story' ? toggle('profile', '允许联动时向 DeepSeek 附上个人简介') : null,
    toggle('ai', '允许本站向 DeepSeek 发送功能所需的记录和对话'),
    h('button', { class: 'secondary', onclick: () => lock() }, '立即锁定'));
}

let last = Date.now(), locking;
function gate(create, verify) {
  const dialog = document.createElement('dialog');
  dialog.className = 'device-lock';
  dialog.innerHTML = '<form><h2></h2><p></p><input type="password" aria-label="设备口令" required><input type="password" aria-label="确认设备口令"><p role="alert"></p><button></button></form>';
  const [pass, again] = dialog.querySelectorAll('input');
  pass.autocomplete = create ? 'new-password' : 'current-password';
  pass.placeholder = '设备口令';
  again.autocomplete = 'new-password';
  again.placeholder = '再输入一次';
  again.hidden = !create;
  const btn = dialog.querySelector('button');
  dialog.querySelector('h2').textContent = create ? '设置设备口令' : '已锁定';
  dialog.querySelector('p').textContent = create
    ? '同一浏览器里的四个网站共用此口令。请用至少 12 位的独立长口令，保存到密码管理器。设置后会加密已有本地记录。忘记口令将无法恢复未同步的内容。'
    : '请输入本机口令以打开记录。';
  btn.textContent = create ? '加密并继续' : '解锁';
  dialog.oncancel = e => e.preventDefault();
  document.body.append(dialog);
  dialog.showModal();
  pass.focus();
  return new Promise(resolve => {
    dialog.querySelector('form').onsubmit = async e => {
      e.preventDefault();
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        if (create && (pass.value.trim().length < 12 || pass.value !== again.value)) throw Error('请两次输入相同的口令，至少 12 位');
        await verify(pass.value);
        dialog.close(); dialog.remove(); last = Date.now(); resolve();
      } catch (err) {
        dialog.querySelector('[role=alert]').textContent = err.name === 'QuotaExceededError' ? '空间不足，请释放空间后重试，勿清除网站数据。' :
          err.name === 'OperationError' ? '设备口令不正确或记录已损坏' : err.message;
      } finally { btn.disabled = false; }
    };
  });
}
async function verify(pass) {
  const m = JSON.parse(meta);
  const candidate = await derive(pass, m.salt);
  await openBox(candidate, META, m.check);
  return candidate;
}
function lock() {
  if (!locking) locking = gate(false, verify).finally(() => { locking = null; });
}
export async function unlock() {
  if (!crypto.subtle) throw Error('请通过 HTTPS 打开本网站');
  meta = localStorage.getItem(META);
  window.addEventListener('storage', e => {
    if (e.key === META || e.key === null) restart();
    else if (key && e.key && owned(e.key) && (e.key.endsWith('-settings') || e.key.includes('-privacy-'))) location.reload();
  });
  clearSession();
  await window.caches?.delete('photos-v1').catch(() => {});
  await gate(!meta, async pass => {
    if (!meta) {
      const salt = randomSalt();
      const candidate = await derive(pass, salt);
      const check = await seal(candidate, META, 'ready');
      if (localStorage.getItem(META)) throw Error('另一页已创建口令，请刷新');
      localStorage.setItem(META, JSON.stringify({ salt, check }));
      meta = localStorage.getItem(META);
    }
    key = await verify(pass);
    // 先处理队列和令牌。空间不足时仅放弃可从远端重建的缓存。
    for (const name of Object.keys(localStorage).filter(owned).sort((a,b) => Number(a.endsWith('-cache')) - Number(b.endsWith('-cache')))) {
      const raw = localStorage.getItem(name);
      if (raw === null) continue;
      if (name.endsWith('-api-base') || name === 'story-profile') { storage.removeItem(name); continue; }
      const encrypted = raw.startsWith(PREFIX);
      const text = encrypted ? await openBox(key, name, raw) : raw;
      values.set(name, text);
      if (!encrypted) {
        const box = await seal(key, name, raw);
        active();
        if (localStorage.getItem(name) !== raw) throw Error('记录刚刚改变，请刷新');
        try { localStorage.setItem(name, box); }
        catch (err) {
          if (!name.endsWith('-cache') || err.name !== 'QuotaExceededError') throw err;
          localStorage.removeItem(name);
        }
      }
    }
  });
  const check = () => { if (Date.now() - last >= 300000) lock(); };
  for (const event of ['pointerdown', 'keydown', 'input', 'scroll']) window.addEventListener(event, () => { check(); if (!locking) last = Date.now(); }, true);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', check);
  window.addEventListener('beforeunload', e => { if (pending.size) { e.preventDefault(); e.returnValue = ''; } });
  setInterval(check, 5000);
}
