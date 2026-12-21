"""Rebuild the optional rotating cartridge CGFX using Python 3.12, Pillow,
gltflib and skyfloogle/pycgfx at 6c2e0cd53a5f4c3265b9aa9a1f30806f8291116e.
Usage: python scripts/build_cartridge.py /path/to/pycgfx/main.py
The converter is only needed to regenerate this blank template.
"""
import json
import math
import struct
import subprocess
import sys
import tempfile
from pathlib import Path


root = Path(__file__).resolve().parents[1]
positions, normals, uv, indices = [], [], [], []


# Match the static banner's center and leave room for perspective at mid-turn.
SCALE = 0.60
CENTER_Y = -1
PLASTIC_UV = (4/256, 0.25)


def add_face(vertices, normal):
    base = len(positions)
    for x, y, z in vertices:
        positions.append((x*SCALE, y*SCALE + CENTER_Y, z*SCALE))
        normals.append(normal)
        # The upper half accepts the game label. Reverse U on the lower
        # half so the embossed lettering reads left-to-right after 180°.
        if normal[2] > 0:
            uv.append((0.5 + x / 40, 0.25 - y / 40))
        elif normal[2] < 0:
            uv.append((0.5 - x / 33.2, 0.75 - (y - 0.05) / 38.6))
        else:
            uv.append(PLASTIC_UV)
    for j in range(1, len(vertices)-1):
        indices.extend([base, base+j, base+j+1])


# Counterclockwise profiles in the image plane. A narrow lip and bevels
# keep the silhouette visible as the cartridge turns edge-on.
def extrude(profile):
    depth = 1.45
    for sign in (1, -1):
        add_face([(x,y,sign*depth) for x,y in profile[::sign]], (0,0,sign))
    for (x,y),(u,v) in zip(profile,profile[1:]+profile[:1]):
        length = math.hypot(u-x,v-y)
        add_face([(x,y,depth),(x,y,-depth),(u,v,-depth),(u,v,depth)],
                 ((v-y)/length,(x-u)/length,0))


extrude([(-15.1,-9.45),(15.1,-9.45),(15.5,-9.05),(15.5,5.95),
         (-15.5,5.95),(-15.5,-9.05)])
extrude([(-16.4,5.95),(16.4,5.95),(16.4,8.35),(16,9.1),
         (15.3,9.55),(-15.3,9.55),(-16,9.1),(-16.4,8.35)])

data = bytearray()
views, accessors = [], []


def accessor(values, kind, integer=False):
    while len(data) % 4:
        data.append(0)
    start = len(data)
    for item in values:
        row = (item,) if kind == 'SCALAR' else item
        data.extend(struct.pack('<' + ('H' if integer else 'f')*len(row), *row))
    views.append(dict(buffer=0, byteOffset=start, byteLength=len(data)-start))
    accessors.append(dict(bufferView=len(views)-1, componentType=5123 if integer else 5126,
                          count=len(values), type=kind))
    return len(accessors)-1


attrs = dict(POSITION=accessor(positions,'VEC3'), NORMAL=accessor(normals,'VEC3'),
             TEXCOORD_0=accessor(uv,'VEC2'))
primitive = dict(attributes=attrs, indices=accessor(indices,'SCALAR',True), material=0)
# HOME Menu rotates the entire scene. An independent turn on the mesh
# can oppose the menu's motion and make a half-turn appear to reverse.
model = dict(asset=dict(version='2.0'), scene=0, scenes=[dict(nodes=[0])],
             nodes=[dict(name='Cartridge', mesh=0)],
             meshes=[dict(name='Shell',primitives=[primitive])],
             materials=[dict(name='Case',pbrMetallicRoughness=dict(
                 baseColorTexture=dict(index=0),metallicFactor=0,roughnessFactor=1))],
             images=[dict(uri='blank.png')],textures=[dict(source=0)],
             buffers=[dict(uri='mesh.bin',byteLength=len(data))],bufferViews=views,accessors=accessors)
with tempfile.TemporaryDirectory() as directory:
    path = Path(directory)
    (path/'mesh.bin').write_bytes(data)
    (path/'shell.gltf').write_text(json.dumps(model))
    (path/'blank.png').write_bytes(Path(__file__).with_name('cartridge-atlas.png').read_bytes())
    subprocess.run([sys.executable,sys.argv[1],str(path/'shell.gltf')],check=True)
    result = (path/'shell.cgfx').read_bytes()
    assert result.count(bytes([15])*65536) == 1 and b'CANM' not in result and len(result) <= 0x80000
    assert result.index(bytes([15])*65536) % 128 == 0
    for folder in (root/'template', root/'web/server/template'):
        (folder/'cartridge.cgfx').write_bytes(result)
