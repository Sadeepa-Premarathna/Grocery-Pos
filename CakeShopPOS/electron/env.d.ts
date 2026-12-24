/// <reference types="vite/client" />

/** Build-time variables for the Electron main process (electron-vite, from .env). */
interface ImportMetaEnv {
  readonly MAIN_VITE_GEMINI_API_KEY?: string
}
