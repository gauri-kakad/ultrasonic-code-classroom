import { io } from 'socket.io-client'

let socket = null

// Empty means "same address as the page".
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || undefined

const reconnectNow = () => { if (socket && !socket.connected) socket.connect() }

export const connectSocket = (token) => {
  // Already connected — reuse
  if (socket?.connected && socket.auth?.token === token) return socket

  // Disconnect stale socket
  disconnectSocket()

  socket = io(SOCKET_URL, {
    auth: { token },
    transports: ['websocket', 'polling'],
    // Keep trying forever, backing off exponentially up to 30 s.
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 30000,
    randomizationFactor: 0.5,
    timeout: 20000,
  })

  socket.on('disconnect', (reason) => {
    // The client does not retry by itself when the server closes the link.
    if (reason === 'io server disconnect') socket?.connect()
  })
  socket.on('connect_error', (err) => {
    console.warn('[Socket] Connection error:', err.message)
  })
  window.addEventListener('online', reconnectNow)

  return socket
}

export const getSocket = () => socket

export const disconnectSocket = () => {
  window.removeEventListener('online', reconnectNow)
  if (socket) {
    socket.disconnect()
    socket = null
  }
}

export default { connectSocket, getSocket, disconnectSocket }
