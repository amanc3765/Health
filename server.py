import http.server
import socketserver
import os
import sys
import json

PORT = int(os.environ.get('PORT', sys.argv[1] if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8000))

web_dir = os.path.join(os.path.dirname(__file__))
os.chdir(web_dir)
DATA_DIR = os.path.join(web_dir, 'data')
os.makedirs(DATA_DIR, exist_ok=True)
PLANS_FILE = os.path.join(DATA_DIR, 'saved_plans.json')
TIMELINE_FILE = os.path.join(DATA_DIR, 'daily_timeline.json')
MAX_BODY_BYTES = 1024 * 1024
VALID_TIMELINE_COLORS = {'default', 'yellow', 'green', 'blue', 'purple', 'red', 'teal'}

class HealthHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = http.server.SimpleHTTPRequestHandler.extensions_map.copy()
    extensions_map['.js'] = 'application/javascript'

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        super().end_headers()

    def do_GET(self):
        route = self.path.split('?', 1)[0]
        if route == '/api/plans':
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            if os.path.exists(PLANS_FILE):
                with open(PLANS_FILE, 'r', encoding='utf-8') as f:
                    self.wfile.write(f.read().encode())
            else:
                self.wfile.write(b'{"savedPlans":[],"state":{}}')
            return
        if route == '/api/timeline':
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            if os.path.exists(TIMELINE_FILE):
                with open(TIMELINE_FILE, 'r', encoding='utf-8') as f:
                    self.wfile.write(f.read().encode())
            else:
                self.wfile.write(b'{"items":[]}')
            return
        super().do_GET()

    def do_POST(self):
        route = self.path.split('?', 1)[0]
        if route in ('/api/plans', '/api/timeline'):
            try:
                content_length = int(self.headers.get('Content-Length', 0))
            except ValueError:
                self.send_response(400)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(b'{"success":false,"error":"Invalid Content-Length"}')
                return
            if content_length < 0 or content_length > MAX_BODY_BYTES:
                self.send_response(413)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(b'{"success":false,"error":"Payload too large"}')
                return
            body = self.rfile.read(content_length)
            try:
                data = json.loads(body.decode('utf-8'))
                if not isinstance(data, dict):
                    raise ValueError('Invalid payload')
                target_file = PLANS_FILE if route == '/api/plans' else TIMELINE_FILE
                if route == '/api/timeline':
                    items = data.get('items')
                    if not isinstance(items, list):
                        raise ValueError('Invalid timeline items')
                    sanitized_items = []
                    for item in items:
                        if not isinstance(item, dict):
                            continue
                        title = str(item.get('title', '')).strip()[:200]
                        minutes = item.get('minutes')
                        if not title or not isinstance(minutes, int) or isinstance(minutes, bool) or not (0 <= minutes <= 1439):
                            continue
                        color = str(item.get('color', 'default')).lower().strip()
                        if color not in VALID_TIMELINE_COLORS:
                            color = 'default'
                        sanitized_items.append({
                            'id': str(item.get('id', ''))[:64],
                            'minutes': minutes,
                            'title': title,
                            'color': color,
                            'checked': bool(item.get('checked', False)),
                            'createdAt': int(item.get('createdAt', 0)) if isinstance(item.get('createdAt', 0), (int, float)) else 0
                        })
                    data = {'items': sanitized_items}
                with open(target_file, 'w', encoding='utf-8') as f:
                    json.dump(data, f, indent=2, ensure_ascii=False)
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(b'{"success":true}')
            except ValueError:
                self.send_response(400)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(b'{"success":false,"error":"Invalid request payload"}')
            except Exception:
                self.send_response(500)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(b'{"success":false,"error":"Internal server error"}')
            return
        super().do_POST()

socketserver.TCPServer.allow_reuse_address = True
print(f"Serving at http://localhost:{PORT}")
with socketserver.TCPServer(("", PORT), HealthHandler) as httpd:
    httpd.serve_forever()
