// Точка входа: HTTP + socket.io + корректное завершение.
const { PORT, CORS_ORIGINS } = require('./config');

const http = require('http');
const { Server } = require('socket.io');

const app = require('./app');
const db = require('./db');
const { initSockets } = require('./sockets');
const { setIo } = require('./io');

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: CORS_ORIGINS, methods: ['GET', 'POST'] },
  maxHttpBufferSize: 1e7,
});

// Маршруты групп сообщают клиентам об изменениях состава через HTTP.
setIo(io);

initSockets(io);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[server] listening on 0.0.0.0:${PORT}`);
});

// Без этого при остановке оставался грязный WAL и висящие соединения.
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] ${signal} received, shutting down`);

  const finish = () => {
    try {
      db.close();
    } catch (e) {
      console.error('[server] db close failed:', e.message);
    }
    process.exit(0);
  };

  io.close();
  server.close(finish);
  setTimeout(finish, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
