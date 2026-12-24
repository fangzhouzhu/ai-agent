import { lookup } from 'node:dns'
import { isIP } from 'node:net'
import ipaddr from 'ipaddr.js'
import { Agent } from 'undici'
import type { McpScope } from '../../shared/extensions'

export function publicAddress(address: string) {
  if (!isIP(address) || address === '168.63.129.16') return false
  const ip = ipaddr.parse(address)
  if (ip.range() !== 'unicast') return false
  if (ip instanceof ipaddr.IPv4) return true
  return ip.match(ipaddr.IPv6.parse('2000::'), 3) &&
    !ip.match(ipaddr.IPv6.parse('2001::'), 23) &&
    !ip.match(ipaddr.IPv6.parse('3fff::'), 20)
}

export function endpoint(raw: string, scope: McpScope = 'local') {
  let url: URL
  try { url = new URL(raw) } catch { throw new Error('请输入完整的 MCP 地址。') }
  if (!/^https?:\/\/[^/]/i.test(raw) || /[\\?#@\s]/.test(raw) || url.username || url.password || raw.length > 2048)
    throw new Error('请使用 HTTP 或 HTTPS 地址，不要包含凭据、查询参数或片段。')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (scope === 'local') {
    if (!['127.0.0.1', '::1'].includes(host) || url.protocol !== 'http:' || !url.port)
      throw new Error('本机服务请使用 http://127.0.0.1:端口/mcp。')
  } else if (scope === 'lan') {
    if (!isIP(host) || !['private', 'uniqueLocal'].includes(ipaddr.parse(host).range()))
      throw new Error('局域网服务请直接填写私有 IP 地址。')
  } else if (scope === 'public') {
    if (url.protocol !== 'https:') throw new Error('公网 MCP 必须使用 HTTPS。')
    if (isIP(host) ? !publicAddress(host) : !host.includes('.') || host.endsWith('.') || /\.(local|localhost|internal|home\.arpa)$/i.test(host))
      throw new Error('公网 MCP 需要公网域名或公网 IP。')
  } else throw new Error('未知的 MCP 连接类型。')
  return url
}

// Validate the actual socket lookup, including every reconnect. Never resolve a
// checked name a second time. Literal IPs bypass lookup and are checked above.
export function mcpDispatcher() {
  return new Agent({
    maxResponseSize: 2 * 1024 * 1024,
    connect: {
      rejectUnauthorized: true,
      lookup(host, options, done) {
        lookup(host, { all: true }, (error, records) => {
          if (error) return done(error, '', 0)
          if (!records.length || !records.every(record => publicAddress(record.address)))
            return done(Object.assign(new Error('非公网地址'), { code: 'MCP_PRIVATE' }), '', 0)
          if (options.all) return done(null, records)
          const record = records.find(r => !options.family || r.family === options.family)
          if (!record) return done(new Error('没有可用的公网地址'), '', 0)
          done(null, record.address, record.family)
        })
      },
    },
  })
}

export function approvalPreview(url: string, args: Record<string, unknown>) {
  const data = JSON.stringify(args, null, 2).replace(/[\u202a-\u202e\u2066-\u2069]/g,
    char => '\\u' + char.charCodeAt(0).toString(16))
  const sensitive = /password|passwd|secret|token|api[_-]?key|authorization|cookie|private.key|密码|密钥|bearer\s|sk-[\w-]{12,}|[\w.+-]{1,64}@[\w.-]{1,255}\.\w+|1[3-9]\d{9}/i.test(data)
  const warning = sensitive ? '警告：参数可能包含凭据或个人信息，请核对后再发送。\n' : ''
  const http = endpointIsPlainLan(url) ? '局域网 HTTP 明文传输。\n' : ''
  return url + '\n' + http + warning + '以下参数将发送给该服务，可能触发读写操作。结果将发给当前模型。\n' + data
}

function endpointIsPlainLan(url: string) {
  const parsed = new URL(url)
  return parsed.protocol === 'http:' && !['127.0.0.1', '[::1]'].includes(parsed.hostname)
}
