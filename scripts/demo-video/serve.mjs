import { readFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'

const TYPES = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

/** Serves a folder on a free port of this computer only. */
export async function serve(folder) {
  const server = http.createServer(async (request, response) => {
    try {
      // The URL has no `..` left once it is parsed, but an encoded one would still be there.
      const { pathname } = new URL(request.url, 'http://localhost')
      const file = path.join(folder, path.normalize(decodeURIComponent(pathname)))
      const body = await readFile(file)
      response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(body)
    } catch {
      response.writeHead(404).end()
    }
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}
