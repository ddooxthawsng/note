declare const __dirname: string

declare module 'node:path' {
  const path: {
    resolve: (...paths: string[]) => string
    join: (...paths: string[]) => string
    relative: (from: string, to: string) => string
  }
  export default path
}

declare module 'node:fs' {
  interface Dirent {
    name: string
    isDirectory(): boolean
    isFile(): boolean
  }
  const fs: {
    existsSync: (path: string) => boolean
    readdirSync: (path: string, options: { withFileTypes: true }) => Dirent[]
    readFileSync: (path: string, encoding: 'utf-8') => string
    writeFileSync: (path: string, data: string, encoding: 'utf-8') => void
  }
  export default fs
}

declare module 'node:crypto' {
  interface Hash {
    update(data: string): Hash
    digest(encoding: 'hex'): string
  }
  const crypto: {
    createHash: (algorithm: 'sha256') => Hash
  }
  export default crypto
}
