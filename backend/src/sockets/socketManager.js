const socketIo = require('socket.io');
const jwt = require('jsonwebtoken');
const Session = require('../models/Session');
const config = require('../utils/config');

let io;

function initSocket(server) {
  const allowedOrigins = (process.env.CLIENT_URL || 'http://localhost:5173')
    .split(',')
    .map(o => o.trim());

  io = socketIo(server, {
    cors: {
      origin: function(origin, callback) {
        if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
          return callback(null, true);
        }
        return callback(new Error('Socket CORS: origin not allowed'));
      },
      methods: ['GET', 'POST'],
      credentials: true
    },
    pingTimeout: 60000,
    pingInterval: 25000,
    transports: ['websocket', 'polling'],
    // Allow upgrade from polling to websocket
    allowUpgrades: true,
  });

  // Auth middleware
  io.use((socket, next) => {
    const token = socket.handshake.auth.token;
    if (!token) return next(new Error('Authentication required'));
    try {
      const decoded = jwt.verify(token, config.jwtSecret);
      socket.userId = decoded.id;
      socket.userRole = decoded.role;
      next();
    } catch {
      next(new Error('Invalid or expired token'));
    }
  });

  const ownsSession = async (socket, sessionId) => {
    if (socket.userRole !== 'teacher' || typeof sessionId !== 'string') return false;
    try {
      return Boolean(await Session.findOne({ sessionId, teacherId: socket.userId }));
    } catch {
      return false;
    }
  };

  io.on('connection', (socket) => {
    // Private room per account: teachers receive attendance updates here, even
    // for records that arrive after a session has ended.
    socket.join(`user:${socket.userId}`);

    socket.on('teacher:join-session', async ({ sessionId } = {}) => {
      if (await ownsSession(socket, sessionId)) socket.join(`session:${sessionId}`);
    });

    socket.on('student:join-session', ({ sessionId } = {}) => {
      if (typeof sessionId === 'string') socket.join(`session:${sessionId}`);
    });

    socket.on('teacher:end-session', async ({ sessionId } = {}) => {
      if (await ownsSession(socket, sessionId)) {
        io.to(`session:${sessionId}`).emit('session:ended', { sessionId });
      }
    });

    socket.on('error', (err) => {
      console.error('[Socket] Error:', err.message);
    });
  });

  return io;
}

function getIO() { return io; }

function emitAttendanceUpdate(teacherId, data) {
  if (io) io.to(`user:${teacherId}`).emit('session:attendance-update', data);
}

function emitAttendanceRejected(teacherId, data) {
  if (io) io.to(`user:${teacherId}`).emit('session:attendance-rejected', data);
}

function emitNewSession(data) {
  if (io) io.emit('session:new', data);
}

module.exports = { initSocket, getIO, emitAttendanceUpdate, emitAttendanceRejected, emitNewSession };
