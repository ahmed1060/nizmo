"""Writes lib/app-icon-letters.json: the outline of each letter a company's
installed icon may show (lib/app-icon-draw.ts), as a server has no typefaces
to draw text with. From the same two typefaces the side bar's letter is in, at
its weight. Run again after either changes:

    pip install fonttools brotli && python scripts/app-icon-letters.py

Each is [width, height, path], in thousandths of the type size, around its own
middle.
"""
import json
from pathlib import Path

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parent.parent
WEIGHT = 600
LETTERS = {
    "inter/latin.woff2": "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
    "noto-sans-arabic/arabic.woff2": "ءآأؤإئابةتثجحخدذرزسشصضطظعغفقكلمنهوىيپچڤکگ٠١٢٣٤٥٦٧٨٩",
}

out = {}
for file, letters in LETTERS.items():
    font = TTFont(ROOT / "app/typefaces" / file)
    axes = {axis.axisTag: axis.defaultValue for axis in font["fvar"].axes}
    font = instantiateVariableFont(font, {**axes, "wght": WEIGHT})
    names, glyphs, unit = font.getBestCmap(), font.getGlyphSet(), 1000 / font["head"].unitsPerEm
    for letter in letters:
        glyph = glyphs[names[ord(letter)]]
        bounds = BoundsPen(glyphs)
        glyph.draw(bounds)
        left, bottom, right, top = bounds.bounds
        path = SVGPathPen(glyphs, ntos=lambda n: str(round(n)))
        glyph.draw(TransformPen(path, (unit, 0, 0, -unit, -unit * (left + right) / 2, unit * (bottom + top) / 2)))
        out[letter] = [round(unit * (right - left)), round(unit * (top - bottom)), path.getCommands()]

rows = ",\n".join(f"  {json.dumps(k, ensure_ascii=False)}: {json.dumps(v)}" for k, v in out.items())
(ROOT / "lib/app-icon-letters.json").write_text(f"{{\n{rows}\n}}\n", encoding="utf-8")
