"""Same 256-bit difference hash as web/src/lib/photoCheck.js (photoFingerprint).

Used to fill the fingerprint of photos sent before the browser made one:
    python scripts/photo_hash.py storage/app/public/cleaning-tasks/task-1-....jpg
prints 64 hex characters per file.
"""
import sys

from PIL import Image

COLS, ROWS, CELL = 17, 16, 8


def photo_hash(path: str) -> str:
    w, h = COLS * CELL, ROWS * CELL
    img = Image.open(path).convert('RGB').resize((w, h), Image.LANCZOS)
    px = img.load()
    cells = [0.0] * (COLS * ROWS)
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            cells[(y // CELL) * COLS + (x // CELL)] += 0.299 * r + 0.587 * g + 0.114 * b
    bits = []
    for r in range(ROWS):
        for c in range(COLS - 1):
            bits.append('1' if cells[r * COLS + c] < cells[r * COLS + c + 1] else '0')
    return ''.join(f'{int("".join(bits[i:i + 4]), 2):x}' for i in range(0, len(bits), 4))


if __name__ == '__main__':
    for p in sys.argv[1:]:
        print(photo_hash(p))
