#!/usr/bin/env bash
# Build the demo resumes (PDF + DOCX) from demo/resumes-src/*.md and refresh the test fixtures.
# Needs LibreOffice (`soffice`) and python3. Only fictional text from demo/ is ever converted.
#
# Usage: bash scripts/build-demo.sh
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
src="$root/demo/resumes-src"
out="$root/demo/resumes"
fixtures="$root/src/tests/fixtures"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

command -v soffice >/dev/null || { echo "soffice (LibreOffice) is required" >&2; exit 1; }
command -v python3 >/dev/null || { echo "python3 is required" >&2; exit 1; }

mkdir -p "$out" "$fixtures"
rm -f "$out"/*.pdf "$out"/*.docx

# A private profile keeps this run independent of any LibreOffice window the user has open.
lo() { soffice "-env:UserInstallation=file://$work/profile" --headless --norestore "$@" >/dev/null 2>&1; }

# One <p> per source line, so a label split over two lines stays split in the output.
to_html() {
  local md="$1" html="$2"
  {
    printf '<!doctype html><html><head><meta charset="utf-8">'
    printf '<style>body{font-family:"PingFang SC","Songti SC",sans-serif;font-size:11pt}p{margin:0 0 4pt}</style></head><body>\n'
    sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' \
        -e 's/^$/\&nbsp;/' -e 's/^/<p>/' -e 's/$/<\/p>/' "$md"
    printf '\n</body></html>\n'
  } > "$html"
}

for md in "$src"/*.md; do
  name="$(basename "$md" .md)"
  html="$work/$name.html"
  to_html "$md" "$html"
  lo --infilter="HTML (StarWriter)" --convert-to pdf:writer_pdf_Export --outdir "$out" "$html"
  lo --infilter="HTML (StarWriter)" --convert-to docx:"MS Word 2007 XML" --outdir "$out" "$html"
  [ -f "$out/$name.pdf" ] && [ -f "$out/$name.docx" ] || { echo "conversion failed for $name" >&2; exit 1; }
done

# Test fixtures: one real PDF, one real DOCX (different fictional people).
cp "$out/林晓雯-简历.pdf" "$fixtures/sample.pdf"
cp "$out/周明哲_简历.docx" "$fixtures/sample.docx"

# legacy.doc: the old Word format, which the app rejects.
to_html "$src/周明哲_简历.md" "$work/legacy.html"
lo --infilter="HTML (StarWriter)" --convert-to doc:"MS Word 97" --outdir "$work" "$work/legacy.html"
cp "$work/legacy.doc" "$fixtures/legacy.doc"

# scanned.pdf: a PDF that holds only a picture, so it has no text layer.
python3 - "$work/page.png" <<'PY'
import struct, sys, zlib
w, h = 600, 800
row = b"\x00" + b"\xf0\xf0\xf0" * w
raw = row * h
def chunk(tag, data):
    body = tag + data
    return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)
png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) \
    + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")
open(sys.argv[1], "wb").write(png)
PY
lo --convert-to pdf --outdir "$work" "$work/page.png"
cp "$work/page.pdf" "$fixtures/scanned.pdf"

echo "built: $(ls "$out"/*.pdf | wc -l | tr -d ' ') pdf, $(ls "$out"/*.docx | wc -l | tr -d ' ') docx, fixtures: $(ls "$fixtures" | tr '\n' ' ')"
