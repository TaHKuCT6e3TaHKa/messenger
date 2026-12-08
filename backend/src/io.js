// Единая точка доступа к socket.io из HTTP-маршрутов.
// Нужна, чтобы изменения состава группы сразу доходили до подключённых клиентов.

let ioInstance = null;

function setIo(io) {
  ioInstance = io;
}

function getIo() {
  return ioInstance;
}

module.exports = { setIo, getIo };
