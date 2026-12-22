"""Desktop endpoint for the Android LanClient protocol."""
from base64 import b64encode
from datetime import datetime, timedelta, timezone
import ipaddress
import json
import os
from pathlib import Path
import secrets
import socket
import ssl
import struct
import tempfile
import threading
import time

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from PyQt6.QtNetwork import QNetworkInterface

PRIVATE = tuple(map(ipaddress.ip_network, ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')))
LIMIT = 8 * 1024 * 1024


def addresses():
    result = []
    for interface in QNetworkInterface.allInterfaces():
        if not interface.flags() & QNetworkInterface.InterfaceFlag.IsUp:
            continue
        for entry in interface.addressEntries():
            address = entry.ip().toString()
            if ':' in address or not address:
                continue
            ip = ipaddress.ip_address(address)
            for block in PRIVATE:
                if ip in block:
                    result.append(ipaddress.ip_interface(f'{ip}/{max(block.prefixlen, entry.prefixLength())}'))
    return result


def identity():
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, 'Razberi')])
    now = datetime.now(timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(days=1)).not_valid_after(now + timedelta(days=3650))
            .sign(key, hashes.SHA256()))
    pem = serialization.Encoding.PEM
    return (cert.public_bytes(pem) + key.private_bytes(
        pem, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())).decode('ascii')


def read_frame(stream):
    head = stream.read(4)
    if len(head) != 4:
        raise EOFError
    size, = struct.unpack('!I', head)
    if not 0 < size <= LIMIT:
        raise ValueError
    data = stream.read(size)
    if len(data) != size:
        raise EOFError
    return data.decode('utf-8')


def send_frame(stream, message):
    data = message.encode('utf-8')
    if not 0 < len(data) <= LIMIT:
        raise ValueError
    stream.write(struct.pack('!I', len(data)) + data)
    stream.flush()


def atomic_write(path, data):
    fd, temp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as file:
            file.write(data)
        os.replace(temp, path)
    finally:
        Path(temp).unlink(missing_ok=True)


class PhoneServer:
    def __init__(self, home, request, networks=addresses):
        self.path = home / 'phone.json'
        self.request = request
        self.networks = networks
        self.lock = threading.RLock()
        self.slots = threading.BoundedSemaphore(4)
        self.session = threading.Lock()
        self.clients = set()
        self.listener = self.timer = self.code = self.token = None
        self.problem = ''
        self.last = 0

    def resume(self):
        with self.lock:
            if self.listener or not self.path.exists():
                return
            try:
                saved = json.loads(self.path.read_text(encoding='utf-8'))
                self.start(saved['pem'], saved['token'])
            except Exception:
                self.stop()
                self.problem = 'Не удалось запустить обмен. Проверьте порт 41736 или подключите телефон заново.'

    def command(self, action):
        with self.lock:
            nets = self.networks()
            if action == 'forget':
                self.stop()
                self.path.unlink(missing_ok=True)
            if action == 'pair' and not self.path.exists():
                self.stop()
                if not nets:
                    return {'error': 'Подключите компьютер к домашней сети'}
                self.start(identity(), None)
            return dict(paired=self.path.exists(), code=self.code, last=self.last, problem=self.problem,
                        host=' · '.join(str(net.ip) for net in nets),
                        fingerprint=self.fingerprint if self.code else None)

    def start(self, pem, token):
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        with tempfile.TemporaryDirectory(dir=self.path.parent) as temp:
            path = Path(temp) / 'identity.pem'
            atomic_write(path, pem)
            context.load_cert_chain(path)
        cert = x509.load_pem_x509_certificate(pem.encode('ascii'))
        fp = cert.fingerprint(hashes.SHA256()).hex().upper()
        bind = '127.0.0.1' if self.networks is not addresses else '0.0.0.0'
        server = socket.create_server((bind, 41736), backlog=8)
        server.settimeout(1)
        self.listener = server
        self.token = token
        self.fingerprint = ' '.join(fp[i:i+4] for i in range(0, 16, 4))
        if not token:
            self.code = f'{secrets.randbelow(1000000):06d}'
            self.expires = time.monotonic() + 300
            self.attempts = 0

            def expire():
                with self.lock:
                    if self.listener is server and self.code:
                        self.stop()
            self.timer = threading.Timer(300, expire)
            self.timer.daemon = True
            self.timer.start()
        threading.Thread(target=self.accept, args=(server, context, pem), daemon=True).start()

    def accept(self, server, context, pem):
        while self.listener is server:
            try:
                raw, (ip, _) = server.accept()
            except socket.timeout:
                continue
            except OSError:
                return
            local = raw.getsockname()[0]
            allowed = any(local == str(net.ip) and ipaddress.ip_address(ip) in net.network
                          for net in self.networks())
            if not allowed or not self.slots.acquire(False):
                raw.close()
                continue
            threading.Thread(target=self.serve, args=(server, context, pem, raw), daemon=True).start()

    def serve(self, server, context, pem, raw):
        conn = None
        try:
            raw.settimeout(15)
            raw.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            conn = context.wrap_socket(raw, server_side=True, do_handshake_on_connect=False)
            with self.lock:
                if server is not self.listener:
                    return
                self.clients.add(conn)
            conn.do_handshake()
            with conn.makefile('rwb') as stream:
                auth = read_frame(stream)
                if auth == 'PROBE':
                    return send_frame(stream, 'OK')
                answer = 'DENIED'
                with self.lock:
                    if server is not self.listener:
                        return
                    if auth.startswith('PAIR ') and self.code and time.monotonic() < self.expires:
                        self.attempts += 1
                        if secrets.compare_digest(auth.encode(), ('PAIR ' + self.code).encode()):
                            token = b64encode(secrets.token_bytes(32)).decode()
                            atomic_write(self.path, json.dumps(dict(pem=pem, token=token)))
                            self.token, self.code = token, None
                            self.timer.cancel()
                            answer = 'TOKEN ' + token
                        elif self.attempts >= 5:
                            return self.stop()
                    elif self.token and secrets.compare_digest(auth.encode(), ('AUTH ' + self.token).encode()):
                        answer = 'OK'
                send_frame(stream, answer)
                if answer == 'DENIED' or not self.session.acquire(timeout=3):
                    return
                try:
                    while True:
                        body = read_frame(stream)
                        if server is not self.listener:
                            return
                        if body == 'DONE':
                            self.last = int(time.time() * 1000)
                            return send_frame(stream, 'OK')
                        send_frame(stream, self.request(body))
                finally:
                    self.session.release()
        except (OSError, EOFError, ValueError, RuntimeError):
            pass
        finally:
            with self.lock:
                self.clients.discard(conn)
            if conn:
                conn.close()
            raw.close()
            self.slots.release()

    def stop(self):
        with self.lock:
            if self.timer:
                self.timer.cancel()
            if self.listener:
                self.listener.close()
            for client in self.clients:
                try:
                    client.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
            self.listener = self.code = self.token = None
            self.problem, self.last = '', 0
