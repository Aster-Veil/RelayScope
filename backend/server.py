"""RelayScope local HTTP API. Session sources are read-only. No on-disk index."""
import argparse
from collections import defaultdict
import hashlib
import json
import mimetypes
import sqlite3
import subprocess
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from . import antigravity, codex

FRONTEND = Path(__file__).resolve().parents[1] / 'frontend'
ROOTS = {'gemini': Path.home() / '.gemini/antigravity/brain', 'codex': Path.home() / '.codex'}
READERS = {'gemini': antigravity, 'codex': codex}


def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()


def visible_sessions(nodes):
    """Prune after joining both clients so hidden descendants never become roots."""
    children = defaultdict(list)
    hidden = set()
    for uid, node in nodes.items():
        if node.get('archived'):
            hidden.add(uid)
        if node.get('parent'):
            children[node['parent']].append(uid)
    pending = list(hidden)
    while pending:
        for child in children[pending.pop()]:
            if child not in hidden:
                hidden.add(child)
                pending.append(child)
    return {uid: node for uid, node in nodes.items() if uid not in hidden}


def scan():
    nodes, warnings, edges = {}, [], []
    for key, reader in READERS.items():
        try:
            if key == 'gemini':
                items, edges = reader.catalog(ROOTS[key])
            else:
                items = reader.catalog(ROOTS[key])
            nodes.update((node['id'], node) for node in items)
        except (OSError, sqlite3.Error, ValueError, KeyError) as exc:
            warnings.append(f'{key} 数据暂不可用 · {exc}')
    for edge in edges:
        child = nodes.get(edge['id'])
        if not child:
            parent = nodes[edge['parent']]
            parent['note'] = (parent.get('note', '') + f" 未找到关联会话 {edge['id']}。").strip()
            continue
        if child.get('parent') and child['parent'] != edge['parent']:
            warnings.append(f"会话 {child['id']} 有多条父会话记录，请核对原始日志。")
            continue
        child.update({k: v for k, v in edge.items() if k != 'title'})
        cancel = edge.get('cancellation')
        if cancel and child['status'] in ('running', 'unknown') and child.get('turnStarted'):
            end, step = cancel
            if end >= child['turnStarted']:
                child.update(status='interrupted', duration=end - child['turnStarted'],
                             note=f"Antigravity 步骤 {step} 明确取消了外层任务，Codex 末轮未记录结束。",
                             evidence=f"{edge['evidence']} · 步骤 {step} 取消回执")
        if edge.get('title') and child['title'] == 'Antigravity 对话':
            child['title'] = edge['title']
    nodes = visible_sessions(nodes)
    public = [{k: v for k, v in n.items() if k not in ('path', 'segments')} for n in nodes.values()]
    return nodes, encode(dict(nodes=public, warnings=warnings))


class Store:
    def __init__(self):
        self.lock = threading.Lock()
        self.expires = 0
        self.nodes = {}

    def catalog(self):
        with self.lock:
            if time.monotonic() >= self.expires:
                self.nodes, self.body = scan()
                self.etag = '"' + hashlib.sha256(self.body).hexdigest() + '"'
                self.expires = time.monotonic() + 1.5
            return self.body, self.etag


def local_path(value, node):
    if value.startswith('file://'):
        value = unquote(urlsplit(value).path)
    if value.startswith('~/'):
        value = str(Path.home() / value[2:])
    path = (Path(node['cwd']) / value).resolve(strict=True)
    if not any(path.is_relative_to(base) for base in [Path.home(), Path('/private/tmp')]):
        raise PermissionError()
    return path


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, code, body=b'', mime='application/json', etag=None):
        self.send_response(code)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        self.send_header('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'")
        if etag:
            self.send_header('ETag', etag)
        self.end_headers()
        if body:
            self.wfile.write(body)

    def route(self):
        host = f'127.0.0.1:{self.server.server_port}'
        if (self.headers.get('Host') != host or self.headers.get('Origin', 'http://' + host) != 'http://' + host
                or self.headers.get('Sec-Fetch-Site', 'none') not in ('none', 'same-origin')):
            return self.send(403)
        request = urlsplit(self.path)
        route = request.path
        if self.command == 'POST' and route != '/api/reveal':
            return self.send(405)
        if not route.startswith('/api/'):
            path = (FRONTEND / (unquote(route[1:]) or 'index.html')).resolve()
            if not path.is_relative_to(FRONTEND) or not path.is_file():
                return self.send(404)
            return self.send(200, path.read_bytes(), mimetypes.guess_type(path)[0] or 'application/octet-stream')
        if route != '/api/image' and self.headers.get('X-RelayScope') != '1':
            return self.send(403)
        store = self.server.store
        if route == '/api/catalog':
            body, tag = store.catalog()
            if tag == self.headers.get('If-None-Match'):
                return self.send(304, etag=tag)
            return self.send(200, body, etag=tag)
        args = {k: v[0] for k, v in parse_qs(request.query).items()}
        store.catalog()
        node = store.nodes[args['id']]
        reader, root = READERS[node['kind']], ROOTS[node['kind']]
        if route == '/api/session':
            return self.send(200, encode(reader.detail(root, node)))
        if route == '/api/tool':
            return self.send(200, encode(dict(text=reader.tool(root, node, args['event']))))
        if route == '/api/image':
            path = local_path(args['path'], node)
            if path.suffix.lower() not in ('.jpg', '.jpeg', '.webp', '.png', '.gif', '.avif') or not path.is_file():
                return self.send(403)
            return self.send(200, path.read_bytes(), mimetypes.guess_type(path)[0] or 'image/avif')
        if route == '/api/reveal' and self.command == 'POST' and sys.platform == 'darwin':
            path = local_path(args['path'], node)
            subprocess.run(['/usr/bin/open', '-R', str(path)], check=True, timeout=5)
            return self.send(200, b'{}')
        self.send(404)

    def do_GET(self):
        try:
            self.route()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except PermissionError:
            self.send(403, encode(dict(error='没有权限读取该位置。')))
        except (KeyError, FileNotFoundError, NotADirectoryError):
            self.send(404, encode(dict(error='记录或文件不存在，可能已移动。')))
        except (sqlite3.Error, OSError, ValueError, subprocess.SubprocessError) as exc:
            self.send(503, encode(dict(error=str(exc))))

    do_POST = do_GET


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=4765)
    parser.add_argument('--open', action='store_true')
    args = parser.parse_args()
    url = f'http://127.0.0.1:{args.port}/'
    try:
        server = ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
    except OSError as e:
        if args.open:
            from http.client import HTTPConnection
            conn = HTTPConnection('127.0.0.1', args.port, timeout=2)
            conn.request('GET', '/')
            if b'<title>RelayScope' in conn.getresponse().read(2048):
                webbrowser.open(url)
                return
        raise SystemExit(f'无法启动 {url} · {e}')
    server.store = Store()
    print(f'RelayScope  {url}   按 Control + C 停止', flush=True)
    if args.open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
