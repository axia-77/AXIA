# Lince geométrico (facetas com vãos), no estilo da abelha do APIS.
S = 3.2; OX = 1024 - 256 * S; OY = 1024 - 245 * S
def P(x, y): return (OX + x * S, OY + y * S)
def mir(p): return (512 - p[0], p[1])
V = dict(A=(132,205), B=(208,165), C=(112,66), D=(256,152), F=(150,258), Q=(202,236), Pm=(256,236),
         R1=(98,300), R2=(58,356), R3=(126,374), J1=(176,404), K=(256,446), N=(256,334), M=(214,350))
tri = [("C","A","B"), ("B","D","Pm","Q"), ("A","B","Q","F"),
       ("F","R1","R3"), ("R1","R2","R3"), ("F","R3","J1"), ("Q","F","J1","M"),
       ("Q","Pm","N","M"), ("M","J1","K","N")]
def encolhe(pts, d):
    cx = sum(p[0] for p in pts)/len(pts); cy = sum(p[1] for p in pts)/len(pts)
    out = []
    for x, y in pts:
        dx, dy = cx-x, cy-y; L = (dx*dx+dy*dy) ** .5
        out.append((x+dx/L*d, y+dy/L*d))
    return out
def path(pts): return "M" + "L".join("%.1f %.1f" % P(*p) for p in pts) + "Z"
polys = []
for t in tri:
    pts = [V[k] for k in t]
    polys.append(encolhe(pts, 7))
    m = [mir(p) for p in pts]
    if m != pts: polys.append(encolhe(m, 7))
# tufos das orelhas
tufo = [(104,18),(110,74),(122,70)]
polys += [encolhe(tufo, 1.5), encolhe([mir(p) for p in tufo], 1.5)]
corpo = "".join(path(p) for p in polys)
# olhos (dourado) com fenda, e nariz recortado
olho = [(176,286),(214,270),(236,292),(204,302)]
fenda = [(205,276),(209,288),(205,299),(201,288)]
olhos = path(olho) + path([mir(p) for p in olho])
fendas = path(fenda) + path([mir(p) for p in fenda])
nariz = path([(238,322),(274,322),(256,342)])
grad = '<linearGradient id="lynxG" x1="291" y1="0" x2="1757" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#2BC4C4"/><stop offset="0.55" stop-color="#4FA3E0"/><stop offset="1" stop-color="#7B8CFF"/></linearGradient>'
def simbolo(idg):
    return (corpo.replace("", "") , idg)
g = '<path d="%s" fill="url(#%s)"/><path d="%s" fill="#0A1C2E"/><path d="%s" fill="#D4AF37"/><path d="%s" fill="#0A1C2E"/><path d="%s" fill="#0A1C2E"/>'
# 1) ícone do app (fundo azul-marinho arredondado)
icone = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2048 2048"><defs>%s</defs><rect width="2048" height="2048" rx="450" fill="#0A1C2E"/><g transform="translate(1024 1024) scale(0.9) translate(-1024 -1024)">%s</g></svg>' % (grad, g % (corpo, "lynxG", olhos, olhos, fendas, nariz))
# o segundo path navy de olhos é sobrescrito pelo dourado; mantemos simples
icone = icone.replace('<path d="%s" fill="#0A1C2E"/><path d="%s" fill="#D4AF37"/>' % (olhos, olhos), '<path d="%s" fill="#D4AF37"/>' % olhos)
open("icone.svg", "w").write(icone)
# 2) símbolo solto (para a barra lateral), sem fundo
ys = [P(*p)[1] for poly in polys for p in poly]; xs = [P(*p)[0] for poly in polys for p in poly]
vb = "%d %d %d %d" % (min(xs)-20, min(ys)-20, max(xs)-min(xs)+40, max(ys)-min(ys)+40)
simb = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="%s"><defs>%s</defs><path d="%s" fill="url(#lynxG)"/><path d="%s" fill="#D4AF37"/><path d="%s" fill="#0A1C2E"/><path d="%s" fill="#0A1C2E"/></svg>' % (vb, grad, corpo, olhos, fendas, nariz)
open("simbolo.svg", "w").write(simb)
# 3) palavra LYNX no traço do APIS (mesma espessura e geometria)
palavra = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-14 470 810 222"><path d="M15 485V677H150M215 485L300 585L385 485M300 585V677M450 677V485L590 677V485M650 485L745 677M745 485L650 677" fill="none" stroke="#FFFFFF" stroke-width="28" stroke-linejoin="miter"/></svg>'
open("palavra.svg", "w").write(palavra)
print(vb)
