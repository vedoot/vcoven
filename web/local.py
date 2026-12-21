"""Serve the public UI and build CIAs on loopback without cloud storage."""
from io import BytesIO
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from flask import Flask, abort, jsonify, request, send_file

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / 'web/public'
app = Flask(__name__, static_folder=None)
app.config.update(MAX_CONTENT_LENGTH=96 << 20, TRUSTED_HOSTS=['localhost', '127.0.0.1'])


@app.get('/')
def index():
    html = (PUBLIC / 'index.html').read_text()
    start = html.index('<!-- hosted telemetry -->')
    end = html.index('<!-- end hosted telemetry -->')
    html = html[:start] + '<script>window.track = () => {}</script>' + html[end:]
    return html.replace('<head>', '<head><meta name="vcoven-local" content="1">', 1)


@app.get('/intro-worker.js')
@app.get('/mgba/mgba.js')
@app.get('/mgba/mgba.wasm')
@app.get('/cartridge.png')
@app.get('/media.js')
@app.get('/favicon.svg')
def asset():
    return send_file(PUBLIC / request.path[1:])


@app.post('/local-build')
def build():
    if request.headers.get('Origin') != request.host_url.rstrip('/') or request.headers.get('X-VCoven') != 'local':
        abort(403)
    if any(key not in request.files for key in ('rom', 'icon', 'banner')):
        return jsonify(error='Select a ROM, icon and banner.'), 400
    with tempfile.TemporaryDirectory(prefix='vcoven-local-') as tmp:
        work = Path(tmp)
        cmd = [sys.executable, str(ROOT / 'vcoven.py'), 'build', 'game.gba',
               '--icon', 'icon.png', '--banner', 'banner.png', '-o', 'game.cia']
        for key, path in [('rom','game.gba'), ('icon','icon.png'), ('banner','banner.png'), ('sound','clip.wav')]:
            if key in request.files:
                request.files[key].save(work / path)
        if request.form.get('rotate-cartridge') == 'true':
            cmd.append('--rotate-cartridge')
            if request.form.get('cartridge-back'):
                cmd.append('--cartridge-back=' + request.form['cartridge-back'])
        if 'sound' in request.files:
            cmd.extend(['--sound', 'clip.wav'])
        title = request.form.get('title', '').strip()
        if not title:
            return jsonify(error='Enter a title.'), 400
        for name in ('title', 'title-id', 'publisher', 'product-code', 'long-title', 'save-type'):
            if request.form.get(name, '').strip():
                cmd.append(f'--{name}={request.form[name].strip()}')
        try:
            result = subprocess.run(cmd, cwd=work, env=dict(os.environ, VCOVEN_DATA_DIR=tmp),
                                    capture_output=True, text=True, timeout=120)
        except subprocess.TimeoutExpired:
            return jsonify(error='Local build timed out.'), 504
        if result.returncode:
            return jsonify(error=result.stderr.strip().splitlines()[-1] if result.stderr.strip() else 'Build failed.'), 400
        return send_file(BytesIO((work / 'game.cia').read_bytes()), as_attachment=True,
                         download_name='game.cia', mimetype='application/octet-stream')


if __name__ == '__main__':
    app.run(host='127.0.0.1', port=8765)
