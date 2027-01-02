import pathops
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.svgLib.path import parse_path
# Barracuda olhando para a direita, caixa 0..1000 x 0..200
PEIXE="""M992 104 C960 86 915 70 862 58 C820 49 770 45 715 44 L690 44 C676 22 660 8 640 2 C642 18 640 32 634 43 C560 42 470 46 395 54 C384 34 366 20 344 14 C347 32 344 48 336 61 C262 71 190 82 130 90 C92 64 50 34 4 20 C26 52 42 78 50 101 C42 126 26 154 6 186 C52 170 94 142 132 114 C190 122 262 132 330 139 C340 152 346 168 346 184 C366 178 382 164 392 145 C440 149 500 152 560 153 C572 166 580 180 584 196 C604 188 618 172 626 153 C700 152 780 146 842 138 C880 133 925 126 968 117 L870 112 C910 110 955 108 992 104Z"""
OLHO=(880,86,11)
def caminho(d,t=(1,0,0,1,0,0)):
    p=pathops.Path(); parse_path(d,TransformPen(p.getPen(),t)); return p
def circ(cx,cy,r,t):
    k=.5523*r; return caminho(f"M{cx-r} {cy}C{cx-r} {cy-k} {cx-k} {cy-r} {cx} {cy-r}C{cx+k} {cy-r} {cx+r} {cy-k} {cx+r} {cy}C{cx+r} {cy+k} {cx+k} {cy+r} {cx} {cy+r}C{cx-k} {cy+r} {cx-r} {cy+k} {cx-r} {cy}Z",t)
def svg(p,n=1):
    s=SVGPathPen(None,ntos=lambda v:('%.*f'%(n,v)).rstrip('0').rstrip('.') if n else str(round(v))); p.draw(s); return s.getCommands()
def palavra(fonte,esp=-6,esc=.1):
    t=TTFont(fonte); gs=t.getGlyphSet(); cm=t.getBestCmap(); P=pathops.Path(); x=0; cap=t['OS/2'].sCapHeight or 700
    for c in 'BARRACUDA':
        g=gs[cm[ord(c)]]; g.draw(TransformPen(P.getPen(),(esc,0,0,-esc,x*esc,cap*esc))); x+=g.width+esp
    return P,x*esc,cap*esc
def uniao(*a):
    r=pathops.Path(); pathops.union([c for p in a for c in p.contours],r.getPen()); return r
if __name__=='__main__':
    o=[]
    for f in ['poppins/files/poppins-latin-900-normal.woff2','archivo-black/files/archivo-black-latin-400-normal.woff2','rowdies/files/rowdies-latin-700-normal.woff2']:
        P,w,h=palavra('/home/claude/fontes/node_modules/@fontsource/'+f)
        for alt,y in((.42,.33),(.5,.28)):
            sx=(w*1.0)/1000; sy=h*alt/200; t=(sx,0,0,sy,0,h*y)
            R=pathops.op(P,caminho(PEIXE,t),pathops.PathOp.DIFFERENCE)
            o.append(f'<svg viewBox="-6 -4 {w+12:.0f} {h+8:.0f}" style="width:560px;display:block;margin:14px"><path d="{svg(R)}" fill="#005824"/></svg>')
            o.append(f'<svg viewBox="-6 -4 {w+12:.0f} {h+8:.0f}" style="width:150px;display:block;margin:14px"><path d="{svg(R)}" fill="#005824"/></svg>')
    o.append(f'<svg viewBox="0 0 1000 200" style="width:560px;margin:14px"><path d="{PEIXE}" fill="#005824"/></svg>')
    open('t.html','w').write('<body style="display:grid;grid-template-columns:600px 200px;background:#DDEFFA">'+''.join(o))
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        b=p.chromium.launch(executable_path='/usr/bin/google-chrome'); g=b.new_page(viewport={'width':820,'height':900}); g.goto('file:///home/claude/fontes/t.html'); g.screenshot(path='t.png',full_page=True)
