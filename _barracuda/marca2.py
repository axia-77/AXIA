from marca import *
from playwright.sync_api import sync_playwright
def onda(w,y0,y1,amp,n=3,r=5):
    L=w/n; d=f"M0 {y0}"
    for i in range(n): d+=f"C{i*L+L*.3} {y0-amp} {i*L+L*.7} {y0+amp} {(i+1)*L} {y0}"
    return d+f"L{w} {y1-r}Q{w} {y1} {w-r} {y1}L{r} {y1}Q0 {y1} 0 {y1-r}Z"
def marca(folga=4,amp=5,alt=46):
    P,w,h=palavra('/home/claude/fontes/node_modules/@fontsource/poppins/files/poppins-latin-900-normal.woff2',esp=-14)
    y=h-4; y1=y+alt
    topo=caminho(onda(w,y-folga,y1+20,amp)); agua=caminho(onda(w,y,y1,amp))
    letras=pathops.op(P,topo,pathops.PathOp.DIFFERENCE)
    s=(alt-13)/200; lar=min(w*.86,1000*s*1.9); sx=lar/1000; t=(sx,0,0,s,(w-lar)/2,y+8)
    agua=pathops.op(agua,caminho(PEIXE,t),pathops.PathOp.DIFFERENCE); agua=uniao(agua,circ(*OLHO,t))
    return uniao(letras,agua),w,y1
if __name__=='__main__':
    o=[]
    for a in ((4,5,46),(0,0,42),(4,6,54)):
        R,w,h=marca(*a)
        for W in (560,170): o.append(f'<svg viewBox="-4 -4 {w+8:.0f} {h+8:.0f}" style="width:{W}px;margin:14px;display:block"><path d="{svg(R)}" fill="#005824"/></svg>')
    R,w,h=marca(4,5,46); o.append(f'<div style="background:#005824;padding:16px"><svg viewBox="-4 -4 {w+8:.0f} {h+8:.0f}" style="width:190px"><path d="{svg(R)}" fill="#fff"/></svg></div>'); print(len(svg(R)),w,h)
    open('t.html','w').write('<body style="display:grid;grid-template-columns:600px 240px;background:#DDEFFA">'+''.join(o))
    with sync_playwright() as p:
        b=p.chromium.launch(executable_path='/usr/bin/google-chrome'); g=b.new_page(viewport={'width':860,'height':600}); g.goto('file:///home/claude/fontes/t.html'); g.screenshot(path='t.png',full_page=True)
