from PIL import Image, ImageDraw

def base(size, top, bottom):
    img = Image.new('RGB', (size, size))
    d = ImageDraw.Draw(img)
    for y in range(size):
        t = y / (size - 1)
        d.line([(0, y), (size, y)], fill=tuple(int(top[i] + (bottom[i]-top[i])*t) for i in range(3)))
    return img.convert('RGBA')

def layer(size):
    return Image.new('RGBA', (size, size), (0, 0, 0, 0))

def make(size, ss=4):
    S = size * ss
    img = base(S, (251, 224, 234), (238, 182, 204))   # #FCE9F0 -> #F1C5D6

    # soft highlight, top-left
    ov = layer(S); d = ImageDraw.Draw(ov)
    d.ellipse([-0.35*S, -0.55*S, 1.15*S, 0.75*S], fill=(255, 255, 255, 70))
    img = Image.alpha_composite(img, ov)

    # note card inside the maskable safe zone (22%..78%)
    x0, y0 = 0.220*S, 0.220*S
    x1, y1 = 0.780*S, 0.780*S
    r = 0.072*S
    ov = layer(S); d = ImageDraw.Draw(ov)
    d.rounded_rectangle([x0, y0 + 0.016*S, x1, y1 + 0.016*S], radius=r, fill=(176, 112, 138, 85))
    img = Image.alpha_composite(img, ov)

    ov = layer(S); d = ImageDraw.Draw(ov)
    d.rounded_rectangle([x0, y0, x1, y1], radius=r, fill=(255, 255, 255, 255))
    img = Image.alpha_composite(img, ov)

    # folded corner, top-right
    f = 0.150*S
    ov = layer(S); d = ImageDraw.Draw(ov)
    d.polygon([(x1-f, y0+r*0.26), (x1-r*0.26, y0+r*0.26), (x1-r*0.26, y0+f)],
              fill=(249, 223, 232, 255))
    img = Image.alpha_composite(img, ov)

    # ruled lines
    cw = x1 - x0
    lw = 0.042*S
    lx = x0 + cw*0.14
    ly0 = y0 + cw*0.185
    step = cw*0.215
    widths = [0.74, 0.74, 0.46]
    ov = layer(S); d = ImageDraw.Draw(ov)
    for i in range(3):
        w = cw*widths[i]
        y = ly0 + step*i
        d.rounded_rectangle([lx, y, lx+w, y+lw], radius=lw/2,
                            fill=(229, 107, 147, 255) if i == 0 else (243, 186, 204, 255))
    img = Image.alpha_composite(img, ov)

    return img.convert('RGB').resize((size, size), Image.LANCZOS)

for s, name in ((512,'icon-512.png'), (192,'icon-192.png'), (180,'apple-touch-icon.png'), (32,'favicon-32.png')):
    make(s, 8 if s <= 64 else 4).save(name)
    print('wrote', name)
