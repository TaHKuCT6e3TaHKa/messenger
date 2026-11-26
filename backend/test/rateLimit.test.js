const { test } = require('node:test');
const assert = require('node:assert/strict');

const { useTempEnv } = require('./support');
useTempEnv('messenger-rate-');
process.env.RATE_LIMIT_DISABLED = '0';

const { createRateLimiter, createSocketLimiter } = require('../src/middlewares/rateLimit');

function fakeRes() {
  return {
    headers: {},
    statusCode: 200,
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('лимитер пропускает в пределах лимита и отдаёт 429 сверх него', () => {
  const limiter = createRateLimiter({ windowMs: 60_000, max: 2 });
  const req = { ip: '10.0.0.1', baseUrl: '/api/auth', path: '/login', query: {} };

  let passed = 0;
  for (let i = 0; i < 2; i++) {
    const res = fakeRes();
    limiter(req, res, () => { passed += 1; });
    assert.equal(res.statusCode, 200);
  }
  assert.equal(passed, 2);

  const res = fakeRes();
  limiter(req, res, () => { passed += 1; });
  assert.equal(res.statusCode, 429);
  assert.match(res.body.error, /Слишком много/);
  assert.equal(passed, 2);
  assert.ok(res.headers['Retry-After']);
});

test('разные клиенты считаются отдельно', () => {
  const limiter = createRateLimiter({ windowMs: 60_000, max: 1 });
  const make = (ip) => ({ ip, baseUrl: '/api/auth', path: '/login', query: {} });

  const first = fakeRes();
  limiter(make('10.0.0.2'), first, () => {});
  assert.equal(first.statusCode, 200);

  const second = fakeRes();
  limiter(make('10.0.0.3'), second, () => {});
  assert.equal(second.statusCode, 200);
});

test('лимит сокета считает сообщения в окне', () => {
  const allow = createSocketLimiter({ windowMs: 60_000, max: 2 });
  assert.equal(allow(), true);
  assert.equal(allow(), true);
  assert.equal(allow(), false);
});
