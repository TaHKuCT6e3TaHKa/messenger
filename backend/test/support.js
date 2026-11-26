// Общая настройка тестов: изолированные каталоги и предсказуемые ключи.
// ВАЖНО: вызывать ДО require('../src/...'), иначе config прочитает backend/.env.

const fs = require('fs');
const os = require('os');
const path = require('path');

function useTempEnv(prefix = 'messenger-test-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  process.env.DATA_DIR = path.join(root, 'data');
  process.env.UPLOADS_DIR = path.join(root, 'uploads');
  process.env.JWT_SECRET = 'a1'.repeat(32);
  process.env.MASTER_KEY = 'b2'.repeat(32);
  process.env.RATE_LIMIT_DISABLED = '1';
  process.env.NTFY_URL = '';
  process.env.NTFY_TOKEN = '';
  process.env.NTFY_GROUP_TOPIC = '';
  return root;
}

function makeClient(baseUrl) {
  return async function api(pathname, { method = 'GET', token, body } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: response.status, body: json, text, headers: response.headers };
  };
}

module.exports = { useTempEnv, makeClient };
