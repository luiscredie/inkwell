# A small JPEG of a screenshot as base64, for the job's log (native-play-check.mjs).
import base64, io, sys
from PIL import Image
i = Image.open(sys.argv[1]).convert("RGB"); i.thumbnail((300, 660)); b = io.BytesIO(); i.save(b, "JPEG", quality=55)
print(base64.b64encode(b.getvalue()).decode())
