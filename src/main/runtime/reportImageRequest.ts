import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request as httpRequest, type RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';

export function isPublicImageAddress(address: string): boolean {
  const value = address.toLowerCase().replace(/^\[|\]$/g, '');
  if (isIP(value) === 4) {
    const [a, b] = value.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)));
  }
  return /^[23][0-9a-f]{3}:/.test(value) && !value.startsWith('2001:db8:');
}

/** Validate and pin DNS for every redirect without sharing browser cookies or credentials. */
export function requestReportImage(raw: string, headers: Record<string, string>, signal: AbortSignal): Promise<Response> {
  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || /^(localhost|.*\.localhost|.*\.local)$/i.test(host) || (isIP(host) && !isPublicImageAddress(host))) throw new Error('不读取本地或内网图片');
  return new Promise((resolve, reject) => {
    const options: RequestOptions & { autoSelectFamily: boolean } = {
      headers, signal, autoSelectFamily: false,
      lookup: (_host, _options, callback) => {
        lookup(host, { all: true }).then(addresses => {
          if (!addresses.length || addresses.some(item => !isPublicImageAddress(item.address))) callback(new Error('不读取本地或内网图片'), '', 4);
          else callback(null, addresses[0].address, addresses[0].family);
        }, error => callback(error, '', 4));
      },
    };
    const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, options, response => {
      const responseHeaders = new Headers();
      for (const [key, value] of Object.entries(response.headers)) if (value !== undefined) responseHeaders.set(key, Array.isArray(value) ? value.join(', ') : value);
      const status = response.statusCode || 500;
      if ([204, 205, 304].includes(status)) response.resume();
      resolve(new Response([204, 205, 304].includes(status) ? null : Readable.toWeb(response) as ReadableStream<Uint8Array>, { status, headers: responseHeaders }));
    });
    request.on('error', reject);
    request.end();
  });
}
