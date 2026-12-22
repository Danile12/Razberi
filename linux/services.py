"""HTTPS operations for explicit previews, OCR data, WebDAV and update notices."""
import base64
import http.client
import ipaddress
import json
import re
import socket
import ssl
from urllib.parse import urlsplit

REPO = 'Danile12/Razberi'
RELEASES = 'https://github.com/' + REPO + '/releases'
LIMITS = {'dav': 12 * 1024**2, 'model': 3500000, 'page': 1048576, 'image': 524288, 'latest': 1048576}


class PublicConnection(http.client.HTTPSConnection):
    def connect(self):
        # Connect to the checked address, keeping the hostname for SNI and verification.
        for family, kind, proto, _, addr in socket.getaddrinfo(self.host, self.port, type=socket.SOCK_STREAM):
            ip = ipaddress.ip_address(addr[0])
            if not ip.is_global or ip.is_multicast:
                continue
            raw = socket.socket(family, kind, proto)
            raw.settimeout(self.timeout)
            try:
                raw.connect(addr)
            except OSError:
                raw.close()
                continue
            self.sock = self._context.wrap_socket(raw, server_hostname=self.host)
            return
        raise OSError('No public HTTPS endpoint')


def fetch(job):
    url = urlsplit(job['url'])
    kind = job['kind']
    limit = LIMITS[kind]
    dav = kind == 'dav'
    if url.scheme != 'https' or not url.hostname or url.username is not None or (
            not dav and url.port not in (443, None)):
        raise ValueError('Invalid HTTPS address')
    cls = http.client.HTTPSConnection if dav else PublicConnection
    connection = cls(url.hostname, url.port, timeout=16, context=ssl.create_default_context())
    target = (url.path or '/') + ('?' + url.query if url.query else '')
    headers = {'User-Agent': 'Razberi-Linux/1.3', 'Accept-Encoding': 'identity'}
    data = None
    if dav:
        headers['Authorization'] = 'Basic ' + job['auth']
        if 'body' in job:
            data = base64.b64decode(job['body'], validate=True)
            tag = job['etag']
            if len(data) > limit or not re.fullmatch(r'\*|"[^"\r\n]+"', tag):
                raise ValueError('Invalid WebDAV upload')
            headers['If-None-Match' if tag == '*' else 'If-Match'] = tag
            headers['Content-Type'] = 'application/octet-stream'
    try:
        connection.request('GET' if data is None else 'PUT', target, data, headers)
        with connection.getresponse() as response:
            body = response.read(limit + 1) if response.status == 200 and data is None else b''
            if len(body) > limit and kind != 'page':
                raise ValueError('Response too large')
            return dict(id=job.get('id'), status=response.status, etag=response.getheader('ETag'),
                        type=response.headers.get_content_type(),
                        body=base64.b64encode(body[:limit]).decode('ascii'))
    finally:
        connection.close()


def latest(version):
    response = fetch(dict(url=f'https://api.github.com/repos/{REPO}/releases/latest', kind='latest'))
    if response['status'] != 200:
        raise OSError('GitHub unavailable')
    meta = json.loads(base64.b64decode(response['body']))
    tag = meta['tag_name']
    if meta['draft'] or meta['prerelease'] or not re.fullmatch(r'v\d{1,5}\.\d{1,5}\.\d{1,5}', tag):
        raise ValueError('Invalid release')
    if tuple(map(int, tag[1:].split('.'))) <= tuple(map(int, version.split('.'))):
        return '', ''
    if not any(a['name'] in ('Razberi-linux.deb', 'Razberi-linux.tar.gz') for a in meta['assets']):
        return '', ''
    return tag[1:], meta.get('body') or ''
