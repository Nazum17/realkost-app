/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 'on' = tampilkan foto contoh berlabel untuk data dummy (default: hanya saat development). */
  readonly VITE_SAMPLE_PHOTOS?: string;
}
