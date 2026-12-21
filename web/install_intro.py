"""Install the optional browser-only mGBA runtime. No npm scripts are run."""
import hashlib
from pathlib import Path
from urllib.request import urlopen

# Unmodified MPL-2.0 distribution, https://github.com/wasm-gaming/mGBA-wasm
BASE = 'https://cdn.jsdelivr.net/npm/@wasm-gaming/mgba-wasm@0.3.1/dist/mgba/'
FILES = {
    'mgba.js': 'ef1f13f1ef52661f1991661f0f20c66147011986e68050537c14f54e26a247c6',
    'mgba.wasm': '18067e5ab559786a75b891687de2bb622dbfad04adc0cfefa878c244f1f8e50f',
}

if __name__ == '__main__':
    folder = Path(__file__).resolve().parent / 'public' / 'mgba'
    folder.mkdir(exist_ok=True)
    for name, digest in FILES.items():
        with urlopen(BASE + name, timeout=30) as response:
            data = response.read(2 << 20)
        if hashlib.sha256(data).hexdigest() != digest:
            raise SystemExit(f'Unexpected checksum for {name}')
        (folder / name).write_bytes(data)
        print(f'Installed {name}')
