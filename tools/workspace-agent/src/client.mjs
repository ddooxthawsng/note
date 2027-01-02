import { apiOrigin } from './state.mjs'
import { createHash, randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { request as httpsRequest } from 'node:https'
import { request as httpRequest } from 'node:http'
import { isUtf8 } from 'node:buffer'


export function client(origin, token) {
  return async (path, body) => {
    const response = await fetch(origin + '/api/workspace/machine/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error', signal: AbortSignal.timeout(12000),
    })
    if (!response.ok) {
      const error = new Error('Workspace HTTP ' + response.status)
      error.status = response.status
      throw error
    }
    return response.json()
  }
}

// RFC 6455 client for small text notifications only. HTTP handles TLS and header parsing.
export function connectSocket(url, token) {
  const endpoint = new URL(url)
  const origin = apiOrigin(endpoint.origin.replace(/^ws/, 'http'))
  const key = randomBytes(16).toString('base64')
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
  const ws = new EventEmitter()
  let socket, ended = false, buffer = Buffer.alloc(0), fragments = null
  const request = (origin.startsWith('https:') ? httpsRequest : httpRequest)(origin + endpoint.pathname + endpoint.search, {
    agent: false,
    headers: {
      Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key,
      ...(token && { Authorization: 'Bearer ' + token }),
    },
  })
  const timeout = setTimeout(() => finish(), 12000)
  function send(opcode, data) {
    if (!socket || ended || data.length > 125) return
    const mask = randomBytes(4)
    const frame = Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | data.length]), mask, data])
    for (let i = 0; i < data.length; i++) frame[i + 6] ^= mask[i % 4]
    socket.write(frame)
  }
  function finish(code = 1006, reply) {
    if (ended) return
    clearTimeout(timeout)
    if (reply) send(8, reply)
    ended = true
    if (socket && reply) {
      socket.end()
      socket.setTimeout(1000, () => socket.destroy())
    } else {
      socket?.destroy()
      request.destroy()
    }
    ws.emit('close', code)
  }
  function receive(chunk) {
    buffer = Buffer.concat([buffer, chunk])
    while (!ended && buffer.length >= 2) {
      const fin = buffer[0] & 128
      const opcode = buffer[0] & 15
      let length = buffer[1], offset = 2
      if ((buffer[0] & 112) || length >= 127 || (opcode >= 8 && (!fin || length > 125))) return finish(1002)
      if (length === 126) {
        if (buffer.length < 4) return
        length = buffer.readUInt16BE(2)
        if (length < 126) return finish(1002)
        offset = 4
      }
      if (buffer.length < offset + length) return
      const data = buffer.subarray(offset, offset + length)
      buffer = buffer.subarray(offset + length)
      if (opcode === 8) {
        if (length === 1) return finish(1002)
        return finish(length ? data.readUInt16BE(0) : 1005, data)
      }
      if (opcode === 9) { send(10, data); continue }
      if (opcode === 10) continue
      if (opcode !== (fragments ? 0 : 1)) return finish(1002)
      if ((fragments?.length ?? 0) + length > 65535) return finish(1009)
      fragments = fragments ? Buffer.concat([fragments, data]) : data
      if (!fin) continue
      if (!isUtf8(fragments)) return finish(1007)
      const text = fragments.toString()
      fragments = null
      ws.emit('message', text)
    }
  }
  request.on('error', () => finish())
  request.on('response', response => {
    response.destroy()
    finish(response.statusCode === 401 || response.statusCode === 403 ? 4001 : 1006)
  })
  request.on('upgrade', (response, stream, head) => {
    const headers = response.headers
    if (ended || response.statusCode !== 101 || headers.upgrade?.toLowerCase() !== 'websocket'
        || !/\bupgrade\b/i.test(headers.connection) || headers['sec-websocket-accept'] !== accept
        || headers['sec-websocket-extensions'] || headers['sec-websocket-protocol']) {
      stream.destroy()
      return finish(1002)
    }
    clearTimeout(timeout)
    socket = stream
    stream.on('error', () => finish()).on('close', () => finish()).on('data', receive)
    ws.emit('open')
    if (head.length) receive(head)
  })
  ws.send = text => send(1, Buffer.from(text))
  ws.close = () => finish(1000, Buffer.from([3, 232]))
  request.end()
  return ws
}
