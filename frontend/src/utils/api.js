import axios from 'axios'

// '/api' means "same address as the page" (local dev and ngrok use the Vite
// proxy). Production sets VITE_API_URL to the Render backend.
const API_URL = import.meta.env.VITE_API_URL || '/api'

export const absoluteApiUrl = () => new URL(API_URL, window.location.origin).href.replace(/\/$/, '')

const api = axios.create({
  baseURL: API_URL,
  headers: { 'Content-Type': 'application/json' },
  timeout: 15000, // 15 second timeout
})

// Attach JWT token to every request
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
}, (error) => Promise.reject(error))

// Handle responses globally
api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.code === 'ECONNABORTED') {
      err.message = 'Request timed out. Check your internet connection.'
    }
    // A failed sign-in also returns 401; only an expired session redirects.
    // Saved attendance records stay on the phone either way.
    if (err.response?.status === 401 && !err.config?.url?.startsWith('/auth/')) {
      localStorage.removeItem('token')
      localStorage.removeItem('user')
      window.location.href = '/login'
    }
    if (err.response?.status === 429) {
      err.message = 'Too many requests. Please wait a moment and try again.'
    }
    if (!err.response && err.message === 'Network Error') {
      err.message = 'Cannot reach server. Check your connection or try again.'
    }
    return Promise.reject(err)
  }
)

export default api
