"""Makes Venclave-Display.ttf, the headline font: Inter Display Extra Bold, letters closer together, Latin only.
    python headline.py InterDisplay-ExtraBold.ttf Venclave-Display.ttf
Inter comes from https://github.com/rsms/inter/releases (extras/ttf). Its licence is in Inter-LICENSE.txt."""
import sys
from fontTools import subset
from fontTools.ttLib import TTFont

CLOSER = 0.032  # of the font's size

font = TTFont(sys.argv[1])
options = subset.Options(layout_features=["kern", "liga", "calt", "ccmp", "locl", "mark"], name_IDs=["*"], hinting=False)
cut = subset.Subsetter(options)
cut.populate(unicodes=[*range(0x20, 0x250), *range(0x2010, 0x2027), 0x20AC, 0x2122])
cut.subset(font)
less = round(font["head"].unitsPerEm * CLOSER)
for glyph, (wide, left) in font["hmtx"].metrics.items():
    if wide:
        font["hmtx"][glyph] = (wide - less, left)
names = font["name"]
for i in (16, 17, 21, 22, 25):
    names.removeNames(nameID=i)
for i, text in {1: "Venclave Display", 2: "Regular", 3: "Venclave Display 1", 4: "Venclave Display", 6: "VenclaveDisplay"}.items():
    names.setName(text, i, 3, 1, 0x409)
font["OS/2"].usWeightClass = 400
font["OS/2"].fsSelection = font["OS/2"].fsSelection & ~0x21 | 0x40
font["head"].macStyle = 0
font.save(sys.argv[2])
