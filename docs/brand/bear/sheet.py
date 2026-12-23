# 곰돌이 장면(PNG)들을 앱이 쓰는 그림 한 장으로 모은다: python sheet.py <장면 폴더> <만들 파일.webp>
# 가로: 자세(FRAMES 순서), 세로: 배(RAM) 세 단계. 순서를 바꾸면 src/renderer/src/state/pcBear.ts도 함께 고친다.
import sys
from pathlib import Path
from PIL import Image

FRAMES = ['0-0', '1-0', '1-6', '2-0', '2-1', '2-2', '2-5', '2-6', '3-0', '3-1']
BELLIES = ['0.05', '0.5', '1']
HEIGHT = 84  # 화면 높이 28px의 3배 (또렷한 화면용)

folder, target = Path(sys.argv[1]), sys.argv[2]
images = [[Image.open(folder / f'{belly}-{frame}.png').convert('RGBA') for frame in FRAMES] for belly in BELLIES]
boxes = [image.getchannel('A').point(lambda a: 255 if a > 8 else 0).getbbox() for row in images for image in row]
left, top = min(b[0] for b in boxes), min(b[1] for b in boxes)
right, bottom = max(b[2] for b in boxes), max(b[3] for b in boxes)
width = round((right - left) * HEIGHT / (bottom - top) / 3) * 3
sheet = Image.new('RGBA', (width * len(FRAMES), HEIGHT * len(BELLIES)))
for y, row in enumerate(images):
    for x, image in enumerate(row):
        sheet.paste(image.crop((left, top, right, bottom)).resize((width, HEIGHT), Image.LANCZOS), (x * width, y * HEIGHT))
sheet.save(target, quality=88, method=6)
print(f'한 장면 {width}x{HEIGHT} (화면에서 {width // 3}x{HEIGHT // 3})')
