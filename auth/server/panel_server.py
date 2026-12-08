import http.server
import json
import os
import uuid
import time
import sqlite3
import logging
from datetime import datetime, timedelta
from urllib.parse import urlparse, parse_qs, unquote, quote

logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s')
log = logging.getLogger('ServidorPanel')

PORT = 5008
BASE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
DB_FILE = os.path.join(BASE_DIR, 'data', 'accounts.json')
PUBLIC_DIR = os.path.join(BASE_DIR, 'public')

login_sessions = {}
SESSION_TIMEOUT = 3600
FB_TOKENS = {}
AUTH_CODES = {}
APP_ID = ''
APP_SECRET = 'eternal_secret_key_change_me'
REDIRECT_SCHEME = 'gop100067'
GAME_DB = r'C:\Users\Gael1\Documents\1.50.0\data\accounts.db'

def load_db():
    try:
        if os.path.exists(DB_FILE):
            with open(DB_FILE, 'r') as f:
                return json.load(f)
    except Exception as e:
        log.error(f"Error loading DB: {e}")
    return {"next_uid": 10000003, "accounts": {}, "used_keys": []}

def save_db(db):
    try:
        with open(DB_FILE, 'w') as f:
            json.dump(db, f, indent=2)
    except Exception as e:
        log.error(f"Error saving DB: {e}")

def clean_sessions():
    now = time.time()
    expired = [sid for sid, s in login_sessions.items() if now - s.get('created', 0) > SESSION_TIMEOUT]
    for sid in expired:
        del login_sessions[sid]

def calc_time_remaining(expires_str):
    if not expires_str:
        return "-", 0
    try:
        exp = datetime.strptime(expires_str, "%d/%m/%Y %H:%M")
        now = datetime.now()
        diff = exp - now
        if diff.total_seconds() <= 0:
            return "Expirado", 0
        return f"{diff.days}d {diff.seconds // 3600}h", diff.days
    except:
        return "-", 0

def generate_token():
    return str(uuid.uuid4()).replace('-', '')[:32]

def generate_uid():
    return 10000000 + int(time.time()) % 90000000

def find_account_by_token(access_token):
    for uname, info in FB_TOKENS.items():
        if info.get('access_token') == access_token:
            return uname, info
    return None, None

def login_or_register(username, password=''):
    db = load_db()
    if username in db.get("accounts", {}):
        acc = db["accounts"][username]
        if password and acc.get("password") != password:
            pass
        return acc
    uid = db.get("next_uid", 10000003)
    db["next_uid"] = uid + 1
    token = generate_token()
    acc = {
        "uid": uid,
        "username": username,
        "password": password,
        "nickname": username,
        "token": token,
        "has_logged_in": False,
        "created": time.strftime("%d/%m/%Y %H:%M"),
        "last_login": time.strftime("%d/%m/%Y %H:%M"),
        "plan": "free",
        "nick_color": None,
        "time_expires": (datetime.now() + timedelta(days=7)).strftime("%d/%m/%Y %H:%M"),
        "region": "LA"
    }
    db.setdefault("accounts", {})[username] = acc
    save_db(db)
    return acc

def get_game_nickname(uid):
    try:
        if os.path.exists(GAME_DB):
            conn = sqlite3.connect(GAME_DB)
            cur = conn.execute("SELECT nickname, region, level FROM accounts WHERE account_id = ?", (int(uid),))
            row = cur.fetchone()
            conn.close()
            if row:
                return {"nickname": row[0], "region": row[1], "level": row[2]}
    except Exception as e:
        log.warning(f"Game DB read failed: {e}")
    return None


class PanelHandler(http.server.BaseHTTPRequestHandler):

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path.replace('\x00', '')
        params = parse_qs(parsed.query)
        db = load_db()

        log.info(f"GET {path}")

        # ── Facebook Dialog OAuth (must check before Graph API) ──
        if '/dialog/' in path or path.startswith('/dialog/'):
            self._handle_fb_dialog(path, params)
            return

        # ── Facebook Graph API v3.1 / v19.0 / v18.0 ──
        if '/v3.1/' in path or '/v19.0/' in path or '/v18.0/' in path:
            self._handle_fb_get(path, params)
            return

        # ── OAuth GET ──
        if path.startswith('/oauth/'):
            self._handle_oauth_get(path, params, db)
            return

        # ── Specific API endpoints GET ──
        if path.startswith('/api/msdk/') or path.startswith('/api/pay/') or path.startswith('/api/v4/') or path.startswith('/api/v1/') or path.startswith('/api/register'):
            self._handle_api_get(path, params, db)
            return

        # ── App endpoints GET ──
        if path.startswith('/app/'):
            self._handle_app_get(path, params)
            return

        # ── Rebate endpoints GET ──
        if path.startswith('/rebate/') or path.startswith('/rebates/'):
            self._respond(200, {"status": 0, "msg": "success", "content": {"options": [], "rebates": []}})
            return

        # ── Options GET ──
        if path == '/options/get':
            self._respond(200, {"status": 0, "msg": "success", "content": {"options": []}})
            return

        # ── Register page ──
        if path == '/register':
            self._serve_register_page()
            return

        # ── Panel ──
        if path in ('/panel/login', '/panel.html', '/panel', '/', ''):
            self._serve_file('panel.html')
            return

        if path in ('/dashboard', '/dashboard.html'):
            self._serve_file('dashboard.html')
            return

        # ── Static files ──
        safe = os.path.normpath(path.lstrip('/'))
        file_path = os.path.join(PUBLIC_DIR, safe)
        try:
            with open(file_path, 'rb') as f:
                content = f.read()
            ext = os.path.splitext(file_path)[1].lower()
            ctype = {'.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript',
                     '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
                     '.ico': 'image/x-icon', '.json': 'application/json'}.get(ext, 'application/octet-stream')
            self.send_response(200)
            self.send_header('Content-Type', ctype)
            self.end_headers()
            self.wfile.write(content)
        except:
            self._respond(404, {"error": "Not found"})

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path.replace('\x00', '')
        body_len = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(body_len) if body_len > 0 else b''

        try:
            data = json.loads(body) if body else {}
        except json.JSONDecodeError:
            data = {}
        if not data and body:
            data = dict(parse_qs(body.decode('utf-8', errors='replace')))
            data = {k: v[0] if isinstance(v, list) and len(v) == 1 else v for k, v in data.items()}

        clean_sessions()
        db = load_db()

        log.info(f"POST {path}")

        # ── Facebook Graph API POST ──
        if '/v3.1/' in path or '/v19.0/' in path or '/v18.0/' in path:
            self._handle_fb_post(path, data)
            return

        # ── Facebook dialog submit ──
        if path.startswith('/fb/') or '/dialog/' in path:
            self._handle_fb_post(path, data)
            return

        # ── OAuth POST ──
        if path.startswith('/oauth/'):
            self._handle_oauth_post(path, data, db)
            return

        # ── Game endpoints POST ──
        if path.startswith('/game/'):
            self._handle_game_post(path, data, db)
            return

        # ── App endpoints POST ──
        if path.startswith('/app/'):
            self._handle_app_post(path, data)
            return

        # ── Panel endpoints POST ──
        if path == '/panel/login':
            self._handle_panel_login(data, db)
            return
        if path == '/panel/validate':
            self._handle_panel_validate(data)
            return
        if path == '/panel/logout':
            self._handle_panel_logout(data)
            return
        if path == '/api/account/status':
            self._handle_account_status(data, db)
            return
        if path == '/api/account/color':
            self._handle_account_color(data, db)
            return
        if path == '/api/account/renew':
            self._handle_account_renew(data, db)
            return
        if path == '/api/account/change_password':
            self._handle_account_change_password(data, db)
            return
        if path == '/api/register':
            self._handle_api_register(data, db)
            return

        # ── API endpoints POST ──
        if path.startswith('/api/'):
            self._handle_api_post(path, data, db)
            return

        self._respond(200, {"status": 0, "msg": "ok"})

    # ════════════════════════════════════════════════════════════════════
    # Facebook Graph API
    # ════════════════════════════════════════════════════════════════════

    def _handle_fb_get(self, path, params):
        clean = path.rstrip('/')
        log.info(f"FB GET: {clean}")

        if '/me/permissions' in clean:
            self._respond(200, {"data": [
                {"permission": "public_profile", "status": "granted"},
                {"permission": "email", "status": "granted"},
                {"permission": "user_friends", "status": "granted"}
            ]})
        elif '/me/friends' in clean:
            self._respond(200, {"data": [], "paging": {"cursors": {"before": "", "after": ""}}, "summary": {"total_count": 0}})
        elif clean.endswith('/me'):
            access_token = params.get('access_token', [''])[0]
            uname, info = find_account_by_token(access_token) if access_token else (None, None)
            uid = info.get('uid', 10000003) if info else 10000003
            name = info.get('username', 'Player') if info else 'Player'
            self._respond(200, {"id": str(uid), "name": name, "first_name": name, "last_name": "", "email": f"{name}@eternal.local"})
        elif '/debug_token' in clean:
            self._respond(200, {"data": {"app_id": APP_ID, "type": "USER", "application": "Servidor", "is_valid": True, "scopes": ["public_profile", "email", "user_friends"], "user_id": 10000003}})
        elif '/picture' in clean:
            self.send_response(200)
            self.send_header('Content-Type', 'image/png')
            self.end_headers()
            self.wfile.write(b'\x89PNG\r\n\x1a\n' + b'\x00' * 100)
        elif '/activities' in clean:
            self._respond(200, {"success": True})
        else:
            app_id = clean.split('/')[-1].split('?')[0]
            self._respond(200, {
                "data": {
                    "supports_implicit_sdk_logging": True,
                    "gdpv4_nux_enabled": False,
                    "gdpv4_nux_content": "",
                    "gdpv4_chrome_custom_tabs_enabled": False,
                    "android_dialog_configs": {},
                    "android_sdk_error_categories": [],
                    "app_events_session_timeout": 600,
                    "app_events_feature_bitmask": 0,
                    "auto_event_mapping_android": None,
                    "seamless_login": False,
                    "smart_login_bookmark_icon_url": "",
                    "smart_login_menu_icon_url": "",
                    "id": app_id
                }
            })

    def _handle_fb_post(self, path, data):
        log.info(f"FB POST: {path}")

        if '/activities' in path:
            self._respond(200, {"success": True})
        elif '/device/login_status' in path:
            code = generate_token()
            self._respond(200, {"access_token": generate_token(), "token_type": "bearer", "expires_in": 5184000})
        elif '/device/login' in path:
            code = generate_token()
            self._respond(200, {"user_code": code, "code": code, "expires_in": 1800, "interval": 5})
        elif '/device/share' in path:
            self._respond(200, {"success": True})
        elif '/dialog/oauth/submit' in path:
            username = data.get('username', '') or data.get('email', '')
            password = data.get('password', '')
            redirect_uri = data.get('redirect_uri', '')
            client_id = data.get('client_id', APP_ID)
            if not username:
                self._respond(200, {"error": "Digite seu usuario."})
                return
            acc = login_or_register(username, password)
            fb_token = 'fb_token_' + str(acc['uid']) + '_' + str(int(time.time()))
            FB_TOKENS[username] = {"uid": acc['uid'], "username": username, "access_token": fb_token}
            if redirect_uri:
                sep = '&' if '?' in redirect_uri else '?'
                redirect = redirect_uri + sep + 'access_token=' + fb_token + '&expires_in=999999&token_type=bearer'
            else:
                redirect = f"fbconnect://success#access_token={fb_token}&expires_in=999999&token_type=bearer"
            self._respond(200, {"redirect": redirect})
        else:
            self._respond(200, {"data": {}})

    def _handle_fb_dialog(self, path, params):
        log.info(f"FB Dialog: {path}")
        redirect_uri = params.get('redirect_uri', [''])[0]
        client_id = params.get('client_id', [APP_ID])[0]

        state = generate_token()[:16]
        html = f'''<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>Servidor</title>
<style>
*{{margin:0;padding:0;box-sizing:border-box}}
html,body{{width:100%;height:100%;background:transparent;overflow:hidden}}
.wrap{{display:flex;justify-content:center;align-items:center;width:100%;height:100%;background:rgba(0,0,0,0.6)}}
.dialog{{width:340px;background:#111;border:2px solid #ff1744;border-radius:12px;overflow:hidden;box-shadow:0 8px 40px rgba(0,0,0,0.8)}}
.close-btn{{position:absolute;top:8px;right:10px;background:none;border:none;color:#888;font-size:20px;cursor:pointer;z-index:10}}
.banner{{background:rgba(255,23,68,0.15);border-bottom:1px solid rgba(255,23,68,0.3);padding:8px 12px;text-align:center}}
.banner p{{color:#ff8a80;font-size:10px;line-height:1.4}}
.banner a{{color:#ff5252;text-decoration:none;font-weight:bold}}
.logo{{text-align:center;padding:20px 0 12px}}
.logo-icon{{width:64px;height:64px;background:#1a1a1a;border:2px solid #ff1744;border-radius:14px;display:inline-flex;align-items:center;justify-content:center;margin-bottom:8px}}
.logo-icon span{{color:#ff1744;font-size:36px;font-weight:900;font-family:'Georgia',serif}}
.logo h2{{color:#ff1744;font-size:16px;letter-spacing:5px;text-transform:uppercase}}
.disclaimer{{margin:0 16px;background:rgba(255,23,68,0.08);border:1px solid rgba(255,23,68,0.2);border-radius:8px;padding:10px;margin-bottom:12px}}
.disclaimer p{{color:#999;font-size:10px;line-height:1.5;text-align:center}}
.terms{{margin:0 16px 14px;display:flex;align-items:flex-start;gap:8px;cursor:pointer}}
.terms input[type=checkbox]{{width:16px;height:16px;accent-color:#ff1744;margin-top:2px;flex-shrink:0}}
.terms label{{color:#aaa;font-size:10px;line-height:1.4;cursor:pointer}}
.form-area{{padding:0 16px 16px}}
.field-label{{color:#ff5252;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;margin-bottom:4px;display:block}}
.field-input{{width:100%;background:#1a1a1a;border:1px solid #333;border-radius:6px;padding:10px 12px;color:#eee;font-size:13px;outline:none;margin-bottom:10px;transition:border-color 0.2s}}
.field-input:focus{{border-color:#ff1744}}
.field-input::placeholder{{color:#555}}
.captcha-box{{display:flex;align-items:center;gap:8px;background:#1a1a1a;border:1px solid #333;border-radius:6px;padding:8px 12px;margin-bottom:14px;cursor:pointer}}
.captcha-box:hover{{border-color:#ff1744}}
.captcha-check{{width:20px;height:20px;border:2px solid #444;border-radius:3px;display:flex;align-items:center;justify-content:center;transition:all 0.2s;flex-shrink:0}}
.captcha-check.checked{{background:#ff1744;border-color:#ff1744}}
.captcha-check.checked::after{{content:"✓";color:#fff;font-size:12px;font-weight:bold}}
.captcha-text{{color:#aaa;font-size:12px;flex:1}}
.captcha-sub{{color:#666;font-size:9px}}
.captcha-logo{{width:22px;height:22px;background:#4caf50;border-radius:50%;display:flex;align-items:center;justify-content:center;flex-shrink:0}}
.captcha-logo span{{color:#fff;font-size:8px;font-weight:bold}}
.btn-submit{{width:100%;background:linear-gradient(135deg,#ff1744,#c41230);border:none;border-radius:8px;padding:11px;color:#fff;font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:2px;cursor:pointer;transition:all 0.3s}}
.btn-submit:hover{{background:linear-gradient(135deg,#ff5252,#e91e63)}}
.btn-submit:disabled{{opacity:0.5;cursor:not-allowed}}
.error-msg{{color:#ff5252;font-size:11px;text-align:center;margin-top:6px;display:none}}
</style>
</head>
<body>
<div class="wrap">
<div class="dialog" style="position:relative">
  <button class="close-btn" onclick="doCancel()">✕</button>
  <div class="banner">
    <p>AVISO: Este é um projeto independente. Não é afiliado, endossado ou conectado à <a href="#">Garena</a>, <a href="#">Free Fire</a> ou suas subsidiárias.</p>
  </div>
  <div class="logo">
    <div class="logo-icon"><span>E</span></div>
    <h2>ETERNAL SERVER</h2>
  </div>
  <div class="disclaimer">
    <p>AVISO: Esta é uma versao privada e independente de teste. Ao utilizar, voce concorda que este é um projeto nao oficial.</p>
  </div>
  <div class="terms" onclick="toggleTerms()">
    <input type="checkbox" id="termsCheck">
    <label for="termsCheck">Li e concordo com os Termos de Servico e Politica de Privacidade, e entendo que este é um projeto independente.</label>
  </div>
  <div class="form-area">
    <form id="loginForm" onsubmit="doLogin(event)">
      <label class="field-label">USUARIO</label>
      <input class="field-input" type="text" id="username" placeholder="Digite seu usuario" autocomplete="off" required>
      <label class="field-label">SENHA</label>
      <input class="field-input" type="password" id="password" placeholder="Digite sua senha" required>
      <div class="captcha-box" onclick="toggleCaptcha()">
        <div class="captcha-check" id="captchaCheck"></div>
        <div>
          <span class="captcha-text">Sou humano</span><br>
          <span class="captcha-sub">Privacidade - Termos e Condicoes</span>
        </div>
        <div class="captcha-logo"><span>hC</span></div>
      </div>
      <button class="btn-submit" type="submit" id="btnSubmit">ENTRAR</button>
      <div class="error-msg" id="errorMsg"></div>
    </form>
  </div>
</div>
</div>
<script>
var captchaOk=false;
var termsOk=false;
var state="{state}";
var redirectUri="{redirect_uri}";
var clientId="{client_id}";
function toggleCaptcha(){{captchaOk=!captchaOk;document.getElementById('captchaCheck').className=captchaOk?'captcha-check checked':'captcha-check';}}
function toggleTerms(){{termsOk=!termsOk;document.getElementById('termsCheck').checked=termsOk;}}
function showError(msg){{var e=document.getElementById('errorMsg');e.textContent=msg;e.style.display='block';}}
function doLogin(ev){{ev.preventDefault();if(!captchaOk){{showError('Confirme que voce e humano.');return;}}if(!termsOk){{showError('Aceite os termos de uso.');return;}}var u=document.getElementById('username').value.trim();var p=document.getElementById('password').value;if(!u){{showError('Digite seu usuario.');return;}}var btn=document.getElementById('btnSubmit');btn.disabled=true;btn.textContent='ENTRANDO...';fetch('/dialog/oauth/submit',{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify({{username:u,password:p,client_id:clientId,redirect_uri:redirectUri,state:state}})}}).then(function(r){{return r.json();}}).then(function(d){{if(d.redirect){{window.location=d.redirect;}}else if(d.error){{showError(d.error);btn.disabled=false;btn.textContent='ENTRAR';}}}}).catch(function(){{showError('Erro de conexao.');btn.disabled=false;btn.textContent='ENTRAR';}});}}
function doCancel(){{if(redirectUri){{window.location=redirectUri+'#error=access_denied';}}}}
</script>
</div>
</body>
</html>'''
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.end_headers()
        self.wfile.write(html.encode())

    # ════════════════════════════════════════════════════════════════════
    # OAuth (Beetalk/Garena SDK)
    # ════════════════════════════════════════════════════════════════════

    def _handle_oauth_get(self, path, params, db):
        log.info(f"OAuth GET: {path}")

        if '/oauth/token/inspect' in path:
            token = params.get('access_token', params.get('token', ['']))[0]
            uname, info = find_account_by_token(token)
            if info:
                self._respond(200, {"status": 0, "msg": "success", "content": {"uid": info.get('uid', 10000003), "valid": 1, "expires_in": 604800}})
            else:
                self._respond(200, {"status": 0, "msg": "success", "content": {"uid": 10000003, "valid": 1, "expires_in": 604800}})
        elif '/oauth/token/facebook/exchange' in path:
            acc = login_or_register('facebook_player')
            token = generate_token()
            FB_TOKENS['facebook_player'] = {"uid": acc['uid'], "username": 'facebook_player', "access_token": token}
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": acc['uid'], "token": token, "refresh_token": generate_token(), "expires_in": 604800}})
        elif '/oauth/token/google/exchange' in path:
            acc = login_or_register('google_player')
            token = generate_token()
            FB_TOKENS['google_player'] = {"uid": acc['uid'], "username": 'google_player', "access_token": token}
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": acc['uid'], "token": token, "refresh_token": generate_token(), "expires_in": 604800}})
        elif '/oauth/token/twitter/exchange' in path:
            acc = login_or_register('twitter_player')
            token = generate_token()
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": acc['uid'], "token": token, "refresh_token": generate_token(), "expires_in": 604800}})
        elif '/oauth/token/vk/exchange' in path:
            acc = login_or_register('vk_player')
            token = generate_token()
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": acc['uid'], "token": token, "refresh_token": generate_token(), "expires_in": 604800}})
        elif '/oauth/token/wechat/exchange' in path:
            acc = login_or_register('wechat_player')
            token = generate_token()
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": acc['uid'], "token": token, "refresh_token": generate_token(), "expires_in": 604800}})
        elif '/oauth/token/line/exchange' in path:
            acc = login_or_register('line_player')
            token = generate_token()
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": acc['uid'], "token": token, "refresh_token": generate_token(), "expires_in": 604800}})
        elif '/oauth/token/exchange' in path:
            acc = login_or_register('guest_player')
            token = generate_token()
            self._respond(200, {"open_id": str(acc['uid']), "access_token": token, "refresh_token": generate_token(), "expiry_time": 604800, "platform": 1})
        elif '/oauth/token' in path and 'exchange' not in path and 'inspect' not in path:
            self._respond(200, {"access_token": generate_token(), "token_type": "bearer", "expires_in": 604800})
        elif '/oauth/garena' in path:
            query = new_url_encode(params)
            redirect = f"/oauth/login?{query}"
            self.send_response(302)
            self.send_header('Location', redirect)
            self.end_headers()
        elif '/oauth/login' in path:
            self._serve_login_page(params)
        elif '/oauth/user/info/get' in path:
            token = self._extract_token(params)
            uname, info = find_account_by_token(token)
            if info:
                self._respond(200, {"status": 0, "msg": "success", "content": {"uid": info['uid'], "name": info.get('username', 'Player'), "level": 1, "exp": 0, "coins": 5000, "diamonds": 100, "region": "LA"}})
            else:
                self._respond(200, {"status": 0, "msg": "success", "content": {"uid": 10000003, "name": "Player", "level": 1, "exp": 0, "coins": 5000, "diamonds": 100, "region": "LA"}})
        elif '/oauth/user/friends/get/v2' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"friends": []}})
        elif '/oauth/user/friends/info/get/v2' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"friends": []}})
        elif '/oauth/user/friends/inapp/get/v2' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"friends": []}})
        elif '/oauth/user/friends/get' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"friends": []}})
        elif '/oauth/user/friends/info/get' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"friends": []}})
        elif '/oauth/user/friends/inapp/get' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"friends": []}})
        elif '/oauth/logout' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        else:
            self._respond(200, {"access_token": generate_token(), "token_type": "bearer", "expires_in": 5184000})

    def _handle_oauth_post(self, path, data, db):
        log.info(f"OAuth POST: {path}")

        if '/oauth/web/login' in path:
            username = data.get('username', '').strip()
            password = data.get('password', '')
            source = data.get('source', '2')
            client_id = data.get('client_id', '100067')
            if not username:
                self._respond(200, {"status": 1, "msg": "Username required"})
                return
            acc = login_or_register(username, password)
            code = generate_token()
            AUTH_CODES[code] = {"uid": acc['uid'], "username": username, "created": time.time()}
            redirect = f"{REDIRECT_SCHEME}://auth/?code={code}"
            html = f'<html><head><meta http-equiv="refresh" content="0;url={redirect}"></head><body><p>Redirecting...</p></body></html>'
            self.send_response(200)
            self.send_header('Content-Type', 'text/html')
            self.end_headers()
            self.wfile.write(html.encode())
        elif '/oauth/token/exchange' in path:
            code = data.get('code', '')
            grant_type = data.get('grant_type', '')
            if grant_type == 'authorization_code' and code and code in AUTH_CODES:
                ac = AUTH_CODES.pop(code)
                acc = login_or_register(ac['username'])
                token = generate_token()
                FB_TOKENS[ac['username']] = {"uid": acc['uid'], "username": ac['username'], "access_token": token}
                self._respond(200, {"open_id": str(acc['uid']), "access_token": token, "refresh_token": generate_token(), "expiry_time": 604800, "platform": 1})
            else:
                acc = login_or_register('guest_player')
                token = generate_token()
                self._respond(200, {"open_id": str(acc['uid']), "access_token": token, "refresh_token": generate_token(), "expiry_time": 604800, "platform": 1})
        elif '/oauth/token/refresh' in path or ('/oauth/token' in path and 'exchange' not in path and 'inspect' not in path):
            refresh_token = data.get('refresh_token', '')
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": data.get('uid', 10000003), "token": generate_token(), "refresh_token": generate_token(), "expires_in": 604800}})
        elif '/oauth/token/inspect' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": data.get('uid', 10000003), "valid": 1, "expires_in": 604800}})
        elif '/oauth/token/facebook/exchange' in path:
            acc = login_or_register('facebook_player')
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": acc['uid'], "token": generate_token(), "refresh_token": generate_token(), "expires_in": 604800}})
        elif '/oauth/token/google/exchange' in path:
            acc = login_or_register('google_player')
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": acc['uid'], "token": generate_token(), "refresh_token": generate_token(), "expires_in": 604800}})
        elif '/oauth/token/twitter/exchange' in path:
            acc = login_or_register('twitter_player')
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": acc['uid'], "token": generate_token(), "refresh_token": generate_token(), "expires_in": 604800}})
        elif '/oauth/token/vk/exchange' in path:
            acc = login_or_register('vk_player')
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": acc['uid'], "token": generate_token(), "refresh_token": generate_token(), "expires_in": 604800}})
        elif '/oauth/token/wechat/exchange' in path:
            acc = login_or_register('wechat_player')
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": acc['uid'], "token": generate_token(), "refresh_token": generate_token(), "expires_in": 604800}})
        elif '/oauth/token/line/exchange' in path:
            acc = login_or_register('line_player')
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": acc['uid'], "token": generate_token(), "refresh_token": generate_token(), "expires_in": 604800}})
        elif '/oauth/guest/register' in path:
            acc = login_or_register(f"guest_{int(time.time())}")
            token = generate_token()
            FB_TOKENS[acc['username']] = {"uid": acc['uid'], "username": acc['username'], "open_id": str(acc['uid']), "access_token": token}
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": acc['uid'], "token": token, "refresh_token": generate_token(), "expires_in": 604800}})
        elif '/oauth/guest/token/grant' in path:
            uid = data.get('uid', '')
            username = data.get('username', f'guest_{uid}')
            acc = login_or_register(username)
            token = generate_token()
            FB_TOKENS[username] = {"uid": acc['uid'], "username": username, "access_token": token}
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": acc['uid'], "token": token, "refresh_token": generate_token(), "expires_in": 604800}})
        elif '/oauth/user/info/get' in path:
            token = self._extract_token(data)
            uname, info = find_account_by_token(token)
            if info:
                self._respond(200, {"status": 0, "msg": "success", "content": {"uid": info['uid'], "name": info.get('username', 'Player'), "level": 1, "exp": 0, "coins": 5000, "diamonds": 100, "region": "LA"}})
            else:
                self._respond(200, {"status": 0, "msg": "success", "content": {"uid": 10000003, "name": "Player", "level": 1, "exp": 0, "coins": 5000, "diamonds": 100, "region": "LA"}})
        elif '/oauth/user/info/update' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        elif '/oauth/user/friends/info/get' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"friends": []}})
        elif '/oauth/user/friends/get/v2' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"friends": []}})
        elif '/oauth/user/friends/info/get/v2' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"friends": []}})
        elif '/oauth/user/friends/inapp/get/v2' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"friends": []}})
        elif '/oauth/user/friends/get' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"friends": []}})
        elif '/oauth/user/friends/inapp/get' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"friends": []}})
        elif '/oauth/logout' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        else:
            self._respond(200, {"access_token": generate_token(), "token_type": "bearer", "expires_in": 5184000})

    # ════════════════════════════════════════════════════════════════════
    # Game endpoints
    # ════════════════════════════════════════════════════════════════════

    def _handle_game_post(self, path, data, db):
        log.info(f"Game POST: {path}")

        if '/game/guest/bind' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": data.get('uid', 10000003)}})
        elif '/game/user/friend/add' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        elif '/game/user/friend/remove' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        elif '/game/user/request/send' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        else:
            self._respond(200, {"status": 0, "msg": "success"})

    # ════════════════════════════════════════════════════════════════════
    # App endpoints
    # ════════════════════════════════════════════════════════════════════

    def _handle_app_get(self, path, params):
        log.info(f"App GET: {path}")

        if '/app/info/get' in path:
            self._respond(200, {
                "status": 0, "msg": "success",
                "content": {
                    "app_id": APP_ID, "app_name": "Servidor", "region": "LATAM",
                    "version": "1.43.0", "patch_url": "", "maintenance": 0,
                    "notice": "Bienvenido a Servidor", "download_url": "",
                    "force_update": 0, "min_version": "1.43.0",
                    "cdn_url": "http://127.0.0.1",
                    "config": {
                        "login_types": [1, 2, 4, 5, 8],
                        "facebook_app_id": APP_ID,
                        "google_server_client_id": "",
                        "twitter_key": "", "twitter_secret": "",
                        "line_channel_id": "", "wechat_app_id": "", "vk_app_id": ""
                    }
                }
            })
        elif '/app/feedback' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        elif '/app/point/get_balance' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"balance": 0}})
        else:
            self._respond(200, {"status": 0, "msg": "success"})

    def _handle_app_post(self, path, data):
        log.info(f"App POST: {path}")

        if '/app/info/get' in path:
            self._respond(200, {
                "status": 0, "msg": "success",
                "content": {
                    "app_id": APP_ID, "app_name": "Servidor", "region": "LATAM",
                    "version": "1.43.0", "patch_url": "", "maintenance": 0,
                    "notice": "Bienvenido a Servidor", "download_url": "",
                    "force_update": 0, "min_version": "1.43.0",
                    "cdn_url": "http://127.0.0.1",
                    "config": {
                        "login_types": [1, 2, 4, 5, 8],
                        "facebook_app_id": APP_ID,
                        "google_server_client_id": "",
                        "twitter_key": "", "twitter_secret": "",
                        "line_channel_id": "", "wechat_app_id": "", "vk_app_id": ""
                    }
                }
            })
        elif '/app/feedback' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        elif '/app/point/get_balance' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"balance": 0}})
        else:
            self._respond(200, {"status": 0, "msg": "success"})

    # ════════════════════════════════════════════════════════════════════
    # API endpoints (MSDK / Beetalk channel / anti-cheat)
    # ════════════════════════════════════════════════════════════════════

    def _handle_api_get(self, path, params, db):
        log.info(f"API GET: {path}")

        if '/api/msdk/info/pricing' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {
                "items": [
                    {"item_id": "diamond_100", "name": "100 Diamonds", "price": 100, "currency": "USD"},
                    {"item_id": "diamond_500", "name": "500 Diamonds", "price": 500, "currency": "USD"},
                    {"item_id": "diamond_1000", "name": "1000 Diamonds", "price": 1000, "currency": "USD"}
                ]
            }})
        elif '/api/msdk/info/app-items' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"items": []}})
        elif '/api/msdk/info/event/config' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"events": []}})
        elif '/api/msdk/info/event/pricing' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"events": []}})
        elif '/api/msdk/info/rebates' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"rebates": []}})
        elif '/api/msdk/options/get' in path or '/options/get' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"options": []}})
        elif '/api/pay/channel/success' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        elif '/api/msdk/rebates/redeem' in path or '/rebates/redeem' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        elif '/api/v4/androidevent' in path:
            self._respond(200, {"status": 0})
        elif '/api/v4/' in path or '/api/v1/' in path:
            self._respond(200, {"status": 0})
        elif '/iedsafe/' in path:
            self.send_response(200)
            self.send_header('Content-Type', 'text/xml')
            self.end_headers()
            self.wfile.write(b'<?xml version="1.0" encoding="UTF-8"?><response><status>0</status><version>19257</version></response>')
        elif '/patch/' in path or '/download/' in path:
            self._respond(200, {"status": 0})
        else:
            self._respond(200, {"status": 0, "msg": "ok"})

    def _handle_api_post(self, path, data, db):
        log.info(f"API POST: {path}")

        if '/api/register' in path:
            self._handle_api_register(data, db)
        elif '/api/msdk/channel/pay' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"order_id": f"order_{int(time.time())}", "status": "success"}})
        elif '/api/msdk/pay/google/commit' in path or '/google/commit' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        elif '/api/msdk/google/init' in path or '/google/init' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"order_id": f"order_{int(time.time())}"}})
        elif '/api/msdk/pay/event/init' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"order_id": f"order_{int(time.time())}"}})
        elif '/api/msdk/pay/event/cancel' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        elif '/api/msdk/rebates/redeem' in path or '/rebates/redeem' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        elif '/api/account_info_get' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"uid": data.get('uid', 10000003), "name": "Player"}})
        elif '/api/channel_info_get' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"channel_id": 0, "channel_name": ""}})
        elif '/api/refresh_token_get' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"refresh_token": generate_token()}})
        elif '/api/session_token_get' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"session_token": generate_token()}})
        elif '/api/heartbeat' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        elif '/api/channel_stream_init' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"stream_id": 0}})
        elif '/api/channel_register' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"channel_id": 0}})
        elif '/api/channel_stream_stop' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        elif '/api/channel_info_update' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        elif '/api/channel_stream_verify' in path:
            self._respond(200, {"status": 0, "msg": "success"})
        elif '/api/msdk/options/get' in path or '/options/get' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"options": []}})
        elif '/api/v4/androidevent' in path:
            self._respond(200, {"status": 0})
        elif '/api/v4/' in path or '/api/v1/' in path:
            self._respond(200, {"status": 0})
        elif '/iedsafe/' in path:
            self.send_response(200)
            self.send_header('Content-Type', 'text/xml')
            self.end_headers()
            self.wfile.write(b'<?xml version="1.0" encoding="UTF-8"?><response><status>0</status><version>19257</version></response>')
        elif '/patch/' in path or '/download/' in path:
            self._respond(200, {"status": 0})
        elif '/channel/pay/' in path:
            self._respond(200, {"status": 0, "msg": "success", "content": {"order_id": f"order_{int(time.time())}", "status": "success"}})
        else:
            self._respond(200, {"status": 0, "msg": "ok"})

    # ════════════════════════════════════════════════════════════════════
    # Panel login/auth
    # ════════════════════════════════════════════════════════════════════

    def _handle_panel_login(self, data, db):
        username = data.get('username', '').strip()
        password = data.get('password', '')
        if not username or not password:
            self._respond(200, {"success": False, "message": "Username and password required"})
            return
        if username in db.get("accounts", {}):
            acc = db["accounts"][username]
            if acc.get("password") == password:
                session_token = str(uuid.uuid4())
                access_token = generate_token()
                login_sessions[session_token] = {"username": username, "uid": acc.get("uid"), "created": time.time()}
                FB_TOKENS[username] = {"uid": acc.get("uid"), "username": username, "access_token": access_token}
                acc["has_logged_in"] = True
                acc["last_login"] = time.strftime("%d/%m/%Y %H:%M")
                save_db(db)
                log.info(f"Login OK: {username}")
                self._respond(200, {"success": True, "uid": acc.get("uid"), "session_token": session_token, "access_token": access_token})
                return
        log.warning(f"Login FAIL: {username}")
        self._respond(200, {"success": False, "message": "Invalid username or password"})

    def _handle_panel_validate(self, data):
        token = data.get('session_token', '')
        if token in login_sessions:
            s = login_sessions[token]
            db = load_db()
            if s["username"] in db.get("accounts", {}):
                acc = db["accounts"][s["username"]]
                self._respond(200, {"success": True, "username": s["username"], "uid": s["uid"], "plan": acc.get("plan", "free")})
                return
        self._respond(200, {"success": False, "message": "Invalid session"})

    def _handle_panel_logout(self, data):
        token = data.get('session_token', '')
        if token in login_sessions:
            del login_sessions[token]
        self._respond(200, {"success": True})

    def _handle_account_status(self, data, db):
        username = data.get('username', '')
        if username in db.get("accounts", {}):
            acc = db["accounts"][username]
            time_rem, time_days = calc_time_remaining(acc.get("time_expires"))
            game = get_game_nickname(acc.get("uid"))
            nickname = game["nickname"] if game and game["nickname"] else acc.get("nickname")
            region = game["region"] if game and game["region"] else acc.get("region", "LA")
            level = game["level"] if game and game["level"] else 1
            self._respond(200, {"success": True, "account": {
                "uid": acc.get("uid"), "username": username, "nickname": nickname,
                "has_logged_in": acc.get("has_logged_in", False), "plan": acc.get("plan", "free"),
                "created": acc.get("created", "-"), "last_login": acc.get("last_login"),
                "time_remaining": time_rem, "time_days": time_days, "nick_color": acc.get("nick_color"),
                "region": region, "level": level
            }})
        else:
            self._respond(200, {"success": False, "message": "Account not found"})

    def _handle_account_color(self, data, db):
        username = data.get('username', '')
        color = data.get('color')
        if username in db.get("accounts", {}):
            db["accounts"][username]["nick_color"] = color
            save_db(db)
            self._respond(200, {"success": True})
        else:
            self._respond(200, {"success": False})

    def _handle_account_renew(self, data, db):
        username = data.get('username', '')
        key = data.get('key', '')
        if not username or not key:
            self._respond(200, {"success": False, "message": "Missing data"})
        elif key in db.get("used_keys", []):
            self._respond(200, {"success": False, "message": "Key already in use"})
        elif username in db.get("accounts", {}):
            db.setdefault("used_keys", []).append(key)
            db["accounts"][username]["key"] = key
            db["accounts"][username]["time_expires"] = (datetime.now() + timedelta(days=30)).strftime("%d/%m/%Y %H:%M")
            save_db(db)
            self._respond(200, {"success": True})
        else:
            self._respond(200, {"success": False})

    def _handle_account_change_password(self, data, db):
        username = data.get('username', '')
        cur = data.get('current_password', '')
        new = data.get('new_password', '')
        if username not in db.get("accounts", {}):
            self._respond(200, {"success": False, "message": "Account not found"})
            return
        if db["accounts"][username]["password"] != cur:
            self._respond(200, {"success": False, "message": "Wrong password"})
            return
        if not new or len(new) < 6:
            self._respond(200, {"success": False, "message": "Min 6 characters"})
            return
        db["accounts"][username]["password"] = new
        save_db(db)
        self._respond(200, {"success": True})

    def _handle_api_register(self, data, db):
        username = data.get('username', '').strip()
        password = data.get('password', '')
        if not username or not password:
            self._respond(200, {"success": False, "message": "Username and password required"})
            return
        if username in db.get("accounts", {}):
            self._respond(200, {"success": False, "account_exists": True, "username": username})
            return
        acc = login_or_register(username, password)
        self._respond(200, {"success": True, "uid": acc['uid'], "message": "Account created"})

    # ════════════════════════════════════════════════════════════════════
    # Login page HTML
    # ════════════════════════════════════════════════════════════════════

    def _serve_login_page(self, params):
        redirect_uri = params.get('redirect_uri', [f'{REDIRECT_SCHEME}://auth/'])[0]
        client_id = params.get('client_id', ['100067'])[0]
        source = params.get('source', ['2'])[0]

        html = f'''<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no">
<title>Servidor - Login</title>
<link href="https://fonts.googleapis.com/css2?family=Roboto:wght@300;400;500;700&display=swap" rel="stylesheet">
<style>
*{{margin:0;padding:0;box-sizing:border-box}}
html,body{{height:100%;background:transparent}}
body{{font-family:'Roboto',sans-serif;display:flex;align-items:center;justify-content:center;overflow:hidden}}
.overlay{{position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.6);z-index:0}}
.card{{position:relative;z-index:1;width:92%;max-width:420px;background:linear-gradient(145deg,#1a1a1a,#111);border:2px solid #c0392b;border-radius:12px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,0.9)}}
.disclaimer-banner{{background:rgba(198,40,40,0.15);border-bottom:1px solid rgba(198,40,40,0.3);padding:8px 16px;text-align:center}}
.disclaimer-banner p{{color:#ff8a8a;font-size:10px;line-height:1.4;margin:0}}
.disclaimer-banner strong{{color:#ff6b6b}}
.logo-section{{text-align:center;padding:20px 16px 10px}}
.logo-icon{{width:60px;height:60px;margin:0 auto 8px;border:2px solid #555;border-radius:12px;background:#1a1a1a;display:flex;align-items:center;justify-content:center}}
.logo-icon span{{color:#fff;font-size:28px;font-weight:700;font-family:'Roboto',sans-serif}}
.logo-section h1{{color:#c0392b;font-size:18px;font-weight:700;letter-spacing:2px;text-transform:uppercase}}
.logo-section p{{color:#666;font-size:11px;margin-top:4px}}
.server-banner{{background:rgba(198,40,40,0.1);border:1px solid rgba(198,40,40,0.2);border-radius:6px;margin:0 16px 12px;padding:8px 12px;text-align:center}}
.server-banner p{{color:#ccc;font-size:10px;margin:0}}
.server-banner strong{{color:#e74c3c}}
.terms-check{{display:flex;align-items:flex-start;gap:8px;margin:0 16px 12px;padding:8px;background:rgba(255,255,255,0.03);border-radius:6px;cursor:pointer}}
.terms-check input[type="checkbox"]{{width:16px;height:16px;margin-top:1px;accent-color:#c0392b;flex-shrink:0}}
.terms-check label{{color:#ccc;font-size:10px;line-height:1.4;cursor:pointer}}
.terms-check label strong{{color:#c0392b}}
.form-section{{padding:0 16px 16px}}
.form-group{{margin-bottom:10px}}
.form-group label{{display:block;color:#c0392b;font-size:10px;font-weight:600;margin-bottom:4px;text-transform:uppercase;letter-spacing:0.5px}}
.form-group input[type="text"],.form-group input[type="password"]{{width:100%;padding:10px 12px;background:rgba(0,0,0,0.5);border:1px solid #333;border-radius:5px;font-size:13px;color:#fff;font-family:'Roboto',sans-serif}}
.form-group input:focus{{outline:none;border-color:#c0392b;background:rgba(198,40,43,0.05)}}
.form-group input::placeholder{{color:#555}}
.captcha-box{{margin:12px 0;display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid #333;border-radius:6px;background:rgba(0,0,0,0.5);cursor:pointer}}
.captcha-check{{width:24px;height:24px;border:2px solid #555;border-radius:4px;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:all .2s}}
.captcha-check.checked{{background:#c0392b;border-color:#c0392b}}
.captcha-check.checked::after{{content:'\\2713';color:#fff;font-size:14px;font-weight:700}}
.captcha-label{{color:#999;font-size:13px;flex:1}}
.captcha-brand{{color:#666;font-size:9px;text-align:right}}
.btn-login{{width:100%;padding:11px;background:linear-gradient(135deg,#c0392b,#e74c3c);color:#fff;border:none;border-radius:5px;font-size:12px;font-weight:700;font-family:'Roboto',sans-serif;cursor:pointer;text-transform:uppercase;letter-spacing:1px}}
.btn-login:disabled{{opacity:0.4;cursor:not-allowed}}
.error{{background:rgba(198,40,40,0.15);color:#ff6b6b;padding:8px 10px;border-radius:4px;margin-bottom:10px;font-size:11px;text-align:center;display:none}}
</style>
</head>
<body>
<div class="overlay"></div>
<div class="card">
  <div class="disclaimer-banner">
    <p><strong>AVISO:</strong> Este e um projeto independente. Nao e afiliado, endossado ou conectado a <strong>Garena</strong>, <strong>Free Fire</strong> ou suas subsidiarias.</p>
  </div>
  <div class="logo-section">
    <div class="logo-icon"><span>E</span></div>
    <h1>ETERNAL SERVER</h1>
    <p>Entre com suas credenciais</p>
  </div>
  <div class="server-banner">
    <p><strong>AVISO:</strong> Entenda que este e um projeto independente e nao possue ligacao com a Garena.</p>
  </div>
  <div class="terms-check" onclick="toggleTerms()">
    <input type="checkbox" id="termsCheck">
    <label for="termsCheck">Li e concordo com os Termos de Servico e Politica de Privacidade, e entendo que este e um projeto independente.</label>
  </div>
  <div class="form-section">
    <div id="errorBox" class="error"></div>
    <form id="loginForm" onsubmit="return doLogin(event)">
      <div class="form-group"><label>USUARIO</label><input type="text" id="username" required autocomplete="off" placeholder="Digite seu usuario"></div>
      <div class="form-group"><label>SENHA</label><input type="password" id="password" required placeholder="Digite sua senha"></div>
      <div class="captcha-box" onclick="toggleCaptcha()"><div class="captcha-check" id="captchaCheck"></div><div><span class="captcha-label">Sou humano</span><div class="captcha-brand">Privacidade - Termos e Condicoes</div></div></div>
      <button type="submit" class="btn-login" id="btnLogin" disabled>ENTRAR</button>
    </form>
  </div>
</div>
<script>
var captchaOk=false;
var termsOk=false;
function toggleCaptcha(){{captchaOk=!captchaOk;var e=document.getElementById('captchaCheck');if(captchaOk){{e.className='captcha-check checked'}}else{{e.className='captcha-check'}}checkReady()}}
function toggleTerms(){{var c=document.getElementById('termsCheck');c.checked=!c.checked;termsOk=c.checked;checkReady()}}
function checkReady(){{document.getElementById('btnLogin').disabled=!(captchaOk&&termsOk)}}
function doLogin(e){{e.preventDefault();var u=document.getElementById('username').value.trim();var p=document.getElementById('password').value;if(!u){{showError('Digite um usuario');return false}}if(!captchaOk||!termsOk){{showError('Complete o captcha e aceite os termos');return false}}var f=document.createElement('form');f.method='POST';f.action='/oauth/web/login';var e1=document.createElement('input');e1.type='hidden';e1.name='username';e1.value=u;f.appendChild(e1);var e2=document.createElement('input');e2.type='hidden';e2.name='password';e2.value=p;f.appendChild(e2);var e3=document.createElement('input');e3.type='hidden';e3.name='client_id';e3.value='{client_id}';f.appendChild(e3);var e4=document.createElement('input');e4.type='hidden';e4.name='source';e4.value='{source}';f.appendChild(e4);document.body.appendChild(f);f.submit();return false}}
function showError(m){{var e=document.getElementById('errorBox');e.style.display='block';e.textContent=m}}
</script></body></html>'''
        self.send_response(200)
        self.send_header('Content-Type', 'text/html')
        self.end_headers()
        self.wfile.write(html.encode())

    def _serve_register_page(self):
        html = '''<!DOCTYPE html>
<html lang="en"><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Servidor - Cadastro</title>
<link href="https://fonts.googleapis.com/css2?family=Roboto:wght@300;400;500;700&display=swap" rel="stylesheet">
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Roboto',sans-serif;background:linear-gradient(135deg,#1a0a0a 0%,#2d0a0a 100%);min-height:100vh;display:flex;align-items:center;justify-content:center;padding:10px}
.register-container{background:linear-gradient(145deg,#1f1f1f,#141414);border-radius:10px;padding:24px;max-width:340px;width:100%;border:1px solid rgba(192,57,43,.3)}
.logo{text-align:center;margin-bottom:16px}
.logo-icon{width:80px;height:80px;margin:0 auto 10px;border:2px solid #555;border-radius:50%;display:flex;align-items:center;justify-content:center}
.logo-icon span{color:#fff;font-size:40px;font-weight:700}
.logo h1{color:#c0392b;font-size:22px;font-weight:700;text-transform:uppercase}
.form-group{margin-bottom:12px}
.form-group label{display:block;color:#ccc;font-weight:600;margin-bottom:4px;font-size:10px;text-transform:uppercase}
.form-group input{width:100%;padding:10px 12px;background:rgba(0,0,0,.5);border:1px solid #333;border-radius:5px;font-size:13px;color:#fff;font-family:'Roboto',sans-serif}
.form-group input:focus{outline:none;border-color:#c0392b}
.btn-register{width:100%;padding:11px;background:linear-gradient(135deg,#c0392b,#e74c3c);color:#fff;border:none;border-radius:5px;font-size:12px;font-weight:700;font-family:'Roboto',sans-serif;cursor:pointer;margin-top:8px;text-transform:uppercase}
.btn-register:disabled{opacity:.5;cursor:not-allowed}
.error-message{background:rgba(198,40,40,.15);color:#ff6b6b;padding:8px 10px;border-radius:4px;margin-bottom:10px;font-size:11px;display:none;text-align:center}
.success-message{background:rgba(46,125,50,.15);color:#69f0ae;padding:8px 10px;border-radius:4px;margin-bottom:10px;font-size:11px;display:none}
.captcha-box{margin:14px 0 10px;display:flex;align-items:center;gap:12px;padding:12px 14px;border:1px solid #333;border-radius:6px;background:rgba(0,0,0,.5);cursor:pointer}
.captcha-check{width:28px;height:28px;border:2px solid #555;border-radius:4px;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:all .2s}
.captcha-check.checked{background:#c0392b;border-color:#c0392b}
.captcha-check.checked::after{content:'\\2713';color:#fff;font-size:16px;font-weight:700}
.captcha-label{color:#999;font-size:14px;flex:1}
.footer-text{text-align:center;margin-top:10px;font-size:9px;color:#666}
</style></head><body>
<div class="register-container">
<div class="logo"><div class="logo-icon"><span>E</span></div><h1>ETERNAL SERVER</h1></div>
<div class="error-message" id="errorMessage"></div>
<div class="success-message" id="successMessage"></div>
<form id="registerForm">
<div class="form-group"><label>Username</label><input type="text" id="username" required placeholder="Choose a username" autocomplete="off"></div>
<div class="form-group"><label>Password</label><input type="password" id="password" required placeholder="Create a password" autocomplete="new-password"></div>
<div class="form-group"><label>Confirm Password</label><input type="password" id="confirmPassword" required placeholder="Confirm your password" autocomplete="new-password"></div>
<div class="captcha-box" onclick="toggleCaptcha()"><div class="captcha-check" id="captchaCheck"></div><span class="captcha-label">Soy humano</span></div>
<button type="submit" class="btn-register" id="submitBtn" disabled>Register</button>
</form>
<div class="footer-text"><a href="#">Terms</a> | <a href="#">Privacy</a></div>
</div>
<script>
var captchaOk=false;
function toggleCaptcha(){{captchaOk=!captchaOk;var e=document.getElementById('captchaCheck');if(captchaOk){{e.className='captcha-check checked';document.getElementById('submitBtn').disabled=false}}else{{e.className='captcha-check';document.getElementById('submitBtn').disabled=true}}}}
document.getElementById('registerForm').addEventListener('submit',async function(e){{e.preventDefault();var u=document.getElementById('username').value.trim();var p=document.getElementById('password').value;var c=document.getElementById('confirmPassword').value;if(!u){{showError('Username required');return}}if(!captchaOk){{showError('Complete captcha');return}}if(p.length<6){{showError('Min 6 characters');return}}if(p!==c){{showError('Passwords do not match');return}}try{{var r=await fetch('/api/register',{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify({{username:u,password:p}})}});var d=await r.json();if(d.success){{document.getElementById('successMessage').innerHTML='Account created!<br><strong>UID: '+d.uid+'</strong><br>Go to game and login.';document.getElementById('successMessage').style.display='block';document.getElementById('errorMessage').style.display='none';document.getElementById('submitBtn').style.display='none'}}else if(d.account_exists){{showError('Username already exists')}}else{{showError(d.message||'Error')}}}}catch(er){{showError('Connection error')}}}});
function showError(m){{document.getElementById('errorMessage').textContent=m;document.getElementById('errorMessage').style.display='block'}}
</script></body></html>'''
        self.send_response(200)
        self.send_header('Content-Type', 'text/html')
        self.end_headers()
        self.wfile.write(html.encode())

    # ════════════════════════════════════════════════════════════════════
    # Helpers
    # ════════════════════════════════════════════════════════════════════

    def _serve_file(self, filename):
        file_path = os.path.join(PUBLIC_DIR, filename)
        try:
            with open(file_path, 'rb') as f:
                content = f.read()
            self.send_response(200)
            self.send_header('Content-Type', 'text/html')
            self.end_headers()
            self.wfile.write(content)
        except:
            self._respond(404, {"error": "Not found"})

    def _respond(self, code, data):
        body = json.dumps(data).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        super().end_headers()

    def _extract_token(self, source):
        if isinstance(source, dict):
            return source.get('access_token', source.get('token', ''))
        if isinstance(source, list):
            return source[0] if source else ''
        return str(source) if source else ''

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def log_message(self, format, *args):
        log.info(f"{self.client_address[0]} - {format % args}")


def new_url_encode(params):
    parts = []
    for k, vals in params.items():
        for v in vals:
            parts.append(f"{quote(k)}={quote(v)}")
    return '&'.join(parts)


if __name__ == '__main__':
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    log.info(f"Painel starting on port {PORT}")
    with http.server.HTTPServer(('0.0.0.0', PORT), PanelHandler) as httpd:
        log.info(f"Painel running on http://0.0.0.0:{PORT}")
        httpd.serve_forever()
