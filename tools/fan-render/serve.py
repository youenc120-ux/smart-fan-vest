"""算控制頁的風扇圖。
1. python tools/fan-render/serve.py
2. 瀏覽器開 http://localhost:8124/render.html?spp=160 等到顯示「完成」
3. python tools/fan-render/serve.py pack   轉成 docs/fan-body.webp、docs/fan-blades.webp（需要 Pillow）
"""
import http.server, os, sys, urllib.parse
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, 'out'); DOCS = os.path.join(HERE, '..', '..', 'docs')
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a): super().__init__(*a, directory=HERE)
    def log_message(self, *a): pass
    def do_POST(self):
        name = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get('name', [''])[0]
        if name not in ('body', 'blades'): return self.send_error(400)
        os.makedirs(OUT, exist_ok=True)
        with open(os.path.join(OUT, name + '.png'), 'wb') as f: f.write(self.rfile.read(int(self.headers['Content-Length'])))
        self.send_response(204); self.end_headers()
if sys.argv[1:] == ['pack']:
    from PIL import Image
    for n, q in (('body', 88), ('blades', 80)):
        p = os.path.join(DOCS, f'fan-{n}.webp'); Image.open(os.path.join(OUT, n + '.png')).convert('L').convert('RGB').save(p, quality=q, method=6); print(p, os.path.getsize(p) // 1024, 'KB')
else: http.server.ThreadingHTTPServer(('127.0.0.1', 8124), H).serve_forever()
