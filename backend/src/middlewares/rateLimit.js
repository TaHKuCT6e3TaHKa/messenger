// Простой in-memory rate limiter без внешних зависимостей.
// Задача — не дать перебирать пароли и заливать файлы пачками; для одного инстанса
// этого достаточно (при нескольких инстансах нужен общий стор, например Redis).

function createRateLimiter({ windowMs = 60_000, max = 60, message = 'Слишком много запросов, попробуйте позже', keyFn } = {}) {
  const hits = new Map(); // key -> { count, resetAt }

  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
  }, Math.max(windowMs, 1000));
  if (typeof timer.unref === 'function') timer.unref();

  // В тестах лимиты отключаются через env, чтобы сценарии не упирались в 429.
  if (process.env.RATE_LIMIT_DISABLED === '1') {
    const passThrough = (req, res, next) => next();
    passThrough.reset = () => {};
    return passThrough;
  }

  function middleware(req, res, next) {
    const key = keyFn
      ? keyFn(req)
      : `${req.ip || req.socket?.remoteAddress || 'unknown'}|${req.baseUrl || ''}${req.path || ''}`;
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;

    const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - entry.count)));

    if (entry.count > max) {
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ error: message });
    }
    next();
  }

  middleware.reset = () => hits.clear();
  return middleware;
}

// Лимит «сообщений в секунду» для сокета: считаем отметки времени в окне.
function createSocketLimiter({ windowMs = 5000, max = 15 } = {}) {
  const events = [];
  return function allow() {
    const now = Date.now();
    while (events.length && now - events[0] > windowMs) events.shift();
    if (events.length >= max) return false;
    events.push(now);
    return true;
  };
}

module.exports = { createRateLimiter, createSocketLimiter };
