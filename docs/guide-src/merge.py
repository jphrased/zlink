import os, sys
from pypdf import PdfWriter
OUT = os.environ.get('GUIDE_OUT', '/tmp/pdf')
dest = sys.argv[1] if len(sys.argv) > 1 else os.path.join(OUT, 'ZLink-Complete-Feature-Guide.pdf')
w = PdfWriter()
for f in ('cover.pdf', 'body.pdf'):
    w.append(os.path.join(OUT, f))
w.compress_identical_objects()
w.write(dest)
print(dest)
