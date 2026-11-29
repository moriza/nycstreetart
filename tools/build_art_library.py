#!/usr/bin/env python3
"""Index the art library: art source/<artist>/... → art-library.json

Run from anywhere:   python3 tools/build_art_library.py
The launcher runs it automatically every time, so new PNGs show up on the next open.

Folder layout
-------------
art source/
  Some Artist/
    artist.json            optional: {"name": "...", "url": "...", "note": "...", "kind": "sticker"}
    big-piece.png          kind guessed from the file name, else the artist's "kind", else graffiti
    stickers/              a subfolder named stickers / posters / wheatpaste / graffiti sets the kind
      eye.png
    posters/
      show-flyer@1.2m.png  "@1.2m" or "@30cm" in the name sets the default width on the wall

Kinds: graffiti, wheatpaste, sticker. Images: .png (best, keeps transparency), .jpg, .jpeg, .webp, .gif.
No third-party packages needed (image sizes are read straight from the file headers).
"""
import json, os, re, struct, sys, time
from urllib.parse import quote

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_NAME = 'art source'
SRC = os.path.join(ROOT, SRC_NAME)
OUT = os.path.join(ROOT, 'art-library.json')
EXTS = {'.png', '.jpg', '.jpeg', '.webp', '.gif'}
BIG_PX, BIG_BYTES = 2048, 3_000_000

KIND_WORDS = [
    ('sticker', re.compile(r'(^|[\s_\-./])(stickers?|stkr|slaps?)([\s_\-./@]|$)', re.I)),
    ('wheatpaste', re.compile(r'(^|[\s_\-./])(wheat ?paste|paste ?ups?|posters?|flyers?|paste)([\s_\-./@]|$)', re.I)),
    ('graffiti', re.compile(r'(^|[\s_\-./])(graffiti|graff|tags?|throw ?ups?|throwies|pieces?|murals?|bombs?)([\s_\-./@]|$)', re.I)),
]
WIDTH_RE = re.compile(r'@\s*(\d+(?:\.\d+)?)\s*(m|cm)\b', re.I)


def slug(s):
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-') or 'artist'


def image_size(path):
    """(width, height) from PNG / JPEG / GIF / WebP headers, or (None, None)."""
    try:
        with open(path, 'rb') as f:
            head = f.read(32)
            if head[:8] == b'\x89PNG\r\n\x1a\n':
                return struct.unpack('>II', head[16:24])
            if head[:6] in (b'GIF87a', b'GIF89a'):
                return struct.unpack('<HH', head[6:10])
            if head[:4] == b'RIFF' and head[8:12] == b'WEBP':
                f.seek(12); chunk = f.read(4); f.seek(20); data = f.read(10)
                if chunk == b'VP8X':
                    return (int.from_bytes(data[4:7], 'little') + 1, int.from_bytes(data[7:10], 'little') + 1)
                if chunk == b'VP8L':
                    b = data[1:5]; bits = int.from_bytes(b, 'little')
                    return ((bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1)
                if chunk == b'VP8 ':
                    return struct.unpack('<HH', data[6:10])
            if head[:2] == b'\xff\xd8':
                f.seek(2)
                while True:
                    m = f.read(2)
                    if len(m) < 2 or m[0] != 0xFF: break
                    if m[1] in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                        f.read(3); h, w = struct.unpack('>HH', f.read(4)); return (w, h)
                    seg = struct.unpack('>H', f.read(2))[0]; f.seek(seg - 2, 1)
    except Exception:
        pass
    return (None, None)


def guess_kind(rel_parts, default):
    # folder names first (closest folder wins), then the file name
    for part in reversed(rel_parts):
        for kind, rx in KIND_WORDS:
            if rx.search(' ' + part + ' '):
                return kind
    return default


def title_from(name):
    stem = WIDTH_RE.sub('', os.path.splitext(name)[0])
    return re.sub(r'[_\-]+', ' ', stem).strip().capitalize() or name


def main():
    if not os.path.isdir(SRC):
        os.makedirs(SRC, exist_ok=True)
        print(f'Created "{SRC_NAME}/". Add one folder per artist with PNGs inside, then run this again.')
    artists, warnings = [], []
    for entry in sorted(os.listdir(SRC), key=str.lower):
        adir = os.path.join(SRC, entry)
        if entry.startswith('.') or not os.path.isdir(adir):
            continue
        meta = {}
        mpath = os.path.join(adir, 'artist.json')
        if os.path.exists(mpath):
            try:
                with open(mpath, encoding='utf-8') as f: meta = json.load(f)
            except Exception as e:
                warnings.append(f'{entry}/artist.json could not be read ({e}); using defaults')
        default_kind = meta.get('kind', 'graffiti')
        if default_kind not in ('graffiti', 'wheatpaste', 'sticker'): default_kind = 'graffiti'
        pieces = []
        for dirpath, dirnames, filenames in os.walk(adir):
            dirnames[:] = sorted(d for d in dirnames if not d.startswith('.'))
            for fn in sorted(filenames, key=str.lower):
                ext = os.path.splitext(fn)[1].lower()
                if ext not in EXTS or fn.startswith('.'): continue
                full = os.path.join(dirpath, fn)
                rel = os.path.relpath(full, ROOT).split(os.sep)
                inner = os.path.relpath(full, adir).split(os.sep)   # path inside the artist folder
                w, h = image_size(full)
                size = os.path.getsize(full)
                if (w and max(w, h) > BIG_PX) or size > BIG_BYTES:
                    warnings.append(f'{entry}/{"/".join(inner)} is large ({w}×{h}, {size // 1024} KB). '
                                    f'The app shows art at ≤512 px; resizing to ~1024 px keeps the one-file build small.')
                piece = {
                    'file': '/'.join(quote(p) for p in rel),
                    'title': title_from(fn),
                    'kind': guess_kind([*inner[:-1], fn], default_kind),
                    'w': w, 'h': h,
                }
                m = WIDTH_RE.search(fn)
                if m:
                    v = float(m.group(1)); piece['widthM'] = v / 100 if m.group(2).lower() == 'cm' else v
                pieces.append(piece)
        if not pieces:
            warnings.append(f'{entry}/ has no images yet')
            continue
        artists.append({
            'id': slug(entry), 'name': meta.get('name', entry),
            'url': meta.get('url', ''), 'note': meta.get('note', ''),
            'pieces': pieces,
        })
    lib = {'generated': time.strftime('%Y-%m-%d %H:%M'), 'source': SRC_NAME, 'artists': artists}
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(lib, f, indent=1, ensure_ascii=False)
    n = sum(len(a['pieces']) for a in artists)
    kinds = {}
    for a in artists:
        for p in a['pieces']: kinds[p['kind']] = kinds.get(p['kind'], 0) + 1
    print(f'Art library: {len(artists)} artists, {n} pieces {kinds} → art-library.json')
    for wmsg in warnings: print('  note:', wmsg)


if __name__ == '__main__':
    sys.exit(main())
