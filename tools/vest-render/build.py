"""控制頁背心照片的最後一步：去雜點，直向排成 docs/vest.webp（需要 numpy、opencv-python、Pillow）
1. node sim.js 1          布料充氣模擬，約 20 秒
2. node render.js 110 720 路徑追蹤，約 10 分鐘
3. python build.py
"""
import os, numpy as np, cv2
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__)); W = 720; key = []
for i in range(13):
    f = open(f'{HERE}/out/vest{i}.pfm', 'rb'); f.readline(); w, h = map(int, f.readline().split()); f.readline()
    a = np.frombuffer(f.read(), '<f4').reshape(h, w, 3).copy()
    a = np.where(a < .75, a, .75 + .25 * (1 - np.exp(-(a - .75) / .25)))
    s = np.clip(np.where(a <= .0031308, a * 12.92, 1.055 * np.maximum(a, 1e-6) ** (1 / 2.4) - .055), 0, 1)
    b = (s * 255 + .5).astype('uint8')
    d = cv2.fastNlMeansDenoisingColored(b, None, 2.2, 3, 5, 15)
    key.append(np.array(Image.fromarray(d).resize((W, round(W * 1.16)), Image.LANCZOS)))
p = os.path.join(HERE, '..', '..', 'docs', 'vest.webp')
Image.fromarray(np.concatenate(key)).save(p, 'WEBP', quality=84, method=6); print(len(key), '張', os.path.getsize(p) // 1024, 'KB')
