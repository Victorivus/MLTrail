/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "1" serves the API from MSW in dev (see src/mocks). */
  readonly VITE_MOCK_API?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
